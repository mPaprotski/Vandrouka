package apihttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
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
	j.active.Store(id, &routeProgress{ctx: ctx, start: time.Now()})
	for _, tc := range []struct{ stage, delay string }{{"catalog", "2"}, {"matrix", "2"}, {"planner", "1"}, {"directions", "1"}, {"persist", "1"}} {
		requestlog.SetStage(ctx, tc.stage)
		check(202, tc.delay)
	}
	j.active.Store(id, &routeProgress{ctx: ctx, start: time.Now().Add(-time.Minute)})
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

// Observe the handler entering its wait without depending on wall-clock sleeps.
type observedPoll struct {
	context.Context
	entered chan struct{}
}

func (o observedPoll) Done() <-chan struct{} {
	select {
	case o.entered <- struct{}{}:
	default:
	}
	return o.Context.Done()
}

func TestPollWakesOnFinishOrLostLease(t *testing.T) {
	for _, status := range []int{200, 503, 202} {
		id := strings.Repeat("b", 48)
		job := storedRouteJob{ID: id}
		store := &testRouteJobStore{claimed: true, job: &job}
		j := &RouteJobs{store: store}
		r := chi.NewRouter()
		j.register(context.Background(), r, func(http.ResponseWriter, *http.Request) { t.Error("unexpected generation") })
		defer j.Close()
		worker, finish := context.WithCancel(context.Background())
		defer finish()
		entered := make(chan struct{}, 1)
		j.active.Store(id, &routeProgress{ctx: observedPoll{worker, entered}, start: time.Now()})
		w := httptest.NewRecorder()
		returned := make(chan struct{})
		go func() { defer close(returned); r.ServeHTTP(w, httptest.NewRequest("GET", "/v1/routes/jobs/"+id, nil)) }()
		select {
		case <-entered:
		case <-time.After(time.Second):
			t.Fatal("poll did not wait")
		}
		if status != 202 {
			if err := store.Finish(worker, job, status, []byte("{}")); err != nil {
				t.Fatal(err)
			}
		}
		finish()
		select {
		case <-returned:
		case <-time.After(time.Second):
			t.Fatal("poll did not wake")
		}
		if w.Code != status || (status != 202 && w.Body.String() != "{}") || (status == 202 && w.Header().Get("Retry-After") != "1") {
			t.Fatalf("status %d: %v", status, w)
		}
	}
}

func TestBoundedPollDoesNotCancelWorker(t *testing.T) {
	j := &RouteJobs{}
	worker, stop := context.WithCancel(context.Background())
	defer stop()
	j.active.Store("a", &routeProgress{ctx: worker, start: time.Now()})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, other := j.waitForResult(context.Background(), "other", time.Second)
	_, cancelled := j.waitForResult(ctx, "a", time.Second)
	_, bounded := j.waitForResult(context.Background(), "a", time.Millisecond)
	if other || !cancelled || !bounded || worker.Err() != nil {
		t.Fatal("wrong poll scope")
	}
}

type deliveryStore struct {
	*testRouteJobStore
	writing chan struct{}
	commit  chan struct{}
	fail    bool
	reads   atomic.Int32
}

func (s *deliveryStore) Finish(ctx context.Context, job storedRouteJob, status int, body []byte) error {
	close(s.writing)
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-s.commit:
	}
	if s.fail {
		return errJobLease
	}
	return s.testRouteJobStore.Finish(ctx, job, status, body)
}

func (s *deliveryStore) Get(ctx context.Context, id string) (storedRouteJob, error) {
	s.reads.Add(1)
	return s.testRouteJobStore.Get(ctx, id)
}

