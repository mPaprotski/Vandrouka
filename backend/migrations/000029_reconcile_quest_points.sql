-- +goose Up
-- Version 26 introduced either custom points or nearby captures. Preserve both
-- photo purposes on the captures lineage. Never replay a historical migration.
SET LOCAL lock_timeout = '5s';
-- +goose StatementBegin
DO $repair$
DECLARE acceptance_check name;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='quest_steps'::regclass
             AND attname='custom_point' AND NOT attisdropped) THEN
    RETURN;
  END IF;
  IF to_regclass('nearby_captures') IS NULL THEN
    RAISE EXCEPTION 'Unknown quest schema at version 28';
  END IF;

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
  ALTER TABLE visit_photos DROP CONSTRAINT visit_photos_place_required;
  ALTER TABLE visit_photos ADD CONSTRAINT photo_target CHECK (place_id IS NOT NULL OR purpose IN ('quest','capture'));
  ALTER TABLE visit_photos ADD CONSTRAINT photo_owner_key UNIQUE (id,user_id);
  ALTER TABLE quest_attempts ALTER COLUMN place_id DROP NOT NULL;
  ALTER TABLE quest_attempts ADD CONSTRAINT quest_attempt_step FOREIGN KEY(run_id,position) REFERENCES quest_run_steps(run_id,position) ON DELETE CASCADE;
  ALTER TABLE quest_attempts ADD CONSTRAINT quest_attempt_photo_owner FOREIGN KEY(photo_id,user_id) REFERENCES visit_photos(id,user_id) ON DELETE CASCADE;

  -- Match the original acceptance check by its columns, not its generated name.
  SELECT conname INTO STRICT acceptance_check
  FROM pg_constraint
  WHERE conrelid='quest_attempts'::regclass AND contype='c'
    AND (SELECT array_agg(attname::text ORDER BY attname)
         FROM pg_attribute WHERE attrelid=conrelid AND attnum=ANY(conkey))
        = ARRAY['status','visit_id'];
  EXECUTE format('ALTER TABLE quest_attempts DROP CONSTRAINT %I', acceptance_check);
  ALTER TABLE quest_attempts ADD CONSTRAINT quest_acceptance_visit CHECK (
   (status='accepted' AND ((place_id IS NULL AND visit_id IS NULL AND xp_awarded=0) OR (place_id IS NOT NULL AND visit_id IS NOT NULL))) OR
   (status<>'accepted' AND visit_id IS NULL));
END $repair$;
-- +goose StatementEnd

-- +goose Down
-- Keep the additive repair. Removing it could destroy user-created points
-- and would also break databases that already supported them at version 26.
SELECT 1;
