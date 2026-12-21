package apihttp

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var errJobReplay = errors.New("route job already admitted")
var errJobConflict = errors.New("route job key reused with different input")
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

// SendBatch runs the commands in one implicit transaction. Keep the lock in
// its own statement: at READ COMMITTED the next statement sees the previous
// lock holder's commit. A lock inside the counting CTE would use a stale snapshot.
func lockedJobBatch() *pgx.Batch {
	b := new(pgx.Batch)
	b.Queue("SELECT pg_advisory_xact_lock($1)", routeJobLock)
	return b
}

func (s postgresRouteJobStore) Enqueue(ctx context.Context, id string, raw []byte) error {
	b := lockedJobBatch()
	b.Queue("DELETE FROM route_jobs WHERE state='done' AND expires_at<=clock_timestamp()")
	var unfinished, stored, retrySeconds int
	var replay, conflict bool
	b.Queue(`WITH capacity AS (
 SELECT count(*) FILTER (WHERE state <> 'done') AS unfinished, count(*) AS stored,
 GREATEST(1, ceil(extract(epoch FROM min(expires_at) - clock_timestamp())))::int AS retry
 FROM route_jobs
 ), prior AS (
 SELECT request=$2::bytea AS identical FROM route_jobs WHERE id=$1::text
 ), admitted AS (
 INSERT INTO route_jobs(id,request)
 SELECT $1::text,$2::bytea FROM capacity WHERE unfinished<$3 AND stored<$4 AND NOT EXISTS (SELECT 1 FROM prior)
 )
 SELECT unfinished,stored,retry, EXISTS(SELECT FROM prior WHERE identical), EXISTS(SELECT FROM prior WHERE NOT identical) FROM capacity`, id, raw, maxUnfinishedRouteJobs, maxStoredRouteJobs).QueryRow(func(row pgx.Row) error {
		return row.Scan(&unfinished, &stored, &retrySeconds, &replay, &conflict)
	})
	// Close drains every response, including deferred errors at commit.
	if err := s.pool.SendBatch(ctx, b).Close(); err != nil {
		return err
	}
	if replay {
		return errJobReplay
	}
	if conflict {
		return errJobConflict
	}
	if stored >= maxStoredRouteJobs {
		return &resultCapacityError{retrySeconds: retrySeconds}
	}
	if unfinished >= maxUnfinishedRouteJobs {
		return errJobBusy
	}
	return nil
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
	var busy bool
	b := lockedJobBatch()
	b.Queue(`WITH capacity AS (
 SELECT count(*) >= 2 AS busy FROM route_jobs WHERE state='running' AND lease_until>clock_timestamp()
 ), claimed AS (
 UPDATE route_jobs SET state='running',generation=generation+1,lease_until=clock_timestamp()+INTERVAL '30 seconds'
 WHERE NOT (SELECT busy FROM capacity) AND id=(
 SELECT id FROM route_jobs WHERE state='pending' OR (state='running' AND lease_until<=clock_timestamp())
 ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
 RETURNING id,request,generation
 )
 SELECT busy,COALESCE(id,''),request,COALESCE(generation,0)
 FROM capacity LEFT JOIN claimed ON true`).QueryRow(func(row pgx.Row) error {
		return row.Scan(&busy, &j.ID, &j.Request, &j.Generation)
	})
	if err := s.pool.SendBatch(ctx, b).Close(); err != nil {
		return storedRouteJob{}, err
	}
	if busy {
		return storedRouteJob{}, errJobBusy
	}
	if j.ID == "" {
		return storedRouteJob{}, errJobMissing
	}
	return j, nil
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
 WHERE id=$1 AND generation=$2 AND state='running' AND lease_until>clock_timestamp()`, pgx.QueryExecModeExec, j.ID, j.Generation, status, body)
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
