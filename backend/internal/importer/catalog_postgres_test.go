package importer

import (
	"context"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/yourname/vandrouka/backend/internal/places"
	"github.com/yourname/vandrouka/backend/internal/store"
	"gopkg.in/yaml.v3"
)

// Each path runs real migrations in an isolated schema, even when CI has already migrated public.
func catalogDB(t *testing.T, version int64) (*pgxpool.Pool, *goose.Provider) {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("TEST_DATABASE_DSN not set")
	}
	ctx := t.Context()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := "catalog_" + uuid.New().String()[:8]
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err = pool.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	db := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { db.Close() })
	provider, err := goose.NewProvider(goose.DialectPostgres, db, os.DirFS("../../migrations"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = provider.UpTo(ctx, version); err != nil {
		t.Fatal(err)
	}
	return pool, provider
}

func TestMinskCatalogImportParity(t *testing.T) {
	ctx := t.Context()
	raw, err := os.ReadFile("../../testdata/golden_catalog.yaml")
	if err != nil {
		t.Fatal(err)
	}
	var data []Place
	if err = yaml.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	load := func(t *testing.T, pool *pgxpool.Pool) {
		t.Helper()
		if err := Import(ctx, pool, "minsk", data, time.Date(2026, 12, 18, 0, 0, 0, 0, time.UTC)); err != nil {
			t.Fatal(err)
		}
	}
	read := func(t *testing.T, pool *pgxpool.Pool) []places.Place {
		t.Helper()
		cards, err := store.NewCatalog(pool).ListActivePlaces(ctx, "minsk")
		if err != nil {
			t.Fatal(err)
		}
		if len(cards) != 60 {
			t.Fatalf("got %d places", len(cards))
		}
		for i := range cards {
			cards[i].UpdatedAt = time.Time{}
			if cards[i].Editorial == nil || cards[i].Editorial.Story == "" {
				t.Fatalf("missing story: %s", cards[i].Slug)
			}
		}
		return cards
	}
	upgrade, m := catalogDB(t, 30)
	load(t, upgrade)
	if _, err = m.UpTo(ctx, 31); err != nil {
		t.Fatal(err)
	}
	want := read(t, upgrade)
	clean, _ := catalogDB(t, 31)
	for _, tc := range []struct {
		name string
		pool *pgxpool.Pool
	}{{"clean", clean}, {"upgrade", upgrade}} {
		t.Run(tc.name, func(t *testing.T) {
			for pass := 1; pass <= 2; pass++ {
				load(t, tc.pool)
				got := read(t, tc.pool)
				for i := range want {
					if !reflect.DeepEqual(got[i], want[i]) {
						t.Fatalf("pass %d: %s differs from 30→31", pass, want[i].Slug)
					}
				}
			}
		})
	}
}

func TestCatalogLiteralSearchC(t *testing.T) {
	ctx := t.Context()
	pool, _ := catalogDB(t, 31)
	_, err := pool.Exec(ctx, `ALTER TABLE places ALTER COLUMN name TYPE varchar(300) COLLATE "C", ALTER COLUMN summary TYPE text COLLATE "C";
 INSERT INTO places(city_id,slug,name,summary,lat,lon,importance,visit_minutes,verified_at)
 SELECT id,'case-test','ПлОшАдЬ ПоБеДы','Ёлка і Ўзгорак',53.9,27.5,3,5,current_date FROM cities WHERE slug='minsk'`)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{"ПОБЕДЫ", "пОбЕдЫ", "ёлКА", "ўЗГОРАК", "І", "%", "_"} {
		rows, err := store.NewCatalog(pool).ListPlaces(ctx, "minsk", "", q)
		if err != nil {
			t.Fatal(err)
		}
		want := 1
		if q == "%" || q == "_" {
			want = 0
		}
		if len(rows) != want {
			t.Errorf("%q matched %d, want %d", q, len(rows), want)
		}
	}
}

func TestMinskNewerSourceAndStaleReplay(t *testing.T) {
	ctx := t.Context()
	pool, _ := catalogDB(t, 31)
	now := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	load := func(p Place) {
		t.Helper()
		if err := Import(ctx, pool, "minsk", []Place{p}, now); err != nil {
			t.Fatal(err)
		}
	}
	base := validPlace()
	load(base)
	var id int64
	if err := pool.QueryRow(ctx, "SELECT id FROM places WHERE slug=$1", base.Slug).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE places SET editorial=editorial || '{"story":"Своя история"}'::jsonb WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	newer := base
	newer.VerifiedAt = "2026-12-19"
	newer.Name = "Новое название"
	newer.Prices = []Price{{Kind: "adult", Currency: "BYN", Amount: 42}}
	newer.OpeningHours = map[string][]string{"tuesday": {"12:00-14:00"}}
	load(newer)
	load(base)
	got, err := store.NewCatalog(pool).GetPlace(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if got.Name != newer.Name || got.VerifiedAt != newer.VerifiedAt || len(got.OpeningHours) != 1 || got.OpeningHours[0].Weekday != 2 || len(got.Prices) != 1 || got.Prices[0].Amount != 42 {
		t.Fatalf("stale data after replay for %s", got.Slug)
	}
	if e := got.Editorial; e == nil || e.Story != "Своя история" || e.Schedule != "Вт 12:00-14:00" || e.Price != "" || e.PriceDetail != "" || e.Website != newer.Links[0].URL {
		t.Fatalf("inconsistent editorial data: %+v", e)
	}
}

func TestMinskStaleImportPreservesManualChanges(t *testing.T) {
	ctx := t.Context()
	pool, _ := catalogDB(t, 31)
	p := validPlace()
	now := time.Date(2026, 12, 18, 0, 0, 0, 0, time.UTC)
	if err := Import(ctx, pool, "minsk", []Place{p}, now); err != nil {
		t.Fatal(err)
	}
	var id int64
	if err := pool.QueryRow(ctx, `UPDATE places SET name='Правка',editorial=editorial || '{"story":"Обновлено"}'::jsonb WHERE slug=$1 RETURNING id`, p.Slug).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if err := Import(ctx, pool, "minsk", []Place{p}, now); err != nil {
		t.Fatal(err)
	}
	got, err := store.NewCatalog(pool).GetPlace(ctx, id)
	if err != nil || got.Name != "Правка" || got.Editorial == nil || got.Editorial.Story != "Обновлено" {
		t.Fatalf("manual change lost: %v", err)
	}
}

func TestMinskRepairMissingEditorialAtSnapshotDate(t *testing.T) {
	ctx := t.Context()
	pool, _ := catalogDB(t, 31)
	p := validPlace()
	var id int64
	err := pool.QueryRow(ctx, `INSERT INTO places(city_id,slug,name,lat,lon,importance,visit_minutes,verified_at)
 SELECT id,$1,'Старая карточка',53.9,27.5,3,5,'2026-12-18' FROM cities WHERE slug='minsk' RETURNING id`, p.Slug).Scan(&id)
	if err != nil {
		t.Fatal(err)
	}
	if err = Import(ctx, pool, "minsk", []Place{p}, time.Date(2026, 12, 18, 0, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	got, err := store.NewCatalog(pool).GetPlace(ctx, id)
	if err != nil || got.Editorial == nil || got.Editorial.Story == "" || got.Name == "Старая карточка" {
		t.Fatalf("missing repair for %d: %v", id, err)
	}
}
