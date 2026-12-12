// Package captures implements location-based, user-confirmed photo visits. It does not recognize images.
package captures

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yourname/vandrouka/backend/internal/media"
	"github.com/yourname/vandrouka/backend/internal/visits"
)

const InitialRadius = 100.0
const ExtendedRadius = 150.0

var ErrInvalid = errors.New("invalid capture")
var ErrNotFound = errors.New("capture not found")
var ErrConflict = errors.New("capture state conflict")
var ErrExpired = errors.New("capture expired")

type Candidate struct {
	ID        int64   `json:"id"`
	Name      string  `json:"name"`
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	DistanceM float64 `json:"distance_m"`
}
type Attempt struct {
	ID         string          `json:"id"`
	Status     string          `json:"status"`
	Location   visits.Location `json:"-"`
	Candidates []Candidate     `json:"candidates"`
	PhotoReady bool            `json:"photo_ready"`
	PhotoID    *string         `json:"photo_id"`
	UploadHash []byte          `json:"-"`
	Selected   *int64          `json:"selected_place_id"`
	Outcome    *visits.Result  `json:"outcome,omitempty"`
	ExpiresAt  time.Time       `json:"expires_at"`
}
type Postgres struct{ Pool *pgxpool.Pool }

const columns = `id::text,status,location,candidates,photo_id::text,upload_hash,selected_place_id,outcome,expires_at,COALESCE((SELECT status='ready' AND deleted_at IS NULL FROM visit_photos WHERE visit_photos.id=nearby_captures.photo_id),false)`

func scan(row pgx.Row) (Attempt, error) {
	var a Attempt
	var location, candidates, outcome []byte
	err := row.Scan(&a.ID, &a.Status, &location, &candidates, &a.PhotoID, &a.UploadHash, &a.Selected, &outcome, &a.ExpiresAt, &a.PhotoReady)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, ErrNotFound
	}
	if err != nil {
		return a, err
	}
	if err = json.Unmarshal(location, &a.Location); err != nil {
		return a, err
	}
	if err = json.Unmarshal(candidates, &a.Candidates); err != nil {
		return a, err
	}
	if outcome != nil {
		err = json.Unmarshal(outcome, &a.Outcome)
	}
	return a, err
}
func validID(id string) bool {
	u, e := uuid.Parse(id)
	return e == nil && len(id) == 36 && u != uuid.Nil
}
func CheckLocation(l visits.Location, now time.Time) bool {
	if !visits.ValidLocation(l) {
		return false
	}
	p := visits.DefaultPolicy()
	p.RadiusM = ExtendedRadius
	_, code := p.CheckLocation(l.Lat, l.Lon, l, now)
	return code == ""
}

// FilterCandidates keeps exact distances for boundary checks; the UI may round labels only.
func FilterCandidates(all []Candidate, radius float64) []Candidate {
	out := make([]Candidate, 0)
	for _, c := range all {
		if c.DistanceM >= 0 && c.DistanceM <= radius {
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].DistanceM == out[j].DistanceM {
			return out[i].ID < out[j].ID
		}
		return out[i].DistanceM < out[j].DistanceM
	})
	return out
}
func (p Postgres) Get(ctx context.Context, owner int64, id string) (Attempt, error) {
	if !validID(id) {
		return Attempt{}, ErrInvalid
	}
	return scan(p.Pool.QueryRow(ctx, "SELECT "+columns+" FROM nearby_captures WHERE id=$1 AND user_id=$2", id, owner))
}
func lockOwner(ctx context.Context, tx pgx.Tx, owner int64) error {
	var id int64
	err := tx.QueryRow(ctx, "SELECT id FROM users WHERE id=$1 FOR UPDATE", owner).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}
