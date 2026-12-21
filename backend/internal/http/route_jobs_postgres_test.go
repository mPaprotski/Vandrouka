package apihttp

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func routeJobTestStore(t *testing.T) postgresRouteJobStore {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("TEST_DATABASE_DSN not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := "jobs_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = pool.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		pool.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { pool.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE"); pool.Close() })
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	isolated, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(isolated.Close)
	migration, err := os.ReadFile("../../migrations/000025_route_jobs.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = isolated.Exec(ctx, strings.Split(string(migration), "-- +goose Down")[0]); err != nil {
		t.Fatal(err)
	}
	return postgresRouteJobStore{isolated}
}
func jobID(n int) string { return fmt.Sprintf("%048x", n) }
func TestRouteJobsPostgresRecoveryAndFencing(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	id := jobID(1)
	raw := []byte(`{"seed":42}`)
	if err := s.Enqueue(ctx, id, raw); err != nil {
		t.Fatal(err)
	}
	first, err := s.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	// A new pool represents a new process; no in-memory state is transferred.
	cfg := s.pool.Config()
	restarted, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	next := postgresRouteJobStore{restarted}
	if _, err = next.Claim(ctx); !errors.Is(err, errJobMissing) {
		t.Fatalf("active lease stolen: %v", err)
	}
	if _, err = s.pool.Exec(ctx, `UPDATE route_jobs SET lease_until=clock_timestamp()-INTERVAL '1 second' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	second, err := next.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if second.Generation <= first.Generation || string(second.Request) != string(raw) {
		t.Fatal("request/generation not recovered")
	}
	if err = s.Finish(ctx, first, 200, []byte("stale")); !errors.Is(err, errJobLease) {
		t.Fatal("stale result accepted", err)
	}
	if err = s.Renew(ctx, first); !errors.Is(err, errJobLease) {
		t.Fatal("stale renewal accepted", err)
	}
	if err = s.Release(ctx, first); err != nil {
		t.Fatal(err)
	}
	if err = next.Renew(ctx, second); err != nil {
		t.Fatal("active lease renewal failed", err)
	}
	if err = next.Finish(ctx, second, 200, []byte(`{"complete":true}`)); err != nil {
		t.Fatal(err)
	}
	got, err := s.Get(ctx, id)
	if err != nil || !got.Done || got.Status != 200 || string(got.Body) != `{"complete":true}` {
		t.Fatal(got, err)
	}
	if _, err = s.pool.Exec(ctx, `UPDATE route_jobs SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Get(ctx, id); !errors.Is(err, errJobMissing) {
		t.Fatal("expired result returned", err)
	}
	if err = s.Cleanup(ctx); err != nil {
		t.Fatal(err)
	}
}
func TestRouteJobsPostgresGlobalCapacity(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	for n := 1; n <= 16; n++ {
		if err := s.Enqueue(ctx, jobID(n), []byte(`{}`)); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Enqueue(ctx, jobID(17), []byte(`{}`)); !errors.Is(err, errJobBusy) {
		t.Fatal("queue not bounded", err)
	}
	a, err := s.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if a.ID == b.ID {
		t.Fatal("duplicate claim")
	}
	if _, err = s.Claim(ctx); !errors.Is(err, errJobBusy) {
		t.Fatal("global worker limit ignored", err)
	}
	if err = s.Release(ctx, a); err != nil {
		t.Fatal(err)
	}
	next, err := s.Claim(ctx)
	if err != nil || next.ID != a.ID || next.Generation <= a.Generation {
		t.Fatal("released job not resumed", next, err)
	}
}
func TestRouteJobsWorkerResumesPersistedRequest(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	id := jobID(99)
	if err := s.Enqueue(ctx, id, []byte(`{"seed":42}`)); err != nil {
		t.Fatal(err)
	}
	manager := &RouteJobs{store: s}
	done := make(chan struct{})
	workctx, cancel := context.WithCancel(ctx)
	go func() {
		defer close(done)
		manager.worker(workctx, func(w http.ResponseWriter, r *http.Request) { JSON(w, 200, map[string]bool{"complete": true}) })
	}()
	defer func() { cancel(); <-done }()
	deadline := time.Now().Add(5 * time.Second)
	for {
		got, err := s.Get(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		if got.Done {
			if got.Status != 200 {
				t.Fatal(got)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("persisted job not resumed")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestRouteJobsShutdownRequeuesAndPanicPersists(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	id := jobID(10)
	if err := s.Enqueue(ctx, id, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	first, err := s.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	manager := &RouteJobs{store: s}
	workctx, cancel := context.WithCancel(ctx)
	manager.execute(workctx, first, func(w http.ResponseWriter, r *http.Request) { cancel(); <-r.Context().Done() })
	recovered, err := s.Claim(ctx)
	if err != nil || recovered.ID != id || recovered.Generation <= first.Generation {
		t.Fatal("shutdown lost job", recovered, err)
	}
	manager.execute(ctx, recovered, func(http.ResponseWriter, *http.Request) { panic("private value") })
	result, err := s.Get(ctx, id)
	if err != nil || !result.Done || result.Status != 500 || strings.Contains(string(result.Body), "private value") {
		t.Fatal("panic result not safely persisted", result, err)
	}
}
func TestRouteJobsConcurrentClaims(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	for n := 1; n <= 8; n++ {
		if err := s.Enqueue(ctx, jobID(n), []byte(`{}`)); err != nil {
			t.Fatal(err)
		}
	}
	results := make(chan storedRouteJob, 8)
	failures := make(chan error, 8)
	for n := 0; n < 8; n++ {
		go func() {
			j, err := s.Claim(ctx)
			if err != nil {
				failures <- err
			} else {
				results <- j
			}
		}()
	}
	seen := map[string]bool{}
	for n := 0; n < 8; n++ {
		select {
		case j := <-results:
			if seen[j.ID] {
				t.Fatal("duplicate worker ownership")
			}
			seen[j.ID] = true
		case err := <-failures:
			if !errors.Is(err, errJobBusy) {
				t.Fatal(err)
			}
		}
	}
	if len(seen) != 2 {
		t.Fatal("global concurrency limit", len(seen))
	}
}

func TestRouteJobsCompletedDoNotOccupyQueue(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	for n := 1; n <= 16; n++ {
		if err := s.Enqueue(ctx, jobID(n), []byte("{}")); err != nil {
			t.Fatal(err)
		}
		j, err := s.Claim(ctx)
		if err != nil {
			t.Fatal(err)
		}
		status := 200
		if n == 16 {
			status = 503
		}
		if err := s.Finish(ctx, j, status, []byte(jobID(n))); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Enqueue(ctx, jobID(17), []byte("{}")); err != nil {
		t.Fatalf("17th request with no unfinished jobs: %v", err)
	}
	for n, status := range map[int]int{1: 200, 16: 503} {
		got, err := s.Get(ctx, jobID(n))
		if err != nil || !got.Done || got.Status != status || string(got.Body) != jobID(n) {
			t.Fatalf("retained job %d: %+v, %v", n, got, err)
		}
	}
}

func TestRouteJobsConcurrentAdmissionWithRunningAndExpiredLease(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	for n := 1; n <= 3; n++ {
		if err := s.Enqueue(ctx, jobID(n), []byte("{}")); err != nil {
			t.Fatal(err)
		}
		j, err := s.Claim(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if n == 1 {
			if err := s.Finish(ctx, j, 200, []byte("{}")); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := s.pool.Exec(ctx, "UPDATE route_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1", jobID(2)); err != nil {
		t.Fatal(err)
	}
	const clients = 32
	results := make(chan error, clients)
	for i := 0; i < clients; i++ {
		go func(n int) { results <- s.Enqueue(ctx, jobID(n), []byte("{}")) }(i + 4)
	}
	accepted := 0
	for i := 0; i < clients; i++ {
		if err := <-results; err == nil {
			accepted++
		} else if !errors.Is(err, errJobBusy) {
			t.Error(err)
		}
	}
	if accepted != 14 {
		t.Fatalf("accepted %d, want 14 alongside two unfinished jobs", accepted)
	}
}

func TestRouteJobsReserveStorageUntilExpiry(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	// Leave exactly one slot. Competing connections must not both reserve it.
	_, err := s.pool.Exec(ctx, `INSERT INTO route_jobs(id,request,state,status,result,expires_at)
 SELECT lpad(to_hex(n),48,'0'),'{}','done',200,'{}',clock_timestamp()+CASE WHEN n=1 THEN interval '90 seconds' ELSE interval '5 minutes' END
 FROM generate_series(1,$1::int) n`, maxStoredRouteJobs-1)
	if err != nil {
		t.Fatal(err)
	}
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		go func(n int) { results <- s.Enqueue(ctx, jobID(n), []byte("{}")) }(maxStoredRouteJobs + i)
	}
	accepted := 0
	for i := 0; i < 2; i++ {
		err := <-results
		if err == nil {
			accepted++
			continue
		}
		var full *resultCapacityError
		if !errors.As(err, &full) || full.retrySeconds < 60 || full.retrySeconds > 90 {
			t.Errorf("storage backoff: %v", err)
		}
	}
	if accepted != 1 {
		t.Fatalf("reserved %d slots, want 1", accepted)
	}
	j, err := s.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Finish(ctx, j, 200, []byte("{}")); err != nil {
		t.Fatal(err)
	}
	if _, err = s.pool.Exec(ctx, "UPDATE route_jobs SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", jobID(1)); err != nil {
		t.Fatal(err)
	}
	if err = s.Enqueue(ctx, jobID(maxStoredRouteJobs+2), []byte("{}")); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Get(ctx, jobID(1)); !errors.Is(err, errJobMissing) {
		t.Fatal("expired result visible", err)
	}
	if got, err := s.Get(ctx, jobID(2)); err != nil || !got.Done {
		t.Fatal("live result evicted", err)
	}
}

func TestRouteJobBatchRollbackAndReuse(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	id := jobID(1)
	payload := []byte{0, 255, 42}
	if err := s.Enqueue(ctx, id, payload); err != nil {
		t.Fatal(err)
	}
	if _, err := s.pool.Exec(ctx, `INSERT INTO route_jobs(id,request,state,status,result,expires_at)
 VALUES($1,'{}','done',200,'{}',clock_timestamp()-interval '1 minute')`, jobID(2)); err != nil {
		t.Fatal(err)
	}
	// A database constraint failure must also roll back the preceding cleanup.
	if err := s.Enqueue(ctx, "invalid-id", []byte("invalid")); err == nil {
		t.Fatal("invalid ID accepted")
	}
	var count int
	if err := s.pool.QueryRow(ctx, "SELECT count(*) FROM route_jobs").Scan(&count); err != nil || count != 2 {
		t.Fatalf("partial commit: rows=%d err=%v", count, err)
	}
	j, err := s.Claim(ctx)
	if err != nil || j.ID != id || string(j.Request) != string(payload) || j.Generation != 1 {
		t.Fatalf("claim after failure: %+v %v", j, err)
	}
	if _, err = s.Claim(ctx); !errors.Is(err, errJobMissing) {
		t.Fatalf("empty queue: %v", err)
	}
	if err = s.Enqueue(ctx, jobID(3), payload); err != nil {
		t.Fatal(err)
	}
	if err = s.pool.QueryRow(ctx, "SELECT count(*) FROM route_jobs").Scan(&count); err != nil || count != 2 {
		t.Fatalf("cleanup: rows=%d err=%v", count, err)
	}
}

func TestRouteJobReplayUnderLock(t *testing.T) {
	s := routeJobTestStore(t)
	ctx := context.Background()
	id, raw := jobID(1), []byte("same")
	results := make(chan error, 8)
	for range 8 {
		go func() { results <- s.Enqueue(ctx, id, raw) }()
	}
	accepted := 0
	for range 8 {
		err := <-results
		if err == nil {
			accepted++
		} else if !errors.Is(err, errJobReplay) {
			t.Fatal(err)
		}
	}
	if accepted != 1 {
		t.Fatalf("admitted %d times", accepted)
	}
	for i := 2; i <= maxUnfinishedRouteJobs; i++ {
		if err := s.Enqueue(ctx, jobID(i), raw); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Enqueue(ctx, id, raw); !errors.Is(err, errJobReplay) {
		t.Fatal(err)
	}
	if err := s.Enqueue(ctx, id, []byte("changed")); !errors.Is(err, errJobConflict) {
		t.Fatal(err)
	}
	job, err := s.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Finish(ctx, job, 200, []byte("{}")); err != nil {
		t.Fatal(err)
	}
	if err = s.Enqueue(ctx, job.ID, raw); !errors.Is(err, errJobReplay) {
		t.Fatal(err)
	}
	got, err := s.Get(ctx, job.ID)
	if err != nil || !got.Done {
		t.Fatal("lost result", err)
	}
}
