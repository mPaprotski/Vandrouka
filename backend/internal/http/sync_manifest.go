package apihttp

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Change detectors only, never authentication credentials. Include hidden visits
// and deleted photos so a second device invalidates its diary even without a new walk.
func RegisterSyncManifest(r chi.Router, authentication AuthService, pool *pgxpool.Pool) {
	r.Get("/v1/cities/minsk/catalog-version", func(w http.ResponseWriter, r *http.Request) {
		var revision string
		err := pool.QueryRow(r.Context(), `SELECT count(*)::text || ':' || coalesce(max(p.updated_at)::text,'')
 FROM places p JOIN cities c ON c.id=p.city_id WHERE c.slug='minsk' AND p.is_active`).Scan(&revision)
		if err != nil {
			failure(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		JSON(w, 200, revision)
	})
	r.Get("/v1/me/sync", func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		var visits, routes string
		var walks map[string]string
		err := pool.QueryRow(r.Context(), `SELECT
  (SELECT md5(coalesce(string_agg(jsonb_build_array(v.id,v.deleted_at,v.captured_at,f.deleted_at,f.status,p.name,p.is_active)::text,',' ORDER BY v.id),''))
   FROM visits v JOIN visit_photos f ON f.id=v.photo_id JOIN places p ON p.id=v.place_id
   WHERE v.user_id=$1 AND v.status='confirmed'),
  (SELECT md5(coalesce(string_agg(route_key,',' ORDER BY route_key),'')) FROM saved_routes WHERE user_id=$1),
  (SELECT coalesce(jsonb_object_agg(id,stamp),'{}'::jsonb) FROM (
    SELECT w.id,md5(w.revision::text||':'||coalesce(string_agg(jsonb_build_array(s.visit_id,v.deleted_at,v.captured_at,f.status,f.deleted_at)::text,',' ORDER BY s.position),'')) stamp
    FROM walks w JOIN walk_stops s ON s.walk_id=w.id AND s.user_id=w.user_id
    LEFT JOIN visits v ON v.id=s.visit_id LEFT JOIN visit_photos f ON f.id=v.photo_id
    WHERE w.user_id=$1 AND w.status='finished' GROUP BY w.id
  ) t)`, user.ID).Scan(&visits, &routes, &walks)
		if err != nil {
			failure(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		JSON(w, 200, map[string]any{"visits": visits, "routes": routes, "walks": walks})
	})
}
