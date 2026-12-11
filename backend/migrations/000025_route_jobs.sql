-- +goose Up
CREATE TABLE route_jobs (
 id TEXT PRIMARY KEY CHECK (id ~ '^[0-9a-f]{48}$'),
 request BYTEA NOT NULL CHECK (octet_length(request) <= 65536),
 state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','running','done')),
 generation BIGINT NOT NULL DEFAULT 0,
 lease_until TIMESTAMPTZ,
 status INTEGER CHECK (status BETWEEN 200 AND 599),
 result BYTEA,
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 expires_at TIMESTAMPTZ,
 CHECK ((state='running') = (lease_until IS NOT NULL)),
 CHECK ((state='done') = (result IS NOT NULL AND status IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE INDEX route_jobs_claim_idx ON route_jobs(created_at) WHERE state <> 'done';
CREATE INDEX route_jobs_expiry_idx ON route_jobs(expires_at) WHERE state = 'done';
-- +goose Down
DROP TABLE route_jobs;
