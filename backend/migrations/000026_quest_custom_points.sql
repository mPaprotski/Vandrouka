-- +goose Up
ALTER TABLE quest_steps ALTER COLUMN place_id DROP NOT NULL, ADD COLUMN custom_point JSONB;
ALTER TABLE quest_steps ADD CONSTRAINT quest_step_target CHECK (
 (place_id IS NOT NULL AND custom_point IS NULL) OR
 (place_id IS NULL AND custom_point IS NOT NULL AND jsonb_typeof(custom_point)='object'
 AND custom_point ?& ARRAY['name','lat','lon']
 AND jsonb_typeof(custom_point->'name')='string' AND char_length(custom_point->>'name') BETWEEN 1 AND 120
 AND jsonb_typeof(custom_point->'lat')='number' AND jsonb_typeof(custom_point->'lon')='number'
 AND (custom_point->>'lat')::double precision BETWEEN -90 AND 90
 AND (custom_point->>'lon')::double precision BETWEEN -180 AND 180));
ALTER TABLE quest_run_steps ALTER COLUMN place_id DROP NOT NULL;
ALTER TABLE visit_photos ALTER COLUMN place_id DROP NOT NULL;
ALTER TABLE visit_photos ADD CONSTRAINT photo_target CHECK (place_id IS NOT NULL OR purpose='quest');
ALTER TABLE visit_photos ADD CONSTRAINT photo_owner_key UNIQUE (id,user_id);
ALTER TABLE quest_attempts ALTER COLUMN place_id DROP NOT NULL;
ALTER TABLE quest_attempts ADD CONSTRAINT quest_attempt_step FOREIGN KEY(run_id,position) REFERENCES quest_run_steps(run_id,position) ON DELETE CASCADE;
ALTER TABLE quest_attempts ADD CONSTRAINT quest_attempt_photo_owner FOREIGN KEY(photo_id,user_id) REFERENCES visit_photos(id,user_id) ON DELETE CASCADE;
-- +goose StatementBegin
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='quest_attempts'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%visit_id%' LOOP
 EXECUTE format('ALTER TABLE quest_attempts DROP CONSTRAINT %I',c.conname);
 END LOOP;
END $$;
-- +goose StatementEnd
ALTER TABLE quest_attempts ADD CONSTRAINT quest_acceptance_visit CHECK (
 (status='accepted' AND ((place_id IS NULL AND visit_id IS NULL AND xp_awarded=0) OR (place_id IS NOT NULL AND visit_id IS NOT NULL))) OR
 (status<>'accepted' AND visit_id IS NULL));
-- +goose Down
-- Refuse rollback with custom data rather than silently deleting user quests.
ALTER TABLE quest_steps ALTER COLUMN place_id SET NOT NULL;
ALTER TABLE quest_run_steps ALTER COLUMN place_id SET NOT NULL;
ALTER TABLE quest_attempts ALTER COLUMN place_id SET NOT NULL;
ALTER TABLE visit_photos ALTER COLUMN place_id SET NOT NULL;
ALTER TABLE quest_steps DROP CONSTRAINT quest_step_target, DROP COLUMN custom_point;
ALTER TABLE quest_attempts DROP CONSTRAINT quest_acceptance_visit, DROP CONSTRAINT quest_attempt_step, DROP CONSTRAINT quest_attempt_photo_owner;
ALTER TABLE quest_attempts ADD CHECK ((status='accepted')=(visit_id IS NOT NULL));
ALTER TABLE visit_photos DROP CONSTRAINT photo_target, DROP CONSTRAINT photo_owner_key;
