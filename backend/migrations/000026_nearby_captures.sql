-- +goose Up
ALTER TABLE visit_photos ALTER COLUMN place_id DROP NOT NULL;
ALTER TABLE visit_photos DROP CONSTRAINT visit_photos_purpose_check;
ALTER TABLE visit_photos ADD CONSTRAINT visit_photos_purpose_check CHECK (purpose IN ('visit','quest','capture'));
ALTER TABLE visit_photos ADD CONSTRAINT visit_photos_place_required CHECK (place_id IS NOT NULL OR purpose='capture');
CREATE TABLE nearby_captures (
 id UUID PRIMARY KEY,
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 location JSONB NOT NULL,
 candidates JSONB NOT NULL CHECK (jsonb_typeof(candidates)='array'),
 photo_id UUID UNIQUE REFERENCES visit_photos(id) ON DELETE SET NULL,
 upload_hash BYTEA CHECK (octet_length(upload_hash)=32),
 status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','cancelled')),
 selected_place_id BIGINT REFERENCES places(id),
 outcome JSONB,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '15 minutes',
 CHECK ((status='confirmed')=(outcome IS NOT NULL)),
 CHECK ((status='confirmed')=(selected_place_id IS NOT NULL))
);
CREATE INDEX nearby_captures_owner ON nearby_captures(user_id,created_at);

-- Delayed deletion protects late object-store writes for capture uploads too.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION queue_photo_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE delete_after TIMESTAMPTZ := NOW();
BEGIN
 IF OLD.status='uploading' THEN delete_after:=GREATEST(delete_after,OLD.upload_expires_at); END IF;
 IF TG_OP='DELETE' THEN
  INSERT INTO media_deletions(object_key,not_before) VALUES(OLD.object_key,delete_after) ON CONFLICT DO NOTHING;
  RETURN OLD;
 END IF;
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
  INSERT INTO media_deletions(object_key,not_before) VALUES(NEW.object_key,delete_after) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE nearby_captures;
DELETE FROM visit_photos WHERE purpose='capture';
ALTER TABLE visit_photos DROP CONSTRAINT visit_photos_place_required;
ALTER TABLE visit_photos DROP CONSTRAINT visit_photos_purpose_check;
ALTER TABLE visit_photos ADD CONSTRAINT visit_photos_purpose_check CHECK (purpose IN ('visit','quest'));
ALTER TABLE visit_photos ALTER COLUMN place_id SET NOT NULL;
