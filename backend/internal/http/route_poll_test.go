package apihttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/yourname/vandrouka/backend/internal/requestlog"
)

func TestAdaptiveRoutePoll(t *testing.T) {
	id := strings.Repeat("a", 48)
	store := &testRouteJobStore{claimed: true, job: &storedRouteJob{ID: id}}
	j := &RouteJobs{store: store}
	r := chi.NewRouter()
	j.register(context.Background(), r, func(http.ResponseWriter, *http.Request) { t.Error("unexpected generation") })
	defer j.Close()
	check := func(status int, delay string) {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/v1/routes/jobs/"+id, nil))
		if w.Code != status || w.Header().Get("Retry-After") != delay {
			t.Fatalf("got %d %v want %d delay %q", w.Code, w.Header(), status, delay)
		}
		if status == 202 && strings.TrimSpace(w.Body.String()) != `{"pending":true}` {
			t.Fatal(w.Body.String())
		}
	}
	check(202, "3")
	ctx := requestlog.WithTimings(context.Background())
	j.active.Store(id, &routeProgress{ctx, time.Now()})
	for _, tc := range []struct{ stage, delay string }{{"catalog", "2"}, {"matrix", "2"}, {"planner", "1"}, {"directions", "1"}, {"persist", "1"}} {
		requestlog.SetStage(ctx, tc.stage)
		check(202, tc.delay)
	}
	j.active.Store(id, &routeProgress{ctx, time.Now().Add(-time.Minute)})
	check(202, "5")
	if err := store.Finish(ctx, *store.job, 200, []byte("{}")); err != nil {
		t.Fatal(err)
	}
	check(200, "")
}

func TestWorkerPublishesProgressOnlyWhileExecuting(t *testing.T) {
	job := storedRouteJob{ID: "job"}
	j := &RouteJobs{store: &testRouteJobStore{job: &job, claimed: true}}
	j.execute(context.Background(), job, func(w http.ResponseWriter, r *http.Request) {
		requestlog.SetStage(r.Context(), "directions")
		if j.pollDelay(job.ID) != "1" || j.pollDelay("other") != "3" {
			t.Error("incorrect job scope")
		}
		w.WriteHeader(200)
	})
	if _, ok := j.active.Load(job.ID); ok {
		t.Fatal("stale progress retained")
	}
}

func TestRoutePollLimitsIndependent(t *testing.T) {
	work, polls := limits(t), limits(t)
	now := time.Now()
	work.now = func() time.Time { return now }
	polls.now = work.now
	handler := RouteAdmission(work, polls)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(202) }))
	check := func(method string, status int) {
		t.Helper()
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(method, "/v1/routes/jobs", nil))
		if w.Code != status || (status == 429 && w.Header().Get("Retry-After") != "10") {
			t.Fatal(method, w.Code, w.Header())
		}
	}
	check("POST", 202)
	check("GET", 202)
	check("GET", 202)
	check("GET", 429)
	check("POST", 202)
	check("POST", 429)
}
