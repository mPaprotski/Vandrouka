package apihttp

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/yourname/vandrouka/backend/internal/requestlog"
	"github.com/yourname/vandrouka/backend/internal/visits"
	"github.com/yourname/vandrouka/backend/internal/walks"
)

type VisitService interface {
	Confirm(context.Context, int64, int64, string, visits.Input, time.Time) (visits.Result, error)
}

func RegisterVisits(r chi.Router, authentication AuthService, service VisitService) {
	limits := newVisitLimits()
	r.Post("/v1/places/{id}/visits", func(w http.ResponseWriter, r *http.Request) {
		received := time.Now().UTC()
		requestlog.SetStage(r.Context(), "visits")
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		if !limits.admit(w, user.ID) {
			return
		}
		defer func() { <-limits.slots }()
		place, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
		if err != nil || place < 1 {
			Error(w, 400, "invalid_request", "Некорректное место")
			return
		}
		keys := r.Header.Values("Idempotency-Key")
		if len(keys) != 1 {
			Error(w, 400, "invalid_request", "Требуется один Idempotency-Key UUID")
			return
		}
		input, ok := readVisitInput(w, r)
		if !ok {
			return
		}
		result, err := service.Confirm(r.Context(), user.ID, place, keys[0], input, received)
		if err != nil {
			switch {
			case errors.Is(err, walks.ErrConflict), errors.Is(err, walks.ErrInvalid):
				Error(w, 409, "walk_conflict", "Прогулка завершена, на паузе или изменилась. Обновите её состояние.")
			case errors.Is(err, visits.ErrOfflineExpired):
				Error(w, 400, "offline_visit_expired", "С момента съёмки прошло больше 24 часов. Для подтверждения нужен новый снимок на месте.")
			case errors.Is(err, visits.ErrInvalid):
				Error(w, 400, "invalid_request", "Некорректные параметры посещения")
			case errors.Is(err, visits.ErrNotFound):
				Error(w, 404, "not_found", "Объект не найден")
			case errors.Is(err, visits.ErrConflict):
				Error(w, 409, "idempotency_conflict", "Ключ уже использован с другими параметрами")
			case errors.Is(err, visits.ErrPhotoUsed):
				Error(w, 409, "photo_already_used", "Фотография уже подтверждает другое посещение")
			default:
				failure(w, err)
			}
			return
		}
		if result.Visit.Status == visits.Rejected {
			code := *result.Visit.RejectionCode
			JSON(w, 422, map[string]any{"visit": result.Visit, "xp_awarded": 0, "error": map[string]string{"code": string(code), "message": visitRejectionMessage(code)}})
			return
		}
		status := 201
		if result.Replay {
			status = 200
		}
		JSON(w, status, result)
	})
}

func visitRejectionMessage(code visits.RejectionCode) string {
	messages := map[visits.RejectionCode]string{"too_far": "Подойдите ближе к месту", "poor_accuracy": "Дождитесь более точного GPS", "stale_location": "Получите свежую геопозицию", "future_location": "Проверьте время на устройстве", "inactive_place": "Место недоступно для посещения", "photo_not_ready": "Дождитесь готовности фотографии"}
	return messages[code]
}
