-- +goose Up
-- GPS observation time is not a reliable substitute for the shutter time.
ALTER TABLE visits ADD COLUMN captured_at timestamptz;
CREATE INDEX visits_event_history_idx ON visits
    (user_id, (COALESCE(captured_at, confirmed_at)) DESC, id DESC)
    WHERE status = 'confirmed' AND deleted_at IS NULL;

-- +goose Down
DROP INDEX visits_event_history_idx;
ALTER TABLE visits DROP COLUMN captured_at;
