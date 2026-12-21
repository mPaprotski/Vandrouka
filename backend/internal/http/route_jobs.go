package apihttp

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yourname/vandrouka/backend/internal/requestlog"
)

// RouteJobs owns workers, not jobs: inputs, leases and results live in PostgreSQL.
// Restarted workers reclaim expired leases; generation fences stale completions.
type RouteJobs struct {
	store    routeJobStore
	cancel   context.CancelFunc
	wg       sync.WaitGroup
	wake     chan struct{}
	starting sync.Map // ID -> chan struct{}, local admission until claim or expiry
	active   sync.Map // job ID -> *routeProgress, in-flight handoff only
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
	// Enqueue also removes expired rows before checking capacity.
	j.wg.Add(1)
	go func() {
		defer j.wg.Done()
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				dbctx, done := jobDBContext(ctx)
				err := j.store.Cleanup(dbctx)
				done()
				if err != nil && ctx.Err() == nil {
					slog.Warn("route job cleanup failed")
				}
			}
		}
	}()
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
		// This endpoint is anonymous. The random key is a bearer secret,
		// never a logged request identifier. Legacy clients omit it.
		if keys := req.Header.Values("Idempotency-Key"); len(keys) > 0 {
			key, decodeErr := hex.DecodeString(keys[0])
			if len(keys) != 1 || decodeErr != nil || len(key) != len(token) {
				Error(w, 400, "invalid_request", "Некорректный ключ расчёта")
				return
			}
			digest := sha256.Sum256(key)
			copy(token[:], digest[:])
		} else if _, err = rand.Read(token[:]); err != nil {
			Error(w, 500, "internal", "Не удалось создать расчёт")
			return
		}
		id := hex.EncodeToString(token[:])
		dbctx, done := jobDBContext(req.Context())
		err = j.store.Enqueue(dbctx, id, raw)
		done()
		if errors.Is(err, errJobReplay) {
			requestlog.SetStage(req.Context(), "route_job_replay")
			JSON(w, 202, map[string]string{"job_id": id})
			return
		}
		if errors.Is(err, errJobConflict) {
			Error(w, 409, "idempotency_conflict", "Ключ уже использован для другого расчёта")
			return
		}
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
		// A fast first GET may beat Claim. Only accepted local IDs get a
		// short-lived signal. Other instances and recovery still use the store.
		j.trackAdmission(id, time.Second)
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
		job, waited := j.waitForResult(req.Context(), id, 3*time.Second)
		if req.Context().Err() != nil {
			return
		}
		var err error
		if !job.Done {
			dbctx, done := jobDBContext(req.Context())
			job, err = j.store.Get(dbctx, id)
			done()
		} else {
			requestlog.SetStage(req.Context(), "route_result_handoff")
		}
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

// The ticker can claim between Enqueue and registration. Check active
// after storing the signal to cover both orders without a missed wakeup.
func (j *RouteJobs) trackAdmission(id string, ttl time.Duration) {
	started := make(chan struct{})
	j.starting.Store(id, started)
	if _, ok := j.active.Load(id); ok {
		j.signalClaim(id)
		return
	}
	time.AfterFunc(ttl, func() {
		if j.starting.CompareAndDelete(id, started) {
			close(started)
		}
	})
}

func (j *RouteJobs) signalClaim(id string) {
	if started, ok := j.starting.LoadAndDelete(id); ok {
		close(started.(chan struct{}))
	}
}

type routeProgress struct {
	ctx       context.Context
	start     time.Time
	committed atomic.Pointer[storedRouteJob]
}

// The worker cancels its context after Finish, or when it loses its lease.
// Cancellation alone is never proof of a commit. Fall back to the store unless
// this exact worker published a successful, generation-fenced Finish.
func (j *RouteJobs) waitForResult(ctx context.Context, id string, limit time.Duration) (storedRouteJob, bool) {
	timer := time.NewTimer(limit)
	defer timer.Stop()
	if started, ok := j.starting.Load(id); ok {
		select {
		case <-ctx.Done():
			return storedRouteJob{}, true
		case <-timer.C:
			return storedRouteJob{}, true
		case <-started.(chan struct{}):
		}
	}
	value, ok := j.active.Load(id)
	if !ok {
		return storedRouteJob{}, false
	}
	progress := value.(*routeProgress)
	done := progress.ctx.Done()
	if done == nil {
		return storedRouteJob{}, false
	}
	select {
	case <-ctx.Done():
	case <-done:
		if result := progress.committed.Load(); result != nil {
			return *result, true
		}
	case <-timer.C:
	}
	return storedRouteJob{}, true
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
	progress := &routeProgress{ctx: ctx, start: time.Now()}
	j.active.Store(job.ID, progress)
	j.signalClaim(job.ID)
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
			// Finish has committed. The writer is no longer modified. Detach
			// before waking waiters so later GETs always consult PostgreSQL.
			j.active.CompareAndDelete(job.ID, progress)
			progress.committed.Store(&storedRouteJob{ID: job.ID, Done: true, Status: status, Body: result.body.Bytes()})
			cancel()
			<-heartDone
			slog.Info("route job completed", "status", status, "duration_ms", time.Since(progress.start).Milliseconds(), "stages_ms", requestlog.StageMillis(ctx))
			return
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
