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
		JSON(w, 202, map[string]string{"job_id": id})
	})
	r.Get("/v1/routes/jobs/{job_id}", func(w http.ResponseWriter, req *http.Request) {
		dbctx, done := jobDBContext(req.Context())
		job, err := j.store.Get(dbctx, chi.URLParam(req, "job_id"))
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
			w.Header().Set("Retry-After", "10")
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
		case <-ticker.C:
		}
	}
}
func (j *RouteJobs) execute(parent context.Context, job storedRouteJob, generate http.HandlerFunc) {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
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
		dbctx, done := jobDBContext(ctx)
		err := j.store.Finish(dbctx, job, status, result.body.Bytes())
		done()
		if err != nil {
			slog.Warn("route job result persistence failed")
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
