package apihttp

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yourname/vandrouka/backend/internal/auth"
	"github.com/yourname/vandrouka/backend/internal/history"
	"github.com/yourname/vandrouka/backend/internal/visits"
	"github.com/yourname/vandrouka/backend/internal/walks"
)

func walkHTTPResult[T any](t *testing.T, response *httptest.ResponseRecorder) T {
	t.Helper()
	var value T
	if err := json.Unmarshal(response.Body.Bytes(), &value); err != nil {
		t.Fatal(err, response.Body.String())
	}
	return value
}

func TestWalkDiaryPostgresLifecycle(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("TEST_DATABASE_DSN not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	accounts, err := auth.New(auth.Postgres{Pool: pool})
	must(err)
	tag := uuid.NewString()
	owner, err := accounts.Register(ctx, tag+"@example.invalid", "a long test password")
	must(err)
	other, err := accounts.Register(ctx, tag+"-other@example.invalid", "a long test password")
	must(err)
	var places []int64
	defer func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id=ANY($1)`, []int64{owner.User.ID, other.User.ID})
		_, _ = pool.Exec(context.Background(), `DELETE FROM places WHERE id=ANY($1)`, places)
		_, _ = pool.Exec(context.Background(), `DELETE FROM media_deletions WHERE object_key LIKE $1`, tag+"/%")
	}()
	for i := 0; i < 2; i++ {
		var id int64
		must(pool.QueryRow(ctx, `INSERT INTO places(city_id,slug,name,lat,lon,importance,visit_minutes,verified_at)
   SELECT id,$1,'Walk fixture',53.9,27.55,1,1,CURRENT_DATE FROM cities WHERE slug='minsk' RETURNING id`, fmt.Sprintf("walk-%s-%d", tag, i)).Scan(&id))
		places = append(places, id)
	}
	photo := func(place int64) string {
		t.Helper()
		id := uuid.NewString()
		_, err := pool.Exec(ctx, `INSERT INTO visit_photos(id,user_id,place_id,object_key,status,mime_type,size_bytes,width,height,sha256,upload_expires_at,ready_at)
   VALUES($1,$2,$3,$4,'ready','image/png',10,1,1,$5,NOW()+INTERVAL '15 minutes',NOW())`, id, owner.User.ID, place, tag+"/"+id, make([]byte, 32))
		must(err)
		return id
	}
	r := chi.NewRouter()
	r.Use(AuthResponses(15 * time.Second))
	RegisterWalks(r, accounts, walks.Postgres{Pool: pool})
	RegisterSavedRoutes(r, accounts, pool)
	RegisterSyncManifest(r, accounts, pool)
	confirmations, err := visits.New(visits.Postgres{Pool: pool}, visits.DefaultPolicy())
	must(err)
	RegisterVisits(r, accounts, confirmations)
	request := func(actor auth.LoginResult, method, path string, body any, key string) *httptest.ResponseRecorder {
		t.Helper()
		var raw []byte
		if body != nil {
			var err error
			raw, err = json.Marshal(body)
			must(err)
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		if actor.AccessToken != "" {
			req.Header.Set("Authorization", "Bearer "+actor.AccessToken)
		}
		if key != "" {
			req.Header.Set("Idempotency-Key", key)
		}
		response := httptest.NewRecorder()
		r.ServeHTTP(response, req)
		return response
	}
	do := func(actor auth.LoginResult, method, path string, body any, key string, status int) *httptest.ResponseRecorder {
		t.Helper()
		response := request(actor, method, path, body, key)
		if response.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, response.Code, status, response.Body.String())
		}
		if response.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("missing no-store")
		}
		return response
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	plan := map[string]any{"city": "minsk", "start": Coordinates{53.9, 27.55}, "start_at": now, "budget_minutes": 90, "pace": "normal", "categories": []string{}, "seed": 42, "include_geometry": true}
	variant := RouteVariant{VariantID: "variant-1", Profile: "best_match", Labels: []string{}, Totals: RouteTotals{WalkSeconds: 20, VisitSeconds: 120, TotalSeconds: 140, DistanceM: 200, Currency: "BYN", CostComplete: true, StopsCount: 2}, Explanation: RouteExplanation{CategoryCounts: map[string]int{}}}
	current := now
	for _, id := range places {
		arrival := current.Add(10 * time.Second)
		departure := arrival.Add(time.Minute)
		variant.Stops = append(variant.Stops, RouteStop{PlaceID: id, Name: "Walk fixture", Location: Coordinates{53.9, 27.55}, Arrival: arrival, Departure: departure, VisitSeconds: 60, IncomingLeg: RouteLeg{WalkSeconds: 10, DistanceM: 100}})
		current = departure
	}
	rawPlan, err := json.Marshal(plan)
	must(err)
	rawVariant, err := json.Marshal(variant)
	must(err)
	saved := savedRoute{Key: strings.Repeat("b", 64), Request: rawPlan, Variant: rawVariant, Timezone: "Europe/Minsk"}
	const savedPath = "/v1/me/saved-routes"
	do(owner, "POST", savedPath, saved, "", 204)
	do(owner, "POST", savedPath, saved, "", 204)
	if len(walkHTTPResult[[]savedRoute](t, do(other, "GET", savedPath, nil, "", 200))) != 0 {
		t.Fatal("cross-account route")
	}
	if len(walkHTTPResult[[]savedRoute](t, do(owner, "GET", savedPath, nil, "", 200))) != 1 {
		t.Fatal("duplicate route")
	}
	create := walks.Create{ID: uuid.NewString(), Request: rawPlan, Variant: rawVariant, StartedAt: now.Add(-time.Minute)}
	// Concurrent retries create one account-owned route snapshot.
	responses := make(chan *httptest.ResponseRecorder, 2)
	var group sync.WaitGroup
	for i := 0; i < 2; i++ {
		group.Add(1)
		go func() { defer group.Done(); responses <- request(owner, "POST", "/v1/me/walks", create, "") }()
	}
	group.Wait()
	close(responses)
	for response := range responses {
		if response.Code != 200 {
			t.Fatal(response.Code, response.Body.String())
		}
	}
	path := "/v1/me/walks/" + create.ID
	walk := walkHTTPResult[walks.Walk](t, do(owner, "GET", path, nil, "", 200))
	if walk.Revision != 1 || len(walk.Stops) != 2 {
		t.Fatal(walk)
	}
	equivalent := create
	equivalent.ID = strings.ToUpper(create.ID)
	equivalent.StartedAt = create.StartedAt.In(time.FixedZone("Minsk", 3*3600))
	equivalent.Request = equivalentLatitude(rawPlan)
	do(owner, "POST", "/v1/me/walks", equivalent, "", 200)
	changed := create
	changed.Request = json.RawMessage(strings.Replace(string(rawPlan), `"budget_minutes":90`, `"budget_minutes":95`, 1))
	do(owner, "POST", "/v1/me/walks", changed, "", 409)
	second := create
	second.ID = uuid.NewString()
	do(owner, "POST", "/v1/me/walks", second, "", 409)
	do(other, "POST", "/v1/me/walks", create, "", 409)
	do(other, "GET", path, nil, "", 404)
	do(auth.LoginResult{}, "GET", path, nil, "", 401)
	visitPath := func(place int64) string { return fmt.Sprintf("/v1/places/%d/visits", place) }
	input := func(place int64, walkID string) visits.Input {
		return visits.Input{PhotoID: photo(place), WalkID: walkID, Location: visits.Location{Lat: 53.9, Lon: 27.55, AccuracyM: 5, ObservedAt: time.Now().UTC()}}
	}
	first := input(places[0], create.ID)
	firstKey := uuid.NewString()
	first.CapturedAt = &first.Location.ObservedAt
	_, err = pool.Exec(ctx, "UPDATE visit_photos SET client_upload_id=$1 WHERE id=$2", firstKey, first.PhotoID)
	must(err)
	bad := input(places[1], create.ID)
	bad.Location.Lat = 54.1
	do(owner, "POST", visitPath(places[1]), bad, uuid.NewString(), 422)
	invalid := map[string]any{"photo_id": first.PhotoID, "walk_id": nil, "location": first.Location}
	do(owner, "POST", visitPath(places[0]), invalid, uuid.NewString(), 400)
	result := walkHTTPResult[visits.Result](t, do(owner, "POST", visitPath(places[0]), first, firstKey, 201))
	if result.XPAwarded != 100 {
		t.Fatal(result)
	}
	act := func(kind string) walks.Action {
		return walks.Action{ID: uuid.NewString(), Kind: kind, ObservedAt: time.Now().UTC().Truncate(time.Millisecond), Revision: walk.Revision}
	}
	pause := act("pause")
	walk = walkHTTPResult[walks.Walk](t, do(owner, "POST", path+"/actions", pause, "", 200))
	replay := walkHTTPResult[visits.Result](t, do(owner, "POST", visitPath(places[0]), first, firstKey, 200))
	if replay.Visit.ID != result.Visit.ID {
		t.Fatal("replay replaced visit")
	}
	do(owner, "POST", visitPath(places[1]), input(places[1], create.ID), uuid.NewString(), 409)
	stale := pause
	stale.ID = uuid.NewString()
	do(owner, "POST", path+"/actions", stale, "", 409)
	walk = walkHTTPResult[walks.Walk](t, do(owner, "POST", path+"/actions", act("resume"), "", 200))
	ordinary := walkHTTPResult[visits.Result](t, do(owner, "POST", visitPath(places[1]), input(places[1], ""), uuid.NewString(), 201))
	walk = walkHTTPResult[walks.Walk](t, do(owner, "POST", path+"/visits", map[string]any{"visit_id": ordinary.Visit.ID}, "", 200))
	repeat := walkHTTPResult[visits.Result](t, do(owner, "POST", visitPath(places[1]), input(places[1], create.ID), uuid.NewString(), 201))
	if repeat.XPAwarded != 0 {
		t.Fatal("repeat awarded XP")
	}
	finish := act("finish")
	walk = walkHTTPResult[walks.Walk](t, do(owner, "POST", path+"/actions", finish, "", 200))
	do(owner, "POST", path+"/actions", finish, "", 200)
	// A late upload should still count for the walk in which the image was captured.
	delayed := input(places[0], create.ID)
	captured := delayed.Location.ObservedAt
	delayed.CapturedAt = &captured
	offlineKey := uuid.NewString()
	_, err = pool.Exec(ctx, "UPDATE visit_photos SET client_upload_id=$1 WHERE id=$2", offlineKey, delayed.PhotoID)
	must(err)
	do(owner, "POST", visitPath(places[0]), delayed, offlineKey, 201)
	do(owner, "POST", visitPath(places[0]), delayed, offlineKey, 200)
	if walk.Stops[0].CapturedAt == nil || !walk.Stops[0].CapturedAt.Equal(first.CapturedAt.Truncate(time.Microsecond)) {
		t.Fatal(walk.Stops[0])
	}
	if walk.Revision != 4 || !walk.Stops[0].Completed || !walk.Stops[1].Completed || *walk.Stops[1].VisitID != ordinary.Visit.ID {
		t.Fatal(walk)
	}
	do(owner, "POST", visitPath(places[0]), first, firstKey, 200)
	var xp int
	must(pool.QueryRow(ctx, `SELECT COALESCE(sum(amount),0) FROM xp_transactions WHERE user_id=$1`, owner.User.ID).Scan(&xp))
	if xp != 200 {
		t.Fatal(xp)
	}
	archive := walkHTTPResult[walks.Page](t, do(owner, "GET", "/v1/me/walks", nil, "", 200))
	if len(archive.Walks) != 1 || archive.Walks[0].Completed != 2 {
		t.Fatal(archive)
	}
	do(owner, "GET", "/v1/me/walks?cursor=%ZZ", nil, "", 400)
	currentResponse := walkHTTPResult[struct {
		Walk *walks.Walk `json:"walk"`
	}](t, do(owner, "GET", "/v1/me/walks/current", nil, "", 200))
	if currentResponse.Walk != nil {
		t.Fatal("finished walk is current")
	}
	manifest := func(actor auth.LoginResult) map[string]string {
		response := do(actor, "GET", "/v1/me/sync", nil, "", 200)
		snapshot := walkHTTPResult[struct {
			Walks map[string]string `json:"walks"`
		}](t, response)
		return snapshot.Walks
	}
	if len(manifest(other)) != 0 {
		t.Fatal("walk manifest crossed accounts")
	}
	stamp := manifest(owner)[create.ID]
	if stamp == "" {
		t.Fatal("missing walk manifest")
	}
	must((history.Postgres{Pool: pool}).Hide(ctx, owner.User.ID, result.Visit.ID))
	if manifest(owner)[create.ID] == stamp {
		t.Fatal("hidden visit did not invalidate diary")
	}
	hidden := walkHTTPResult[walks.Walk](t, do(owner, "GET", path, nil, "", 200)).Stops[0]
	if !hidden.Completed || hidden.VisitID != nil || hidden.PhotoID != nil || hidden.ConfirmedAt != nil || hidden.CapturedAt != nil {
		t.Fatal("hidden visit leaked", hidden)
	}
	_, err = pool.Exec(ctx, `DELETE FROM users WHERE id=$1`, owner.User.ID)
	must(err)
	for _, table := range []string{"walks", "walk_stops", "walk_actions"} {
		var count int
		column := "walk_id"
		if table == "walks" {
			column = "id"
		}
		must(pool.QueryRow(ctx, "SELECT count(*) FROM "+table+" WHERE "+column+"=$1", create.ID).Scan(&count))
		if count != 0 {
			t.Fatal("account cascade left rows", table, count)
		}
	}
}

// Change only the coordinate. A timestamp can also contain 53.9 seconds.
func equivalentLatitude(plan json.RawMessage) json.RawMessage {
	return json.RawMessage(strings.Replace(string(plan), `"lat":53.9,`, `"lat":53.900,`, 1))
}

func TestEquivalentWalkLatitudePreservesTimestamp(t *testing.T) {
	raw := json.RawMessage(`{"start":{"lat":53.9,"lon":27.55},"start_at":"2026-12-18T21:15:53.987Z"}`)
	want := `{"start":{"lat":53.900,"lon":27.55},"start_at":"2026-12-18T21:15:53.987Z"}`
	if got := string(equivalentLatitude(raw)); got != want {
		t.Fatalf("got %s", got)
	}
}
