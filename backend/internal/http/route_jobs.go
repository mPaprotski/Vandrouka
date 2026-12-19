package apihttp

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yourname/vandrouka/backend/internal/requestlog"
)

// RouteJobs owns workers, not jobs: inputs, leases and results live in PostgreSQL.
// Restarted workers reclaim expired leases; generation fences stale completions.
type RouteJobs struct {
	store  routeJobStore
	cancel context.CancelFunc
	wg     sync.WaitGroup
	wake   chan struct{}
	active sync.Map // job ID -> *routeProgress, hints only; PostgreSQL owns the result
}

func NewPostgresRouteJobs(pool *pgxpool.Pool) *RouteJobs {
	return &RouteJobs{store: postgresRouteJobStore{pool}}
}
func (j *RouteJobs) Close() {
	if j.cancel != nil {
		j.cancel()
		j.wg.Wait()
	}
}
func (j *RouteJobs) register(parent context.Context, r chi.Router, generate http.HandlerFunc) {
	ctx, cancel := context.WithCancel(parent)
	j.cancel = cancel
	j.wake = make(chan struct{}, 2)
	for i := 0; i < 2; i++ {
		j.wg.Add(1)
		go func() { defer j.wg.Done(); j.worker(ctx, generate) }()
	}
	r.Post("/v1/routes/jobs", func(w http.ResponseWriter, req *http.Request) {
		raw, err := io.ReadAll(http.MaxBytesReader(w, req.Body, MaxRouteRequestBytes))
		if err != nil {
			Error(w, 413, "request_too_large", "Запрос слишком большой")
			return
		}
		validation := req.Clone(req.Context())
		validation.Body = io.NopCloser(bytes.NewReader(raw))
		if _, ok := ReadGenerateRouteRequest(w, validation); !ok {
			return
		}
		var token [24]byte
		if _, err = rand.Read(token[:]); err != nil {
			Error(w, 500, "internal", "Не удалось создать расчёт")
			return
		}
		id := hex.EncodeToString(token[:])
		dbctx, done := jobDBContext(req.Context())
		err = j.store.Enqueue(dbctx, id, raw)
		done()
		var full *resultCapacityError
		if errors.As(err, &full) {
			requestlog.SetStage(req.Context(), "route_results_full")
			w.Header().Set("Retry-After", strconv.Itoa(full.retrySeconds))
			Error(w, 429, "rate_limited", "Хранилище результатов заполнено. Повторите позже")
			return
		}
		if errors.Is(err, errJobBusy) {
			requestlog.SetStage(req.Context(), "route_queue_full")
			w.Header().Set("Retry-After", "10")
			Error(w, 429, "rate_limited", "Расчёты заняты")
			return
		}
		if err != nil {
			Error(w, 503, "unavailable", "Хранилище расчётов недоступно")
			return
		}
		// Wake an idle local worker without waiting for the recovery ticker.
		select {
		case j.wake <- struct{}{}:
		default:
		}
		JSON(w, 202, map[string]string{"job_id": id})
	})
	r.Get("/v1/routes/jobs/{job_id}", func(w http.ResponseWriter, req *http.Request) {
		id := chi.URLParam(req, "job_id")
		// The mobile GET has a 10s timeout. Reserve 5s for the DB and
		// 2s for transport. Never hold a connection during the wait.
		waited := j.waitForResult(req.Context(), id, 3*time.Second)
		if req.Context().Err() != nil {
			return
		}
		dbctx, done := jobDBContext(req.Context())
		job, err := j.store.Get(dbctx, id)
		done()
		if errors.Is(err, errJobMissing) {
			Error(w, 404, "not_found", "Расчёт не найден или истёк")
			return
		}
		if err != nil {
			Error(w, 503, "unavailable", "Хранилище расчётов недоступно")
			return
		}
		if !job.Done {
			delay := j.pollDelay(job.ID)
			if waited && delay == "2" {
				delay = "1"
			}
			w.Header().Set("Retry-After", delay)
			JSON(w, 202, map[string]bool{"pending": true})
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(job.Status)
		_, _ = w.Write(job.Body)
	})
}
func (j *RouteJobs) worker(ctx context.Context, generate http.HandlerFunc) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		if ctx.Err() != nil {
			return
		}
		dbctx, cancel := jobDBContext(ctx)
		err := j.store.Cleanup(dbctx)
		cancel()
		if err != nil && ctx.Err() == nil {
			slog.Warn("route job cleanup failed")
		}
		dbctx, cancel = jobDBContext(ctx)
		job, err := j.store.Claim(dbctx)
		cancel()
		if err == nil {
			j.execute(ctx, job, generate)
			continue
		}
		if !errors.Is(err, errJobMissing) && !errors.Is(err, errJobBusy) && ctx.Err() == nil {
			slog.Warn("route job claim failed")
		}
		select {
		case <-ctx.Done():
			return
		case <-j.wake:
		case <-ticker.C:
		}
	}
}