func (p Postgres) Create(ctx context.Context, owner int64, id string, l visits.Location, now time.Time) (Attempt, error) {
	if !validID(id) || !visits.ValidLocation(l) {
		return Attempt{}, ErrInvalid
	}
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return Attempt{}, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	if err = lockOwner(ctx, tx, owner); err != nil {
		return Attempt{}, err
	}
	existing, err := scan(tx.QueryRow(ctx, "SELECT "+columns+" FROM nearby_captures WHERE id=$1 AND user_id=$2", id, owner))
	if err == nil {
		if existing.Location.Lat != l.Lat || existing.Location.Lon != l.Lon || existing.Location.AccuracyM != l.AccuracyM || !existing.Location.ObservedAt.Equal(l.ObservedAt) {
			return Attempt{}, ErrConflict
		}
		return existing, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return Attempt{}, err
	}
	if !CheckLocation(l, now) {
		return Attempt{}, ErrInvalid
	}
	// Geographic latitude/longitude bounding box avoids decoding the entire catalogue.
	// Exact great-circle distance is computed below, including poles and the dateline.
	rows, err := tx.Query(ctx, `SELECT id,name,lat,lon FROM places WHERE is_active AND lat BETWEEN $1-0.00136 AND $1+0.00136`, l.Lat)
	if err != nil {
		return Attempt{}, err
	}
	all := make([]Candidate, 0)
	for rows.Next() {
		var c Candidate
		var lat, lon float64
		if err = rows.Scan(&c.ID, &c.Name, &lat, &lon); err != nil {
			rows.Close()
			return Attempt{}, err
		}
		c.Lat = lat
		c.Lon = lon
		c.DistanceM = visits.DistanceM(lat, lon, l.Lat, l.Lon)
		all = append(all, c)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return Attempt{}, err
	}
	candidates := FilterCandidates(all, ExtendedRadius)
	loc, _ := json.Marshal(l)
	data, _ := json.Marshal(candidates)
	a, err := scan(tx.QueryRow(ctx, `INSERT INTO nearby_captures(id,user_id,location,candidates) VALUES($1,$2,$3,$4) RETURNING `+columns, id, owner, loc, data))
	if err != nil {
		return a, err
	}
	err = tx.Commit(ctx)
	return a, err
}
func editable(a Attempt, now time.Time) error {
	if a.Status != "draft" {
		return ErrConflict
	}
	if !now.Before(a.ExpiresAt) {
		return ErrExpired
	}
	return nil
}

