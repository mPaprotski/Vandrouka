package media

import (
	"context"
	"crypto/sha256"
	"errors"
	"github.com/google/uuid"
	"github.com/yourname/vandrouka/backend/internal/visits"
)

type uploadKey struct{}
type uploadIdentity struct {
	key  string
	hash [32]byte
}

func WithUploadKey(ctx context.Context, key string, body []byte) (context.Context, error) {
	id, err := uuid.Parse(key)
	if err != nil || id.String() != key {
		return ctx, ErrInvalid
	}
	return context.WithValue(ctx, uploadKey{}, uploadIdentity{key, sha256.Sum256(body)}), nil
}

func (p Postgres) reserve(ctx context.Context, owner, place int64, extension string, u uploadIdentity) (visits.Photo, error) {
	photo, err := scanPhoto(p.Pool.QueryRow(ctx, `WITH new_id AS (SELECT gen_random_uuid() AS id)
 INSERT INTO visit_photos(id,user_id,place_id,object_key,upload_expires_at,client_upload_id,client_digest)
 SELECT new_id.id,$1,p.id,'visit-photos/'||new_id.id::text||$3,NOW()+INTERVAL '15 minutes',$4,$5
 FROM places p CROSS JOIN new_id WHERE p.id=$2 AND p.is_active
 ON CONFLICT DO NOTHING RETURNING `+photoColumns, owner, place, extension, u.key, u.hash[:]))
	if !errors.Is(err, ErrNotFound) {
		return photo, err
	}
	photo, err = scanPhoto(p.Pool.QueryRow(ctx, "SELECT "+photoColumns+" FROM visit_photos WHERE user_id=$1 AND place_id=$2 AND client_upload_id=$3 AND client_digest=$4 AND deleted_at IS NULL", owner, place, u.key, u.hash[:]))
	if err == nil && photo.Status != visits.Ready {
		return visits.Photo{}, ErrUnavailable
	}
	return photo, err
}