type routeProgress struct {
	ctx   context.Context
	start time.Time
}

// The worker cancels its context after Finish, or when it loses its lease.
// Either signal means re-read PostgreSQL, never infer success from the wakeup.
func (j *RouteJobs) waitForResult(ctx context.Context, id string, limit time.Duration) bool {
	value, ok := j.active.Load(id)
	if !ok {
		return false
	}
	done := value.(*routeProgress).ctx.Done()
	if done == nil {
		return false
	}
	timer := time.NewTimer(limit)
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-done:
	case <-timer.C:
	}
	return true
}

// A queued job or one running on another instance has no local timing hint.
func (j *RouteJobs) pollDelay(id string) string {
	value, ok := j.active.Load(id)
	if !ok {
		return "3"
	}
	progress := value.(*routeProgress)
	if time.Since(progress.start) >= time.Minute {
		return "5"
	}
	switch requestlog.Stage(progress.ctx) {
	case "directions", "planner", "persist":
		return "1"
	default:
		return "2"
	}
}

func (j *RouteJobs) execute(parent context.Context, job storedRouteJob, generate http.HandlerFunc) {
	ctx, cancel := context.WithCancel(requestlog.WithTimings(parent))
	defer cancel()
	progress := &routeProgress{ctx, time.Now()}
	j.active.Store(job.ID, progress)
	defer j.active.CompareAndDelete(job.ID, progress)
	heartDone := make(chan struct{})
	go func() {
		defer close(heartDone)
		timer := time.NewTicker(10 * time.Second)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
				dbctx, done := jobDBContext(ctx)
				err := j.store.Renew(dbctx, job)
				done()
				if err != nil {
					cancel()
					return
				}
			}
		}
	}()
	result := &guardWriter{header: make(http.Header)}
	func() {
		defer func() {
			if recover() != nil {
				result = &guardWriter{header: make(http.Header)}
				Error(result, 500, "internal", "Ошибка расчёта")
			}
		}()
		req, _ := http.NewRequestWithContext(ctx, http.MethodPost, "http://localhost/v1/routes/generate", bytes.NewReader(job.Request))
		req.Header.Set("Content-Type", "application/json")
		generate(result, req)
	}()
	// Stop heartbeat only after persisting the result; do not renew released leases.
	if ctx.Err() == nil {
		status := result.status
		if status == 0 {
			status = 200
		}
		requestlog.SetStage(ctx, "persist")
		dbctx, done := jobDBContext(ctx)
		err := j.store.Finish(dbctx, job, status, result.body.Bytes())
		done()
		if err != nil {
			slog.Warn("route job result persistence failed")
		} else {
			slog.Info("route job completed", "status", status, "duration_ms", time.Since(progress.start).Milliseconds(), "stages_ms", requestlog.StageMillis(ctx))
		}
	}
	cancel()
	<-heartDone
	// On shutdown, lost lease or failed persistence, leave durable work retryable.
	dbctx, done := jobDBContext(context.Background())
	defer done()
	if err := j.store.Release(dbctx, job); err != nil {
		slog.Warn("route job release pending lease expiry")
	}
}