func (p Postgres) Upload(ctx context.Context, owner int64, id string, raw []byte, mime string, photos *media.Service) (Attempt, error) {
	if !validID(id) {
		return Attempt{}, ErrInvalid
	}
	hash := sha256.Sum256(append(append([]byte(mime), 0), raw...))
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return Attempt{}, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	if err = lockOwner(ctx, tx, owner); err != nil {
		return Attempt{}, err
	}
	a, err := scan(tx.QueryRow(ctx, "SELECT "+columns+" FROM nearby_captures WHERE id=$1 AND user_id=$2 FOR UPDATE", id, owner))
	if err != nil {
		return a, err
	}
	if err = editable(a, time.Now()); err != nil {
		return a, err
	}
	if a.PhotoID != nil {
		var status string
		var deleted, expired bool
		err = tx.QueryRow(ctx, `SELECT status,deleted_at IS NOT NULL,upload_expires_at<=NOW() FROM visit_photos WHERE id=$1 FOR UPDATE`, *a.PhotoID).Scan(&status, &deleted, &expired)
		if err != nil {
			return a, err
		}
		if !deleted && status == "ready" {
			if !bytes.Equal(hash[:], a.UploadHash) {
				return a, ErrConflict
			}
			return a, nil
		}
		if !deleted && status == "uploading" && !expired {
			return a, ErrConflict
		}
		if _, err = tx.Exec(ctx, `UPDATE visit_photos SET deleted_at=COALESCE(deleted_at,NOW()) WHERE id=$1`, *a.PhotoID); err != nil {
			return a, err
		}
	}
	photoID := uuid.NewString()
	ext := ".jpg"
	if mime == "image/png" {
		ext = ".png"
	}
	_, err = tx.Exec(ctx, `INSERT INTO visit_photos(id,user_id,place_id,purpose,object_key,upload_expires_at) VALUES($1,$2,NULL,'capture',$3,NOW()+INTERVAL '2 minutes')`, photoID, owner, "capture-photos/"+photoID+ext)
	if err != nil {
		return a, err
	}
	_, err = tx.Exec(ctx, `UPDATE nearby_captures SET photo_id=$2,upload_hash=$3 WHERE id=$1`, id, photoID, hash[:])
	if err != nil {
		return a, err
	}
	if err = tx.Commit(ctx); err != nil {
		return a, err
	}
	prepared, err := photos.PrepareCapture(ctx, bytes.NewReader(raw), mime)
	if err == nil {
		err = photos.SaveQuest(ctx, owner, photoID, prepared)
	}
	if err != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer cancel()
		_, _ = p.Pool.Exec(cleanup, `UPDATE visit_photos SET status='failed',deleted_at=NOW() WHERE id=$1 AND status='uploading'`, photoID)
		return Attempt{}, err
	}
	return p.Get(ctx, owner, id)
}
func (p Postgres) Confirm(ctx context.Context, owner int64, id string, place int64) (visits.Result, error) {
	if !validID(id) || place < 1 {
		return visits.Result{}, ErrInvalid
	}
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return visits.Result{}, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	if err = lockOwner(ctx, tx, owner); err != nil {
		return visits.Result{}, err
	}
	a, err := scan(tx.QueryRow(ctx, "SELECT "+columns+" FROM nearby_captures WHERE id=$1 AND user_id=$2 FOR UPDATE", id, owner))
	if err != nil {
		return visits.Result{}, err
	}
	if a.Status == "confirmed" {
		if a.Selected == nil || *a.Selected != place {
			return visits.Result{}, ErrConflict
		}
		result := *a.Outcome
		result.Replay = true
		return result, nil
	}
	now := time.Now().UTC()
	if err = editable(a, now); err != nil {
		return visits.Result{}, err
	}
	found := false
	for _, c := range a.Candidates {
		if c.ID == place {
			found = true
			break
		}
	}
	if !found || a.PhotoID == nil {
		return visits.Result{}, ErrInvalid
	}
	var lat, lon float64
	var active bool
	err = tx.QueryRow(ctx, `SELECT lat,lon,is_active FROM places WHERE id=$1 FOR SHARE`, place).Scan(&lat, &lon, &active)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return visits.Result{}, err
	}
	distance := visits.DistanceM(lat, lon, a.Location.Lat, a.Location.Lon)
	if errors.Is(err, pgx.ErrNoRows) || !active || distance > ExtendedRadius {
		// Make a permanently unavailable choice recoverable on GET. The client
		// must never remain locked to an object which can no longer confirm.
		if _, err = tx.Exec(ctx, `UPDATE nearby_captures SET status='cancelled' WHERE id=$1`, id); err != nil {
			return visits.Result{}, err
		}
		if _, err = tx.Exec(ctx, `UPDATE visit_photos SET deleted_at=COALESCE(deleted_at,NOW()) WHERE id=$1`, *a.PhotoID); err != nil {
			return visits.Result{}, err
		}
		if err = tx.Commit(ctx); err != nil {
			return visits.Result{}, err
		}
		return visits.Result{}, ErrConflict
	}
	var status string
	var deleted bool
	err = tx.QueryRow(ctx, `SELECT status,deleted_at IS NOT NULL FROM visit_photos WHERE id=$1 AND user_id=$2 AND purpose='capture' FOR UPDATE`, *a.PhotoID, owner).Scan(&status, &deleted)
	if errors.Is(err, pgx.ErrNoRows) {
		return visits.Result{}, ErrNotFound
	}
	if err != nil {
		return visits.Result{}, err
	}
	if deleted || status != "ready" {
		return visits.Result{}, ErrConflict
	}
	_, err = tx.Exec(ctx, `UPDATE visit_photos SET place_id=$2,purpose='visit' WHERE id=$1`, *a.PhotoID, place)
	if err != nil {
		return visits.Result{}, err
	}
	body, _ := json.Marshal(struct {
		ID    string
		Place int64
	}{id, place})
	hash := sha256.Sum256(body)
	result, err := visits.RecordCaptureVisit(ctx, tx, owner, place, *a.PhotoID, id, hash[:], a.Location, distance, now)
	if err != nil {
		return result, err
	}
	outcome, _ := json.Marshal(result)
	_, err = tx.Exec(ctx, `UPDATE nearby_captures SET status='confirmed',selected_place_id=$2,outcome=$3 WHERE id=$1`, id, place, outcome)
	if err != nil {
		return result, err
	}
	err = tx.Commit(ctx)
	return result, err
}
func (p Postgres) Cancel(ctx context.Context, owner int64, id string) error {
	if !validID(id) {
		return ErrInvalid
	}
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	if err = lockOwner(ctx, tx, owner); err != nil {
		return err
	}
	a, err := scan(tx.QueryRow(ctx, "SELECT "+columns+" FROM nearby_captures WHERE id=$1 AND user_id=$2 FOR UPDATE", id, owner))
	if err != nil {
		return err
	}
	if a.Status == "confirmed" {
		return ErrConflict
	}
	if _, err = tx.Exec(ctx, `UPDATE nearby_captures SET status='cancelled' WHERE id=$1`, id); err != nil {
		return err
	}
	if a.PhotoID != nil {
		_, err = tx.Exec(ctx, `UPDATE visit_photos SET deleted_at=COALESCE(deleted_at,NOW()) WHERE id=$1`, *a.PhotoID)
		if err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// Cleanup removes expired drafts and raw coordinates; confirmed photos remain in visit history.
func (p Postgres) Cleanup(ctx context.Context) error {
	_, err := p.Pool.Exec(ctx, `UPDATE nearby_captures SET location='{}'::jsonb WHERE status='confirmed' AND expires_at<NOW() AND location<>'{}'::jsonb`)
	if err != nil {
		return err
	}
	_, err = p.Pool.Exec(ctx, `DELETE FROM nearby_captures WHERE status<>'confirmed' AND expires_at<NOW()-INTERVAL '24 hours'`)
	return err
}
