-- +goose Up
CREATE TABLE saved_routes (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  route_key TEXT NOT NULL CHECK (route_key ~ '^[0-9a-f]{64}$'),
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id, route_key)
);
-- +goose Down
DROP TABLE saved_routes;
