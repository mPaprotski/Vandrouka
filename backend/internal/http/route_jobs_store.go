package apihttp

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var errJobBusy = errors.New("route job capacity exhausted")
var errJobMissing = errors.New("route job not found")
var errJobLease = errors.New("route job lease lost")

type storedRouteJob struct {
	ID         string
	Request    []byte
	Generation int64
	Done       bool
	Status     int
	Body       []byte
}

type routeJobStore interface {
	Enqueue(context.Context, string, []byte) error
	Get(context.Context, string) (storedRouteJob, error)
	Claim(context.Context) (storedRouteJob, error)
	Renew(context.Context, storedRouteJob) error
	Finish(context.Context, storedRouteJob, int, []byte) error
	Release(context.Context, storedRouteJob) error
	Cleanup(context.Context) error
}

type postgresRouteJobStore struct{ pool *pgxpool.Pool }

// All admissions/claims share this transaction lock across server instances.
// Transactions never span routing, network requests or computation.
const (
	routeJobLock           int64 = 731927503
	maxUnfinishedRouteJobs       = 16
	// Reserve a result slot on admission so Finish never evicts an unexpired result.
	maxStoredRouteJobs = 256
)

type resultCapacityError struct{ retrySeconds int }

func (e *resultCapacityError) Error() string { return "route result capacity exhausted" }

func (s postgresRouteJobStore) Cleanup(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM route_jobs WHERE state='done' AND expires_at<=clock_timestamp()`)
	return err
}
func (s postgresRouteJobStore) Enqueue(ctx context.Context, id string, raw []byte) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", routeJobLock); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `DELETE FROM route_jobs WHERE state='done' AND expires_at<=clock_timestamp()`); err != nil {
		return err
	}
	// Count both limits in one snapshot. An expired lease still needs a worker.
	var unfinished, stored, retrySeconds int
	if err = tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE state <> 'done'), count(*),
  GREATEST(1, ceil(extract(epoch FROM min(expires_at) - clock_timestamp())))::int
  FROM route_jobs`).Scan(&unfinished, &stored, &retrySeconds); err != nil {
		return err
	}
	if stored >= maxStoredRouteJobs {
		return &resultCapacityError{retrySeconds: retrySeconds}
	}
	if unfinished >= maxUnfinishedRouteJobs {
		return errJobBusy
	}
	if _, err = tx.Exec(ctx, "INSERT INTO route_jobs(id,request) VALUES($1,$2)", id, raw); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
func (s postgresRouteJobStore) Get(ctx context.Context, id string) (storedRouteJob, error) {
	var j storedRouteJob
	j.ID = id
	err := s.pool.QueryRow(ctx, `SELECT state='done',COALESCE(status,0),result FROM route_jobs WHERE id=$1 AND (expires_at IS NULL OR expires_at>clock_timestamp())`, id).Scan(&j.Done, &j.Status, &j.Body)
	if errors.Is(err, pgx.ErrNoRows) {
		err = errJobMissing
	}
	return j, err
}
func (s postgresRouteJobStore) Claim(ctx context.Context) (storedRouteJob, error) {
	var j storedRouteJob
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return j, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", routeJobLock); err != nil {
		return j, err
	}
	var active int
	if err = tx.QueryRow(ctx, `SELECT count(*) FROM route_jobs WHERE state='running' AND lease_until>clock_timestamp()`).Scan(&active); err != nil {
		return j, err
	}
	if active >= 2 {
		return j, errJobBusy
	}
	err = tx.QueryRow(ctx, `UPDATE route_jobs SET state='running',generation=generation+1,lease_until=clock_timestamp()+INTERVAL '30 seconds'
 WHERE id=(SELECT id FROM route_jobs WHERE state='pending' OR (state='running' AND lease_until<=clock_timestamp()) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
 RETURNING id,request,generation`).Scan(&j.ID, &j.Request, &j.Generation)
	if errors.Is(err, pgx.ErrNoRows) {
		return j, errJobMissing
	}
	if err != nil {
		return j, err
	}
	return j, tx.Commit(ctx)
}
func (s postgresRouteJobStore) Renew(ctx context.Context, j storedRouteJob) error {
	tag, err := s.pool.Exec(ctx, `UPDATE route_jobs SET lease_until=clock_timestamp()+INTERVAL '30 seconds' WHERE id=$1 AND generation=$2 AND state='running' AND lease_until>clock_timestamp()`, j.ID, j.Generation)
	if err == nil && tag.RowsAffected() != 1 {
		return errJobLease
	}
	return err
}
func (s postgresRouteJobStore) Finish(ctx context.Context, j storedRouteJob, status int, body []byte) error {
	tag, err := s.pool.Exec(ctx, `UPDATE route_jobs SET state='done',lease_until=NULL,status=$3,result=$4,expires_at=clock_timestamp()+INTERVAL '5 minutes'
 WHERE id=$1 AND generation=$2 AND state='running' AND lease_until>clock_timestamp()`, j.ID, j.Generation, status, body)
	if err == nil && tag.RowsAffected() != 1 {
		return errJobLease
	}
	return err
}
func (s postgresRouteJobStore) Release(ctx context.Context, j storedRouteJob) error {
	_, err := s.pool.Exec(ctx, `UPDATE route_jobs SET state='pending',lease_until=NULL WHERE id=$1 AND generation=$2 AND state='running'`, j.ID, j.Generation)
	return err
}

// Short DB operations must not hang a worker or prevent shutdown.
func jobDBContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, 5*time.Second)
}
