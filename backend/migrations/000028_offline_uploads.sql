-- +goose Up
ALTER TABLE visit_photos ADD COLUMN client_upload_id UUID, ADD COLUMN client_digest BYTEA;
CREATE UNIQUE INDEX visit_photo_upload_once ON visit_photos(user_id,client_upload_id)
 WHERE client_upload_id IS NOT NULL AND deleted_at IS NULL;
-- +goose Down
DROP INDEX visit_photo_upload_once;
ALTER TABLE visit_photos DROP COLUMN client_upload_id, DROP COLUMN client_digest;