func TestRouteJobCommittedDelivery(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		fail   bool
	}{{"success", 200, false}, {"error", 503, false}, {"fenced", 200, true}} {
		t.Run(tc.name, func(t *testing.T) {
			id := strings.Repeat("c", 48)
			store := &deliveryStore{testRouteJobStore: &testRouteJobStore{job: &storedRouteJob{ID: id}}, writing: make(chan struct{}), commit: make(chan struct{}), fail: tc.fail}
			manager := &RouteJobs{store: store}
			r := chi.NewRouter()
			manager.register(context.Background(), r, func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(`{"test":1}`))
			})
			defer manager.Close()
			select {
			case <-store.writing:
			case <-time.After(time.Second):
				t.Fatal("worker never reached Finish")
			}
			poll := func(ctx context.Context) *httptest.ResponseRecorder {
				w := httptest.NewRecorder()
				r.ServeHTTP(w, httptest.NewRequest("GET", "/v1/routes/jobs/"+id, nil).WithContext(ctx))
				return w
			}
			replies := make(chan *httptest.ResponseRecorder, 2)
			for i := 0; i < 2; i++ {
				entered := make(chan struct{}, 1)
				go func() { replies <- poll(observedPoll{context.Background(), entered}) }()
				select {
				case <-entered:
				case <-time.After(time.Second):
					t.Fatal("not waiting")
				}
			}
			select {
			case <-replies:
				t.Fatal("delivered before commit")
			default:
			}
			close(store.commit)
			check := func(w *httptest.ResponseRecorder) {
				t.Helper()
				if tc.fail {
					if w.Code != 202 || strings.Contains(w.Body.String(), "test") {
						t.Fatal("uncommitted response", w)
					}
				} else if w.Code != tc.status || w.Body.String() != `{"test":1}` {
					t.Fatal(w)
				}
			}
			for i := 0; i < 2; i++ {
				select {
				case w := <-replies:
					check(w)
				case <-time.After(time.Second):
					t.Fatal("poll stuck")
				}
			}
			var expected int32
			if tc.fail {
				expected = 2
			}
			if store.reads.Load() != expected {
				t.Fatalf("held GET reads: %d", store.reads.Load())
			}
			check(poll(context.Background()))
			if store.reads.Load() != expected+1 {
				t.Fatal("later GET bypassed storage")
			}
		})
	}
}

func TestEarlyPollJoinsClaim(t *testing.T) {
	id := strings.Repeat("a", 48)
	job := storedRouteJob{ID: id}
	store := &deliveryStore{testRouteJobStore: &testRouteJobStore{job: &job, claimed: true}, writing: make(chan struct{}), commit: make(chan struct{})}
	manager := &RouteJobs{store: store}
	r := chi.NewRouter()
	manager.register(context.Background(), r, func(http.ResponseWriter, *http.Request) { t.Error("unexpected generation") })
	defer manager.Close()
	manager.trackAdmission(id, time.Second)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	// The handler observes Done once while waiting for Claim and again
	// while waiting for the committed result. No sleeps or DB probes.
	entered := make(chan struct{}, 2)
	req := httptest.NewRequest("GET", "/v1/routes/jobs/"+id, nil).WithContext(observedPoll{ctx, entered})
	w := httptest.NewRecorder()
	returned := make(chan struct{})
	go func() { defer close(returned); r.ServeHTTP(w, req) }()
	wait := func(ch <-chan struct{}) {
		t.Helper()
		select {
		case <-ch:
		case <-ctx.Done():
			t.Fatal("poll did not advance")
		}
	}
	wait(entered)
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		manager.execute(ctx, job, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("{}")) })
	}()
	wait(store.writing)
	wait(entered)
	if _, ok := manager.starting.Load(id); ok {
		t.Fatal("claim signal retained")
	}
	close(store.commit)
	wait(returned)
	wait(finished)
	if w.Code != 200 || w.Body.String() != "{}" || store.reads.Load() != 0 {
		t.Fatalf("early GET missed handoff: %v reads=%d", w, store.reads.Load())
	}
}

func TestEarlyPollBoundaries(t *testing.T) {
	j := &RouteJobs{}
	j.trackAdmission("local", time.Second)
	defer j.signalClaim("local")
	if _, waited := j.waitForResult(context.Background(), "remote", time.Second); waited {
		t.Fatal("unrelated poll blocked")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if job, waited := j.waitForResult(ctx, "local", time.Second); !waited || job.Done {
		t.Fatal("cancelled poll")
	}
	if job, waited := j.waitForResult(context.Background(), "local", time.Millisecond); !waited || job.Done {
		t.Fatal("poll budget")
	}
	if _, ok := j.starting.Load("local"); !ok {
		t.Fatal("one GET cancelled other waiters")
	}
	j.trackAdmission("expired", time.Millisecond)
	if job, waited := j.waitForResult(context.Background(), "expired", time.Second); job.Done || waited {
		t.Fatal("expired admission did not fall back")
	}
	if _, ok := j.starting.Load("expired"); ok {
		t.Fatal("expired signal retained")
	}
	j.active.Store("claimed", &routeProgress{ctx: context.Background()})
	j.trackAdmission("claimed", time.Second)
	if _, ok := j.starting.Load("claimed"); ok {
		t.Fatal("missed earlier claim")
	}
}
