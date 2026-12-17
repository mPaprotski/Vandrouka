package apihttp

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yourname/vandrouka/backend/internal/auth"
	"github.com/yourname/vandrouka/backend/internal/media"
	"github.com/yourname/vandrouka/backend/internal/quests"
	"github.com/yourname/vandrouka/backend/internal/store"
	"github.com/yourname/vandrouka/backend/internal/visits"
	"image/color"
	"os"
	"testing"
	"time"
)

func TestQuestCustomPointPostgres(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("TEST_DATABASE_DSN not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	mustQuest(t, err)
	defer pool.Close()
	authentication, err := auth.New(auth.Postgres{Pool: pool})
	mustQuest(t, err)
	tag := uuid.NewString()
	owner, err := authentication.Register(ctx, "custom-owner"+tag+"@example.com", "a long test password")
	mustQuest(t, err)
	student, err := authentication.Register(ctx, "custom-student"+tag+"@example.com", "a long test password")
	mustQuest(t, err)
	var city int64
	defer func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM quests WHERE city_id=$1", city)
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id=ANY($1)", []int64{owner.User.ID, student.User.ID})
		_, _ = pool.Exec(context.Background(), "DELETE FROM cities WHERE id=$1", city)
	}()
	mustQuest(t, pool.QueryRow(ctx, "INSERT INTO cities(slug,name,center_lat,center_lon) VALUES($1,'Custom point',53.9,27.56) RETURNING id", tag).Scan(&city))
	db := quests.Postgres{Pool: pool, Catalog: func(tx pgx.Tx) quests.PlaceReader { return store.NewCatalog(tx) }}
	editor, err := db.Create(ctx, owner.User.ID, city)
	mustQuest(t, err)
	steps := []quests.Step{{CustomPoint: &quests.CustomPoint{Name: "Арка", Lat: 53.9, Lon: 27.56}, Clue: "Найдите арку", PhotoTask: "Снимите узор", RevealText: "История арки"}, {CustomPoint: &quests.CustomPoint{Name: "Двор", Lat: 53.91, Lon: 27.57}, Clue: "Найдите двор", PhotoTask: "Снимите ворота", RevealText: "История двора"}}
	editor, err = db.Save(ctx, owner.User.ID, editor.ID, quests.SaveInput{ExpectedRevision: editor.Revision, Title: "Свои места", Steps: &steps})
	mustQuest(t, err)
	loaded, err := db.Get(ctx, owner.User.ID, editor.ID)
	mustQuest(t, err)
	if loaded.Steps[0].CustomPoint.Name != "Арка" {
		t.Fatal("custom point did not roundtrip")
	}
	published, err := db.Publish(ctx, owner.User.ID, editor.ID, editor.Revision)
	mustQuest(t, err)
	run, err := db.CreateRun(ctx, owner.User.ID, editor.ID, published.Revision, "Тестовая группа")
	mustQuest(t, err)
	steps[0].CustomPoint = &quests.CustomPoint{Name: "Изменено", Lat: 10, Lon: 10}
	_, err = db.Save(ctx, owner.User.ID, editor.ID, quests.SaveInput{ExpectedRevision: published.Revision, Title: "Новая редакция", Steps: &steps})
	mustQuest(t, err)
	_, err = db.Start(ctx, owner.User.ID, run.ID)
	mustQuest(t, err)
	progress, err := db.Join(ctx, student.User.ID, run.JoinCode, "Участник")
	mustQuest(t, err)
	attempt, err := db.CreateAttempt(ctx, student.User.ID, progress.ID, progress.CurrentTask.ID)
	mustQuest(t, err)
	photos := media.New(media.Postgres{Pool: pool}, &questObjects{data: make(map[string][]byte)})
	attempt, err = db.UploadPhoto(ctx, student.User.ID, attempt.ID, questPNG(t, color.White), "image/png", photos)
	mustQuest(t, err)
	now := time.Now().UTC()
	far := visits.Location{Lat: 10, Lon: 10, AccuracyM: 5, ObservedAt: now}
	_, err = db.Submit(ctx, student.User.ID, attempt.ID, uuid.NewString(), far, now)
	var rejected *quests.LocationRejection
	if !errors.As(err, &rejected) {
		t.Fatalf("far GPS accepted: %v", err)
	}
	near := visits.Location{Lat: 53.9, Lon: 27.56, AccuracyM: 5, ObservedAt: now}
	attempt, err = db.Submit(ctx, student.User.ID, attempt.ID, uuid.NewString(), near, now)
	mustQuest(t, err)
	accepted, err := db.Review(ctx, owner.User.ID, attempt.ID, quests.ReviewInput{ExpectedRevision: attempt.Revision, Decision: "accept"})
	mustQuest(t, err)
	if accepted.XPAwarded != 0 {
		t.Fatal("custom point awarded catalog XP")
	}
	progress, err = db.GetParticipation(ctx, student.User.ID, progress.ID)
	mustQuest(t, err)
	if progress.CompletedSteps != 1 || len(progress.Stories) != 1 || progress.Stories[0].PlaceName != "Арка" || progress.Stories[0].PlaceID != 0 {
		t.Fatalf("incorrect progress: %+v", progress)
	}
	// Both migration histories support quest photos without catalog places.
	// The nearby-captures history must retain its original capture support.
	var captures bool
	mustQuest(t, pool.QueryRow(ctx, "SELECT to_regclass('nearby_captures') IS NOT NULL").Scan(&captures))
	const insertPhoto = `INSERT INTO visit_photos(user_id,object_key,purpose,upload_expires_at)
 VALUES ($1,$2,$3,now()+interval '10 minutes')`
	if captures {
		_, err = pool.Exec(ctx, insertPhoto, student.User.ID, "test/capture/"+tag, "capture")
		mustQuest(t, err)
	}
	_, err = pool.Exec(ctx, insertPhoto, student.User.ID, "test/visit/"+tag, "visit")
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
		t.Fatalf("expected check violation for a visit without place, got %v", err)
	}
	var count int
	mustQuest(t, pool.QueryRow(ctx, "SELECT count(*) FROM visits WHERE user_id=$1", student.User.ID).Scan(&count))
	if count != 0 {
		t.Fatal("custom point created catalog visit")
	}
	_, err = db.PhotoForActor(ctx, student.User.ID, attempt.ID)
	mustQuest(t, err)
	_, err = db.PhotoForActor(ctx, owner.User.ID+student.User.ID+1000, attempt.ID)
	if !errors.Is(err, quests.ErrNotFound) {
		t.Fatalf("photo leaked: %v", err)
	}
}
