package apihttp

import (
	"context"
	"encoding/json"
	"github.com/go-chi/chi/v5"
	"github.com/yourname/vandrouka/backend/internal/requestlog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestRouteJobSurvivesHTTPTimeout(t *testing.T) {
	r := chi.NewRouter()
	release := make(chan struct{})
	finished := make(chan bool, 1)
	manager := &RouteJobs{store: &testRouteJobStore{}}
	defer manager.Close()
	manager.register(context.Background(), r, func(w http.ResponseWriter, req *http.Request) {
		<-release
		finished <- req.Context().Err() == nil
		JSON(w, 200, map[string]bool{"complete": true})
	})
	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequest("POST", "/v1/routes/jobs", strings.NewReader(`{"start":{"lat":53.9,"lon":27.56},"start_at":"2026-12-12T12:00:00+03:00","budget_minutes":60}`)).WithContext(ctx)
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	cancel()
	if w.Code != 202 {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
	var result map[string]string
	json.Unmarshal(w.Body.Bytes(), &result)
	poll := func() *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/v1/routes/jobs/"+result["job_id"], nil))
		return w
	}
	if poll().Code != 202 {
		t.Fatal("not pending")
	}
	close(release)
	if !<-finished {
		t.Fatal("HTTP cancellation killed job")
	}
	until := time.Now().Add(time.Second)
	for {
		w := poll()
		if w.Code == 200 {
			break
		}
		if time.Now().After(until) {
			t.Fatal("never completed")
		}
		time.Sleep(time.Millisecond)
	}
}

// An isolated store keeps HTTP lifecycle tests independent of database setup.
type testRouteJobStore struct {
	mu      sync.Mutex
	job     *storedRouteJob
	claimed bool
}

func (s *testRouteJobStore) Enqueue(_ context.Context, id string, raw []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.job = &storedRouteJob{ID: id, Request: raw}
	return nil
}
func (s *testRouteJobStore) Get(_ context.Context, id string) (storedRouteJob, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.job == nil || s.job.ID != id {
		return storedRouteJob{}, errJobMissing
	}
	return *s.job, nil
}
func (s *testRouteJobStore) Claim(context.Context) (storedRouteJob, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.job == nil || s.claimed {
		return storedRouteJob{}, errJobMissing
	}
	s.claimed = true
	return *s.job, nil
}
func (s *testRouteJobStore) Renew(context.Context, storedRouteJob) error { return nil }
func (s *testRouteJobStore) Finish(_ context.Context, _ storedRouteJob, status int, body []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.job.Done = true
	s.job.Status = status
	s.job.Body = body
	return nil
}
func (s *testRouteJobStore) Release(context.Context, storedRouteJob) error { return nil }
func (s *testRouteJobStore) Cleanup(context.Context) error                 { return nil }

type fullRouteJobStore struct {
	testRouteJobStore
	err error
}

func (s *fullRouteJobStore) Enqueue(context.Context, string, []byte) error { return s.err }

func TestRouteJobCapacityResponses(t *testing.T) {
	for _, tc := range []struct {
		stage, after string
		err          error
	}{
		{"route_queue_full", "10", errJobBusy},
		{"route_results_full", "123", &resultCapacityError{retrySeconds: 123}},
	} {
		t.Run(tc.stage, func(t *testing.T) {
			r := chi.NewRouter()
			manager := &RouteJobs{store: &fullRouteJobStore{err: tc.err}}
			defer manager.Close()
			manager.register(context.Background(), r, func(http.ResponseWriter, *http.Request) { t.Error("unexpected calculation") })
			ctx := requestlog.WithTrace(context.Background())
			req := httptest.NewRequest("POST", "/v1/routes/jobs", strings.NewReader(`{"start":{"lat":53.9,"lon":27.56},"start_at":"2026-12-12T12:00:00+03:00","budget_minutes":60}`)).WithContext(ctx)
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if w.Code != 429 || w.Header().Get("Retry-After") != tc.after || requestlog.Stage(ctx) != tc.stage || !strings.Contains(w.Body.String(), "rate_limited") {
				t.Fatalf("status=%d headers=%v stage=%s body=%s", w.Code, w.Header(), requestlog.Stage(ctx), w.Body.String())
			}
		})
	}
}

func TestRouteJobKeyHTTP(t *testing.T) {
	r := chi.NewRouter()
	store := &fullRouteJobStore{err: errJobReplay}
	manager := &RouteJobs{store: store}
	defer manager.Close()
	manager.register(context.Background(), r, func(http.ResponseWriter, *http.Request) { t.Error("unexpected generation") })
	post := func(status int, keys ...string) string {
		req := httptest.NewRequest("POST", "/v1/routes/jobs", strings.NewReader(`{"start":{"lat":53.9,"lon":27.56},"start_at":"2026-12-12T12:00:00+03:00","budget_minutes":60}`))
		req.Header.Set("Content-Type", "application/json")
		for _, key := range keys {
			req.Header.Add("Idempotency-Key", key)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	key := strings.Repeat("a", 48)
	post(400, key, key)
	post(400, "bad")
	post(400, strings.Repeat("g", 48))
	first := post(202, key)
	if strings.Contains(first, key) || first != post(202, key) || first == post(202, strings.Repeat("b", 48)) || post(202) == post(202) {
		t.Fatal("incorrect job identity")
	}
	store.err = errJobConflict
	post(409, key)
}
