package walks

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Postgres struct{ Pool *pgxpool.Pool }

const columns = `id::text,request,variant,timezone,status,started_at,paused_at,paused_ms,finished_at,revision`

func scan(row pgx.Row) (Walk, error) {
	var w Walk
	err := row.Scan(&w.ID, &w.Request, &w.Variant, &w.Timezone, &w.Status, &w.StartedAt, &w.PausedAt, &w.PausedMS, &w.FinishedAt, &w.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrNotFound
	}
	return w, err
}
func lockOwner(ctx context.Context, tx pgx.Tx, owner int64) error {
	var id int64
	err := tx.QueryRow(ctx, `SELECT id FROM users WHERE id=$1 FOR UPDATE`, owner).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}
func load(ctx context.Context, tx pgx.Tx, owner int64, id string) (Walk, error) {
	w, err := scan(tx.QueryRow(ctx, `SELECT `+columns+` FROM walks WHERE user_id=$1 AND id=$2`, owner, id))
	if err != nil {
		return w, err
	}
	rows, err := tx.Query(ctx, `SELECT s.place_id,s.visit_id IS NOT NULL,
 CASE WHEN v.deleted_at IS NULL THEN v.id END,
 CASE WHEN v.deleted_at IS NULL THEN v.confirmed_at END,
 CASE WHEN v.deleted_at IS NULL THEN v.captured_at END,
 CASE WHEN v.deleted_at IS NULL AND p.deleted_at IS NULL AND p.status='ready' THEN p.id::text END
 FROM walk_stops s LEFT JOIN visits v ON v.id=s.visit_id
 LEFT JOIN visit_photos p ON p.id=v.photo_id WHERE s.walk_id=$1 AND s.user_id=$2 ORDER BY s.position`, id, owner)
	if err != nil {
		return w, err
	}
	defer rows.Close()
	w.Stops = make([]Stop, 0)
	for rows.Next() {
		var s Stop
		if err = rows.Scan(&s.PlaceID, &s.Completed, &s.VisitID, &s.ConfirmedAt, &s.CapturedAt, &s.PhotoID); err != nil {
			return w, err
		}
		w.Stops = append(w.Stops, s)
	}
	return w, rows.Err()
}
func (p Postgres) Get(ctx context.Context, owner int64, id string) (Walk, error) {
	if !validID(id) {
		return Walk{}, ErrInvalid
	}
	tx, err := p.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return Walk{}, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	w, err := load(ctx, tx, owner, id)
	if err != nil {
		return w, err
	}
	return w, tx.Commit(ctx)
}
func (p Postgres) Current(ctx context.Context, owner int64) (*Walk, error) {
	tx, err := p.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	var id string
	err = tx.QueryRow(ctx, `SELECT id::text FROM walks WHERE user_id=$1 AND status IN ('active','paused')`, owner).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	walk, err := load(ctx, tx, owner, id)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &walk, nil
}
func (p Postgres) Create(ctx context.Context, owner int64, in Create, city string, placeIDs []int64) (Walk, error) {
	var err error
	in, err = normalizeCreation(in)
	if err != nil || len(placeIDs) < 1 || len(placeIDs) > 100 {
		return Walk{}, ErrInvalid
	}
	raw, err := json.Marshal(in)
	if err != nil {
		return Walk{}, ErrInvalid
	}
	hash := sha256.Sum256(raw)
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return Walk{}, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	if err = lockOwner(ctx, tx, owner); err != nil {
		return Walk{}, err
	}
	var previous []byte
	err = tx.QueryRow(ctx, `SELECT creation_hash FROM walks WHERE id=$1 AND user_id=$2`, in.ID, owner).Scan(&previous)
	if err == nil {
		if !bytes.Equal(previous, hash[:]) {
			return Walk{}, ErrConflict
		}
		return load(ctx, tx, owner, in.ID)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return Walk{}, err
	}
	state, err := initialState(in, time.Now().UTC())
	if err != nil {
		return Walk{}, err
	}
	status, paused, pausedMS, finished := state.Status, state.PausedAt, state.PausedMS, state.FinishedAt
	if status != "finished" {
		var exists bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM walks WHERE user_id=$1 AND status IN ('active','paused'))`, owner).Scan(&exists); err != nil {
			return Walk{}, err
		}
		if exists {
			return Walk{}, ErrConflict
		}
	}
	var timezone string
	var count int
	err = tx.QueryRow(ctx, `SELECT c.timezone,(SELECT count(*) FROM places p WHERE p.id=ANY($2::bigint[]) AND p.city_id=c.id) FROM cities c WHERE c.slug=$1`, city, placeIDs).Scan(&timezone, &count)
	if errors.Is(err, pgx.ErrNoRows) {
		return Walk{}, ErrInvalid
	}
	if err != nil {
		return Walk{}, err
	}
	if count != len(placeIDs) {
		return Walk{}, ErrInvalid
	}
	_, err = tx.Exec(ctx, `INSERT INTO walks(id,user_id,city,timezone,request,variant,creation_hash,status,started_at,paused_at,paused_ms,finished_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, in.ID, owner, city, timezone, in.Request, in.Variant, hash[:], status, in.StartedAt, paused, pausedMS, finished)
	if err != nil {
		var conflict *pgconn.PgError
		if errors.As(err, &conflict) && conflict.Code == "23505" {
			return Walk{}, ErrConflict
		}
		return Walk{}, err
	}
	for position, id := range placeIDs {
		_, err = tx.Exec(ctx, `INSERT INTO walk_stops(walk_id,user_id,position,place_id) VALUES($1,$2,$3,$4)`, in.ID, owner, position, id)
		if err != nil {
			return Walk{}, err
		}
	}
	if in.Import != nil {
		for place, visit := range in.Import.Visits {
			id, e := strconv.ParseInt(place, 10, 64)
			if e != nil {
				return Walk{}, ErrInvalid
			}
			if err = attach(ctx, tx, owner, in.ID, id, visit); err != nil {
				return Walk{}, err
			}
		}
	}
	w, err := load(ctx, tx, owner, in.ID)
	if err != nil {
		return w, err
	}
	return w, tx.Commit(ctx)
}
func (p Postgres) Act(ctx context.Context, owner int64, id string, a Action) (Walk, error) {
	if !validID(id) || !validID(a.ID) || a.Revision < 1 || a.ObservedAt.IsZero() || (a.Kind != "pause" && a.Kind != "resume" && a.Kind != "finish") {
		return Walk{}, ErrInvalid
	}
	a.ObservedAt = a.ObservedAt.UTC().Truncate(time.Microsecond)
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return Walk{}, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	if err = lockOwner(ctx, tx, owner); err != nil {
		return Walk{}, err
	}
	w, err := load(ctx, tx, owner, id)
	if err != nil {
		return w, err
	}
	var kind string
	var at time.Time
	err = tx.QueryRow(ctx, `SELECT kind,observed_at FROM walk_actions WHERE walk_id=$1 AND id=$2`, id, a.ID).Scan(&kind, &at)
	if err == nil {
		if kind != a.Kind || !at.Equal(a.ObservedAt) {
			return Walk{}, ErrConflict
		}
		return w, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return Walk{}, err
	}
	baseline := w.StartedAt
	if w.PausedAt != nil {
		baseline = *w.PausedAt
	}
	var latest time.Time
	err = tx.QueryRow(ctx, `SELECT COALESCE(max(observed_at),$2) FROM walk_actions WHERE walk_id=$1`, id, baseline).Scan(&latest)
	if err != nil {
		return Walk{}, err
	}
	w, err = transition(w, a, latest, time.Now().UTC())
	if err != nil {
		return Walk{}, err
	}
	_, err = tx.Exec(ctx, `UPDATE walks SET status=$3,paused_at=$4,paused_ms=$5,finished_at=$6,revision=revision+1,updated_at=NOW() WHERE id=$1 AND user_id=$2`, id, owner, w.Status, w.PausedAt, w.PausedMS, w.FinishedAt)
	if err != nil {
		return Walk{}, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO walk_actions(walk_id,id,kind,observed_at) VALUES($1,$2,$3,$4)`, id, a.ID, a.Kind, a.ObservedAt)
	if err != nil {
		return Walk{}, err
	}
	w, err = load(ctx, tx, owner, id)
	if err != nil {
		return w, err
	}
	return w, tx.Commit(ctx)
}

// Attach joins a confirmed visit to a stop in the same owner-locked transaction.
// The progress flag survives hiding history; hidden times and photos never leave load.
func Attach(ctx context.Context, tx pgx.Tx, owner int64, id string, place, visit int64) error {
	return attach(ctx, tx, owner, id, place, visit)
}
func attach(ctx context.Context, tx pgx.Tx, owner int64, id string, place, visit int64) error {
	tag, err := tx.Exec(ctx, `UPDATE walk_stops s SET visit_id=COALESCE(s.visit_id,v.id)
 FROM visits v,walks w WHERE s.walk_id=$1 AND s.user_id=$2 AND s.place_id=$3
 AND v.id=$4 AND v.user_id=s.user_id AND v.place_id=s.place_id AND v.status='confirmed'
 AND w.id=s.walk_id AND v.confirmed_at>=w.started_at-INTERVAL '2 minutes'
 AND (w.finished_at IS NULL OR v.confirmed_at<=w.finished_at+INTERVAL '2 minutes')`, id, owner, place, visit)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrInvalid
	}
	return nil
}

// ValidateActive is called after the visit idempotency lookup and owner lock.
func ValidateActive(ctx context.Context, tx pgx.Tx, owner int64, id string, place int64) error {
	var exists bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM walks w JOIN walk_stops s ON s.walk_id=w.id
 WHERE w.id=$1 AND w.user_id=$2 AND w.status='active' AND s.place_id=$3)`, id, owner, place).Scan(&exists)
	if err != nil {
		return err
	}
	if !exists {
		return ErrConflict
	}
	return nil
}
func (p Postgres) AttachVisit(ctx context.Context, owner int64, id string, visit int64) (Walk, error) {
	if !validID(id) || visit < 1 {
		return Walk{}, ErrInvalid
	}
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return Walk{}, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	if err = lockOwner(ctx, tx, owner); err != nil {
		return Walk{}, err
	}
	var place int64
	err = tx.QueryRow(ctx, `SELECT place_id FROM visits WHERE id=$1 AND user_id=$2 AND status='confirmed'`, visit, owner).Scan(&place)
	if errors.Is(err, pgx.ErrNoRows) {
		return Walk{}, ErrNotFound
	}
	if err != nil {
		return Walk{}, err
	}
	if err = attach(ctx, tx, owner, id, place, visit); err != nil {
		return Walk{}, err
	}
	w, err := load(ctx, tx, owner, id)
	if err != nil {
		return w, err
	}
	return w, tx.Commit(ctx)
}

