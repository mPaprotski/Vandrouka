package apihttp

import (
	"encoding/json"
	"net/http"
	"regexp"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yourname/vandrouka/backend/internal/walks"
)

var routeKey = regexp.MustCompile("^[0-9a-f]{64}$")

type savedRoute struct {
	Key      string          `json:"key"`
	Timezone string          `json:"timezone"`
	Request  json.RawMessage `json:"request"`
	Variant  json.RawMessage `json:"variant"`
}

func (s savedRoute) valid() bool {
	if !routeKey.MatchString(s.Key) || s.Timezone == "" || len(s.Timezone) > 100 {
		return false
	}
	if _, err := time.LoadLocation(s.Timezone); err != nil {
		return false
	}
	_, _, _, err := prepareWalkCreation(walks.Create{Request: s.Request, Variant: s.Variant})
	return err == nil
}
func RegisterSavedRoutes(r chi.Router, authentication AuthService, pool *pgxpool.Pool) {
	const path = "/v1/me/saved-routes"
	r.Post(path, func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		var in savedRoute
		if !walkBody(w, r, &in) {
			return
		}
		if !in.valid() {
			walkFailure(w, walks.ErrInvalid)
			return
		}
		data, err := json.Marshal(in)
		if err != nil {
			failure(w, err)
			return
		}
		tag, err := pool.Exec(r.Context(), `INSERT INTO saved_routes(user_id,route_key,payload) VALUES ($1,$2,$3) ON CONFLICT(user_id,route_key) DO UPDATE SET route_key=excluded.route_key WHERE saved_routes.payload=excluded.payload`, user.ID, in.Key, data)
		if err != nil {
			failure(w, err)
			return
		}
		if tag.RowsAffected() != 1 {
			Error(w, 409, "route_conflict", "У маршрута уже есть другая версия")
			return
		}
		w.WriteHeader(204)
	})
	r.Get(path, func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		after := r.URL.Query().Get("after")
		if after != "" && !routeKey.MatchString(after) {
			walkFailure(w, walks.ErrInvalid)
			return
		}
		rows, err := pool.Query(r.Context(), "SELECT payload FROM saved_routes WHERE user_id=$1 AND route_key>$2 ORDER BY route_key LIMIT 5", user.ID, after)
		if err != nil {
			failure(w, err)
			return
		}
		defer rows.Close()
		result := []json.RawMessage{}
		for rows.Next() {
			var data json.RawMessage
			if err = rows.Scan(&data); err != nil {
				failure(w, err)
				return
			}
			result = append(result, data)
		}
		if rows.Err() != nil {
			failure(w, rows.Err())
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		JSON(w, 200, result)
	})
}
