package apihttp

import (
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/yourname/vandrouka/backend/internal/requestlog"
)

// RequestLogging assigns server-owned IDs and logs only safe endpoint templates.
// Query strings, bodies, arbitrary URL segments and client IDs are not logged.
func RequestLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var random [16]byte
		if _, err := rand.Read(random[:]); err != nil {
			Error(w, 500, "internal", "Не удалось выполнить запрос")
			return
		}
		id := hex.EncodeToString(random[:])
		w.Header().Set("X-Request-ID", id)
		ctx := requestlog.WithTrace(r.Context())
		writer := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		started := time.Now()
		defer func() {
			status := writer.Status()
			if status == 0 {
				status = 200
			}
			slog.Info("HTTP request", "request_id", id, "method", r.Method, "path", endpointTemplate(r.URL.Path), "status", status, "duration_ms", float64(time.Since(started))/float64(time.Millisecond), "stage", requestlog.Stage(ctx))
		}()
		next.ServeHTTP(writer, r.WithContext(ctx))
	})
}

func endpointTemplate(path string) string {
	switch path {
	case "/v1/routes/jobs", "/v1/auth/oauth/attempts", "/v1/auth/oauth/complete", "/v1/me/exploration", "/v1/users/me/visits", "/v1/me/progress", "/v1/auth/refresh", "/v1/auth/logout", "/v1/visits/photo-upload", "/v1/auth/register", "/v1/auth/login", "/v1/me", "/health", "/ping", "/v1/cities/minsk/catalog-version", "/v1/cities", "/v1/routes/generate", "/v1/routes/recalculate":
		return path
	}
	parts := strings.Split(path, "/")
	if len(parts) == 5 && parts[1] == "v1" && parts[2] == "routes" && parts[3] == "jobs" && parts[4] != "" {
		return "/v1/routes/jobs/{job_id}"
	}
	if len(parts) == 6 && parts[1] == "v1" && parts[2] == "auth" && parts[3] == "oauth" {
		switch parts[4] {
		case "callback":
			return "/v1/auth/oauth/callback/{provider}"
		case "begin":
			return "/v1/auth/oauth/begin/{id}"
		}
	}
	if len(parts) == 6 && parts[1] == "v1" && parts[2] == "users" && parts[3] == "me" && parts[4] == "visits" {
		return "/v1/users/me/visits/{id}"
	}
	if len(parts) == 5 && parts[1] == "v1" && parts[2] == "places" && parts[4] == "visits" {
		return "/v1/places/{id}/visits"
	}
	if len(parts) == 5 && parts[1] == "v1" && parts[2] == "visits" && parts[3] == "photos" {
		return "/v1/visits/photos/{photo_id}"
	}
	if len(parts) == 4 && parts[1] == "v1" && parts[2] == "places" {
		return "/v1/places/{id}"
	}
	if len(parts) == 5 && parts[1] == "v1" && parts[2] == "cities" && (parts[4] == "categories" || parts[4] == "places") {
		return "/v1/cities/{slug}/" + parts[4]
	}
	if len(parts) >= 3 && parts[1] == "v1" {
		switch parts[2] {
		case "quests":
			if len(parts) == 3 || path == "/v1/quests/mine" {
				return path
			}
			return scopedEndpoint(parts, "quest_id", "editor", "publish", "archive", "runs")
		case "quest-runs":
			if path == "/v1/quest-runs/mine" {
				return path
			}
			return scopedEndpoint(parts, "run_id", "manage", "start", "finish", "joining", "join-code", "participants", "reviews")
		case "quest-participations":
			if path == "/v1/quest-participations/mine" || path == "/v1/quest-participations/join" {
				return path
			}
			return scopedEndpoint(parts, "id", "attempts")
		case "quest-attempts":
			return scopedEndpoint(parts, "id", "photo", "submit", "withdraw", "review")
		}
	}

	return "/unmatched"
}

func scopedEndpoint(parts []string, param string, actions ...string) string {
	prefix := "/v1/" + parts[2] + "/{" + param + "}"
	if len(parts) == 4 {
		return prefix
	}
	if len(parts) == 5 {
		for _, action := range actions {
			if parts[4] == action {
				return prefix + "/" + action
			}
		}
	}
	return "/unmatched"
}