type cursor struct {
	At time.Time `json:"at"`
	ID string    `json:"id"`
}

func (p Postgres) List(ctx context.Context, owner int64, token string) (Page, error) {
	page := Page{Walks: make([]Summary, 0)}
	var before *time.Time
	var id string
	if token != "" {
		if len(token) > 256 {
			return page, ErrInvalid
		}
		b, err := base64.RawURLEncoding.DecodeString(token)
		if err != nil || base64.RawURLEncoding.EncodeToString(b) != token {
			return page, ErrInvalid
		}
		var c cursor
		decoder := json.NewDecoder(bytes.NewReader(b))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&c) != nil || decoder.Decode(new(any)) != io.EOF || c.At.IsZero() || !validID(c.ID) {
			return page, ErrInvalid
		}
		before = &c.At
		id = c.ID
	}
	rows, err := p.Pool.Query(ctx, `SELECT w.id::text,w.city,w.timezone,COALESCE(w.request->>'travel_mode','walking'),w.started_at,w.finished_at,
 GREATEST(0,(EXTRACT(EPOCH FROM(w.finished_at-w.started_at))*1000)::bigint-w.paused_ms),
 (SELECT count(*) FROM walk_stops s WHERE s.walk_id=w.id AND s.visit_id IS NOT NULL),
 (SELECT count(*) FROM walk_stops s WHERE s.walk_id=w.id),COALESCE((w.variant->'totals'->>'distance_m')::double precision,0)
 FROM walks w WHERE w.user_id=$1 AND w.status='finished' AND ($2::timestamptz IS NULL OR (w.started_at,w.id)<($2,$3::uuid))
 ORDER BY w.started_at DESC,w.id DESC LIMIT 21`, owner, before, idOrNil(id))
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var s Summary
		if err = rows.Scan(&s.ID, &s.City, &s.Timezone, &s.Mode, &s.StartedAt, &s.FinishedAt, &s.ElapsedMS, &s.Completed, &s.Stops, &s.Distance); err != nil {
			return page, err
		}
		page.Walks = append(page.Walks, s)
	}
	if err = rows.Err(); err != nil {
		return page, err
	}
	if len(page.Walks) > 20 {
		page.Walks = page.Walks[:20]
		s := page.Walks[19]
		b, _ := json.Marshal(cursor{s.StartedAt, s.ID})
		token = base64.RawURLEncoding.EncodeToString(b)
		page.NextCursor = &token
	}
	return page, nil
}
func idOrNil(id string) any {
	if id == "" {
		return nil
	}
	return id
}

// AttachDelayed is called only after the offline photo, owner and GPS proof
// are verified. The visit can arrive after a locally completed walk.
func AttachDelayed(ctx context.Context, tx pgx.Tx, owner int64, id string, place, visit int64, captured time.Time) error {
	tag, err := tx.Exec(ctx, `UPDATE walk_stops s SET visit_id=COALESCE(s.visit_id,v.id)
 FROM visits v,walks w WHERE s.walk_id=$1 AND s.user_id=$2 AND s.place_id=$3
 AND v.id=$4 AND v.user_id=s.user_id AND v.place_id=s.place_id AND v.status='confirmed'
 AND w.id=s.walk_id AND w.user_id=s.user_id AND $5::timestamptz>=w.started_at-interval '30 seconds'
 AND (w.finished_at IS NULL OR $5::timestamptz<=w.finished_at+interval '30 seconds')`, id, owner, place, visit, captured)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return nil
}
