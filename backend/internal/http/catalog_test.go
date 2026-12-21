package apihttp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/yourname/vandrouka/backend/internal/importer"
	"github.com/yourname/vandrouka/backend/internal/places"
	"github.com/yourname/vandrouka/backend/internal/planner"
	"github.com/yourname/vandrouka/backend/internal/routes"
	"github.com/yourname/vandrouka/backend/internal/store"
	"gopkg.in/yaml.v3"
)

func TestCatalogIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("set TEST_DATABASE_DSN")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, err := store.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	fixture, err := os.ReadFile("../../testdata/golden_catalog.yaml")
	if err != nil {
		t.Fatal(err)
	}
	var data []importer.Place
	err = yaml.Unmarshal(fixture, &data)
	if err != nil {
		t.Fatal(err)
	}
	// The checked-in catalog includes the GPX review dated 13 October.
	if err := importer.Import(ctx, pool, "minsk", data, time.Date(2026, 10, 13, 12, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	// Other integration packages insert temporary places concurrently. Compare
	// the two catalog queries against the same snapshot.
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, "INSERT INTO cities(slug,name,center_lat,center_lon) VALUES ('empty-route-city','Empty',0,0)"); err != nil {
		t.Fatal(err)
	}
	found, none, err := store.NewCatalog(tx).RouteCatalog(ctx, "empty-route-city")
	if err != nil || len(found) != 1 || found[0].Slug != "empty-route-city" || len(none) != 0 {
		t.Fatalf("empty city %v: %v", found, err)
	}
	catalog := store.NewCatalog(tx)
	cities, cards, err := catalog.RouteCatalog(ctx, "minsk")
	if err != nil || len(cities) != 1 || cities[0].Slug != "minsk" || cities[0].Timezone != "Europe/Minsk" {
		t.Fatalf("route city %v: %v", cities, err)
	}
	legacy, err := catalog.ListActivePlaces(ctx, "minsk")
	if err != nil {
		t.Fatal(err)
	}
	// Booking-only museums stay visible in the public catalog but cannot be
	// promised as spontaneous stops by the route service.
	before := len(legacy)
	legacy = slices.DeleteFunc(legacy, func(p places.Place) bool {
		switch p.Slug {
		case "minsk-n2611576871", "minsk-n3286420728", "minsk-n9043846194":
			return true
		}
		return false
	})
	if before-len(legacy) != 3 || len(cards) == 0 || len(cards) != len(legacy) {
		t.Fatalf("public=%d booking=%d route=%d", before, before-len(legacy), len(cards))
	}
	for i := range legacy {
		if !reflect.DeepEqual(planner.FromCatalogPlace(legacy[i]), planner.FromCatalogPlace(cards[i])) {
			t.Fatalf("planner input changed for place %d", legacy[i].ID)
		}
		legacy[i].Editorial = nil
		legacy[i].Summary = ""
		legacy[i].Links = legacy[i].Links[:0]
	}
	if !reflect.DeepEqual(cards, legacy) {
		t.Fatal("batched route catalog differs")
	}
	missing, empty, err := catalog.RouteCatalog(ctx, "missing-route-city")
	if err != nil || len(missing) != 0 || len(empty) != 0 {
		t.Fatalf("missing city: %v", err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	router := chi.NewRouter()
	RegisterCatalog(router, store.NewCatalog(pool))
	for _, tc := range []struct {
		path     string
		status   int
		contains string
	}{
		{"/v1/cities", 200, `"timezone":"Europe/Minsk"`},
		{"/v1/cities/minsk/categories", 200, `"places_count":18`},
		{"/v1/cities/minsk/places?category=museums", 200, `"name":"Национальный художественный музей"`},
		{"/v1/cities/minsk/places?q=ПОБЕДЫ", 200, `"slug":"victory-square"`},
		{"/v1/cities/minsk/places?q=%25", 200, `"places":[]`},
		{"/v1/cities/minsk/places?category=unknown", 400, `"code":"invalid_request"`},
		{"/v1/cities/unknown/places", 404, `"code":"not_found"`},
		{"/v1/cities/unknown/categories", 404, `"code":"not_found"`},
		{"/v1/places/-1", 400, `"code":"invalid_request"`},
		{"/v1/places/999999999999999999", 404, `"code":"not_found"`},
	} {
		t.Run(tc.path, func(t *testing.T) {
			w := httptest.NewRecorder()
			router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, tc.path, nil))
			if w.Code != tc.status || !strings.Contains(w.Body.String(), tc.contains) {
				t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
			}
			if !json.Valid(w.Body.Bytes()) {
				t.Fatal("response is not JSON")
			}
		})
	}
	var id int64
	if err := pool.QueryRow(ctx, "SELECT id FROM places WHERE slug='national-art-museum'").Scan(&id); err != nil {
		t.Fatal(err)
	}
	card, err := store.NewCatalog(pool).GetPlace(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if len(card.OpeningHours) != 6 || len(card.Prices) != 1 || card.Prices[0].Amount != 15 {
		t.Fatalf("related card data missing: %+v", card)
	}
	// Migration 31 replaces both legacy official links with the reviewed website.
	if card.Editorial == nil || card.Editorial.Story == "" || card.Editorial.Website != "https://artmuseum.by/" ||
		len(card.Links) != 2 || card.Links[0].Kind != "encyclopedia" ||
		card.Links[1].Kind != "official" || card.Links[1].URL != card.Editorial.Website {
		t.Fatalf("unexpected museum editorial or links: %+v", card.Links)
	}
	// An inactive place must disappear from both discovery and direct lookup.
	if _, err := pool.Exec(ctx, "UPDATE places SET is_active=false WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(context.Background(), "UPDATE places SET is_active=true WHERE id=$1", id)
	prepared, err := routes.NewService(store.NewCatalog(pool)).Prepare(ctx, "minsk", planner.Request{BudgetMinutes: 120, Start: planner.Point{Lat: 53.903333, Lon: 27.556111}, StartAt: time.Date(2026, 10, 24, 11, 0, 0, 0, time.UTC), Pace: planner.PaceNormal, Seed: 42})
	if err != nil {
		t.Fatal(err)
	}
	if _, exists := prepared.Cards[id]; exists {
		t.Fatal("inactive place entered route catalog")
	}
	if _, exists := prepared.MatrixIndices[id]; exists {
		t.Fatal("inactive place entered route matrix")
	}
	for _, place := range prepared.Places {
		if place.ID == id {
			t.Fatal("inactive place entered Planner data")
		}
	}
	if _, err := store.NewCatalog(pool).GetPlace(ctx, id); err != store.ErrNotFound {
		t.Fatalf("inactive card is accessible: %v", err)
	}
	list, err := store.NewCatalog(pool).ListPlaces(ctx, "minsk", "museums", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range list {
		if p.ID == id {
			t.Fatal("inactive place is listed")
		}
	}
}
