-- +goose Up
CREATE TABLE walks (
    id UUID PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    city TEXT NOT NULL REFERENCES cities(slug),
    timezone TEXT NOT NULL CHECK (length(trim(timezone)) > 0),
    request JSONB NOT NULL CHECK (jsonb_typeof(request) = 'object'),
    variant JSONB NOT NULL CHECK (jsonb_typeof(variant) = 'object'),
    creation_hash BYTEA NOT NULL CHECK (octet_length(creation_hash) = 32),
    status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'finished')),
    started_at TIMESTAMPTZ NOT NULL CHECK (isfinite(started_at)),
    paused_at TIMESTAMPTZ CHECK (isfinite(paused_at)),
    paused_ms BIGINT NOT NULL DEFAULT 0 CHECK (paused_ms >= 0),
    finished_at TIMESTAMPTZ CHECK (isfinite(finished_at)),
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW() CHECK (isfinite(updated_at)),
    UNIQUE (id, user_id),
    CONSTRAINT walks_paused_state CHECK ((status = 'paused') = (paused_at IS NOT NULL)),
    CONSTRAINT walks_finished_state CHECK ((status = 'finished') = (finished_at IS NOT NULL)),
    CONSTRAINT walks_pause_after_start CHECK (paused_at IS NULL OR paused_at >= started_at),
    CONSTRAINT walks_finish_after_start CHECK (finished_at IS NULL OR finished_at >= started_at),
    -- paused_ms includes completed pauses. The current pause starts at paused_at.
    CONSTRAINT walks_paused_duration CHECK (
        paused_at IS NULL
        OR paused_ms <= floor(EXTRACT(EPOCH FROM (paused_at - started_at)) * 1000)
    ),
    CONSTRAINT walks_finished_duration CHECK (
        finished_at IS NULL
        OR paused_ms <= floor(EXTRACT(EPOCH FROM (finished_at - started_at)) * 1000)
    )
);

-- A paused walk occupies the owner's current-walk slot until it is finished.
CREATE UNIQUE INDEX walks_current_owner_idx ON walks(user_id)
    WHERE status IN ('active', 'paused');
CREATE INDEX walks_archive_idx ON walks(user_id, started_at DESC, id DESC)
    WHERE status = 'finished';

CREATE TABLE walk_stops (
    walk_id UUID NOT NULL,
    user_id BIGINT NOT NULL,
    position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 99),
    place_id BIGINT NOT NULL REFERENCES places(id),
    visit_id BIGINT,
    visit_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (visit_status = 'confirmed'),
    PRIMARY KEY (walk_id, place_id),
    UNIQUE (walk_id, position),
    FOREIGN KEY (walk_id, user_id) REFERENCES walks(id, user_id) ON DELETE CASCADE,
    -- This reference keeps owner, place and confirmed status consistent together.
    FOREIGN KEY (visit_id, user_id, place_id, visit_status)
        REFERENCES visits(id, user_id, place_id, status)
        -- Both rows are removed by the owner cascade. Check after all cascades run.
        DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX walk_stops_visit_idx ON walk_stops(visit_id) WHERE visit_id IS NOT NULL;

CREATE TABLE walk_actions (
    walk_id UUID NOT NULL REFERENCES walks(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('pause', 'resume', 'finish')),
    observed_at TIMESTAMPTZ NOT NULL CHECK (isfinite(observed_at)),
    PRIMARY KEY (walk_id, id)
);
CREATE INDEX walk_actions_time_idx ON walk_actions(walk_id, observed_at DESC);

-- +goose Down
DROP TABLE walk_actions;
DROP TABLE walk_stops;
DROP TABLE walks;
