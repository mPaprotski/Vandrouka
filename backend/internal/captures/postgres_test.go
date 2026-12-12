package captures

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yourname/vandrouka/backend/internal/media"
	"github.com/yourname/vandrouka/backend/internal/visits"
	"image"
	"image/color"
	"image/png"
	"os"
	"sync"
	"testing"
	"time"
)

func TestCaptureLifecyclePostgres(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("TEST_DATABASE_DSN not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	p := Postgres{pool}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	tag := uuid.NewString()
	var owner, other, city int64
	must(pool.QueryRow(ctx, `INSERT INTO users(email,password_hash) VALUES($1,'test') RETURNING id`, tag+"@test.invalid").Scan(&owner))
	must(pool.QueryRow(ctx, `INSERT INTO users(email,password_hash) VALUES($1,'test') RETURNING id`, tag+"other@test.invalid").Scan(&other))
	must(pool.QueryRow(ctx, `INSERT INTO cities(slug,name,center_lat,center_lon,timezone) VALUES($1,'Capture test',0,0,'Europe/Minsk') RETURNING id`, tag).Scan(&city))
	defer func() {
		pool.Exec(context.Background(), `DELETE FROM users WHERE id=ANY($1)`, []int64{owner, other})
		pool.Exec(context.Background(), `DELETE FROM cities WHERE id=$1`, city)
		pool.Exec(context.Background(), `DELETE FROM media_deletions WHERE object_key LIKE $1`, tag+"/%")
	}()
	ids := make([]int64, 3)
	for i, d := range []float64{64, 138, 151} {
		must(pool.QueryRow(ctx, `INSERT INTO places(city_id,slug,name,lat,lon,importance,visit_minutes,verified_at) VALUES($1,$2,$2,0,$3,1,10,CURRENT_DATE) RETURNING id`, city, fmt.Sprintf("place-%d", i), d/111195.0802335329).Scan(&ids[i]))
	}
	location := visits.Location{Lat: 0, Lon: 0, AccuracyM: 30, ObservedAt: time.Now().UTC().Truncate(time.Microsecond)}
	a, err := p.Create(ctx, owner, uuid.NewString(), location, time.Now())
	must(err)
	if len(a.Candidates) != 2 || len(FilterCandidates(a.Candidates, 100)) != 1 {
		t.Fatalf("candidates: %+v", a.Candidates)
	}
	_, err = p.Create(ctx, owner, a.ID, location, time.Now().Add(time.Hour))
	must(err)
	if _, err = p.Get(ctx, other, a.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-owner read: %v", err)
	}
	if _, err = p.Confirm(ctx, owner, a.ID, ids[0]); !errors.Is(err, ErrInvalid) {
		t.Fatalf("confirmation without photo: %v", err)
	}

	objects := testObjects{items: map[string][]byte{}}
	photos := media.New(media.Postgres{Pool: pool}, &objects)
	picture := image.NewRGBA(image.Rect(0, 0, 8, 8))
	picture.Set(0, 0, color.RGBA{R: 255, A: 255})
	var buffer bytes.Buffer
	must(png.Encode(&buffer, picture))
	uploaded, err := p.Upload(ctx, owner, a.ID, buffer.Bytes(), "image/png", photos)
	must(err)
	if !uploaded.PhotoReady || uploaded.PhotoID == nil {
		t.Fatalf("upload %+v", uploaded)
	}
	photo := *uploaded.PhotoID
	same, err := p.Upload(ctx, owner, a.ID, buffer.Bytes(), "image/png", photos)
	must(err)
	if same.PhotoID == nil || *same.PhotoID != photo {
		t.Fatal("upload replay created another photo")
	}
	old := location
	old.ObservedAt = old.ObservedAt.Add(-5 * time.Minute)
	data, err := json.Marshal(old)
	must(err)
	_, err = pool.Exec(ctx, `UPDATE nearby_captures SET photo_id=$2,location=$3 WHERE id=$1`, a.ID, photo, data)
	must(err)
	if _, err = p.Confirm(ctx, owner, a.ID, ids[2]); !errors.Is(err, ErrInvalid) {
		t.Fatalf("noncandidate accepted: %v", err)
	}
	var wg sync.WaitGroup
	results := make(chan visits.Result, 2)
	errs := make(chan error, 2)
	for range 2 {
		wg.Add(1)
		go func() { defer wg.Done(); r, e := p.Confirm(ctx, owner, a.ID, ids[1]); results <- r; errs <- e }()
	}
	wg.Wait()
	close(results)
	close(errs)
	for e := range errs {
		must(e)
	}
	var visit int64
	for result := range results {
		if result.XPAwarded != 100 || result.Visit.PlaceID != ids[1] {
			t.Fatalf("outcome %+v", result)
		}
		if visit != 0 && result.Visit.ID != visit {
			t.Fatal("duplicated visit")
		}
		visit = result.Visit.ID
	}
	var count int
	must(pool.QueryRow(ctx, `SELECT count(*) FROM xp_transactions WHERE user_id=$1`, owner).Scan(&count))
	if count != 1 {
		t.Fatal("duplicated XP")
	}
	if _, err = p.Confirm(ctx, owner, a.ID, ids[0]); !errors.Is(err, ErrConflict) {
		t.Fatalf("changed selection: %v", err)
	}
	if err = p.Cancel(ctx, owner, a.ID); !errors.Is(err, ErrConflict) {
		t.Fatalf("cancelled confirmed: %v", err)
	}
	final, err := p.Get(ctx, owner, a.ID)
	must(err)
	if final.Status != "confirmed" || !final.PhotoReady || final.Outcome == nil {
		t.Fatalf("restore: %+v", final)
	}
	b, err := p.Create(ctx, owner, uuid.NewString(), location, time.Now())
	must(err)
	must(p.Cancel(ctx, owner, b.ID))
	if _, err = p.Confirm(ctx, owner, b.ID, ids[0]); !errors.Is(err, ErrConflict) {
		t.Fatalf("cancelled selectable: %v", err)
	}
	// An inactive candidate terminates the draft, so a client with an uncertain
	// selection can recover with GET instead of retrying an impossible choice.
	c, err := p.Create(ctx, owner, uuid.NewString(), location, time.Now())
	must(err)
	_, err = p.Upload(ctx, owner, c.ID, buffer.Bytes(), "image/png", photos)
	must(err)
	_, err = pool.Exec(ctx, `UPDATE places SET is_active=false WHERE id=$1`, ids[0])
	must(err)
	if _, err = p.Confirm(ctx, owner, c.ID, ids[0]); !errors.Is(err, ErrConflict) {
		t.Fatalf("inactive candidate: %v", err)
	}
	c, err = p.Get(ctx, owner, c.ID)
	must(err)
	if c.Status != "cancelled" {
		t.Fatal("unavailable selection cannot recover")
	}
}

type testObjects struct{ items map[string][]byte }

func (o *testObjects) Init(context.Context) error { return nil }
func (o *testObjects) Put(_ context.Context, key string, body []byte, _ string) error {
	o.items[key] = bytes.Clone(body)
	return nil
}
func (o *testObjects) Get(_ context.Context, key string) ([]byte, error) {
	return bytes.Clone(o.items[key]), nil
}
func (o *testObjects) Delete(_ context.Context, key string) error { delete(o.items, key); return nil }
