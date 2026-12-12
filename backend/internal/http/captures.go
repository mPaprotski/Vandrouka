package apihttp

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/yourname/vandrouka/backend/internal/captures"
	"github.com/yourname/vandrouka/backend/internal/media"
	"github.com/yourname/vandrouka/backend/internal/visits"
)

func captureJSON(w http.ResponseWriter, r *http.Request, target any) bool {
	kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || kind != "application/json" {
		Error(w, 415, "unsupported_media_type", "Требуется application/json")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	raw, err := io.ReadAll(r.Body)
	if err == nil {
		err = checkUniqueJSON(json.NewDecoder(bytes.NewReader(raw)))
	}
	if err == nil {
		d := json.NewDecoder(bytes.NewReader(raw))
		d.DisallowUnknownFields()
		err = d.Decode(target)
		if err == nil {
			var extra any
			if d.Decode(&extra) != io.EOF {
				err = captures.ErrInvalid
			}
		}
	}
	if err != nil {
		Error(w, 400, "invalid_request", "Некорректные параметры съёмки")
		return false
	}
	return true
}
func captureResult(w http.ResponseWriter, status int, value any, err error) {
	if err == nil {
		if status == 204 {
			w.WriteHeader(status)
		} else {
			JSON(w, status, value)
		}
		return
	}
	switch {
	case errors.Is(err, captures.ErrInvalid):
		Error(w, 400, "invalid_request", "Нужны свежие координаты с точностью до 30 м и допустимое место")
	case errors.Is(err, captures.ErrNotFound):
		Error(w, 404, "not_found", "Съёмка не найдена")
	case errors.Is(err, captures.ErrExpired):
		Error(w, 410, "capture_expired", "Время выбора места истекло. Сделайте новый снимок")
	case errors.Is(err, captures.ErrConflict):
		Error(w, 409, "capture_conflict", "Состояние съёмки изменилось. Обновите результат")
	default:
		mediaFailure(w, err)
	}
}

// RegisterCaptures shares the existing bounded photo concurrency and per-user upload budget.
func (h *mediaHandler) RegisterCaptures(r chi.Router, db captures.Postgres, photos *media.Service) {
	register := func(method, path string, upload bool, fn func(http.ResponseWriter, *http.Request, int64, string)) {
		r.MethodFunc(method, path, func(w http.ResponseWriter, r *http.Request) {
			user, ok := authenticateRequest(w, r, h.authentication)
			if !ok {
				return
			}
			if !h.admit(w, user.ID, upload) {
				return
			}
			defer func() { <-h.slots }()
			fn(w, r, user.ID, chi.URLParam(r, "capture_id"))
		})
	}
	register("PUT", "/v1/captures/{capture_id}", false, func(w http.ResponseWriter, r *http.Request, owner int64, id string) {
		var in struct {
			Location *struct {
				Lat        *float64  `json:"lat"`
				Lon        *float64  `json:"lon"`
				Accuracy   *float64  `json:"accuracy_m"`
				ObservedAt time.Time `json:"observed_at"`
			} `json:"location"`
		}
		if !captureJSON(w, r, &in) {
			return
		}
		l := in.Location
		if l == nil || l.Lat == nil || l.Lon == nil || l.Accuracy == nil {
			captureResult(w, 0, nil, captures.ErrInvalid)
			return
		}
		a, err := db.Create(r.Context(), owner, id, visits.Location{Lat: *l.Lat, Lon: *l.Lon, AccuracyM: *l.Accuracy, ObservedAt: l.ObservedAt}, time.Now().UTC())
		captureResult(w, 200, a, err)
	})
	register("GET", "/v1/captures/{capture_id}", false, func(w http.ResponseWriter, r *http.Request, owner int64, id string) {
		a, err := db.Get(r.Context(), owner, id)
		captureResult(w, 200, a, err)
	})
	register("PUT", "/v1/captures/{capture_id}/photo", true, func(w http.ResponseWriter, r *http.Request, owner int64, id string) {
		_, raw, mime, err := readPhotoFormFields(w, r, false)
		if err != nil {
			mediaFailure(w, err)
			return
		}
		a, err := db.Upload(r.Context(), owner, id, raw, mime, photos)
		captureResult(w, 200, a, err)
	})
	register("POST", "/v1/captures/{capture_id}/confirm", false, func(w http.ResponseWriter, r *http.Request, owner int64, id string) {
		var in struct {
			Place int64 `json:"place_id"`
		}
		if !captureJSON(w, r, &in) {
			return
		}
		result, err := db.Confirm(r.Context(), owner, id, in.Place)
		status := 201
		if result.Replay {
			status = 200
		}
		captureResult(w, status, result, err)
	})
	register("DELETE", "/v1/captures/{capture_id}", false, func(w http.ResponseWriter, r *http.Request, owner int64, id string) {
		captureResult(w, 204, nil, db.Cancel(r.Context(), owner, id))
	})
}
