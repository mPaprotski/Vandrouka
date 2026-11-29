package apihttp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/yourname/vandrouka/backend/internal/walks"
)

type WalkService interface {
	Create(context.Context, int64, walks.Create, string, []int64) (walks.Walk, error)
	Current(context.Context, int64) (*walks.Walk, error)
	List(context.Context, int64, string) (walks.Page, error)
	Get(context.Context, int64, string) (walks.Walk, error)
	Act(context.Context, int64, string, walks.Action) (walks.Walk, error)
	AttachVisit(context.Context, int64, string, int64) (walks.Walk, error)
}

func walkBody(w http.ResponseWriter, r *http.Request, target any) bool {
	content, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || content != "application/json" {
		Error(w, 415, "unsupported_media_type", "Требуется application/json")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 2*1024*1024)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			Error(w, 413, "request_too_large", "Слишком большой запрос прогулки")
		} else {
			Error(w, 400, "invalid_request", "Не удалось прочитать запрос прогулки")
		}
		return false
	}
	if !utf8.Valid(body) {
		Error(w, 400, "invalid_request", "JSON должен быть в UTF-8")
		return false
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	if checkUniqueJSON(decoder) != nil {
		Error(w, 400, "invalid_request", "Некорректный JSON прогулки")
		return false
	}
	decoder = json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if decoder.Decode(target) != nil || decoder.Decode(new(any)) != io.EOF {
		Error(w, 400, "invalid_request", "Некорректные параметры прогулки")
		return false
	}
	return true
}
func walkFailure(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, walks.ErrInvalid):
		Error(w, 400, "invalid_request", "Проверьте параметры прогулки")
	case errors.Is(err, walks.ErrNotFound):
		Error(w, 404, "not_found", "Прогулка не найдена")
	case errors.Is(err, walks.ErrConflict):
		Error(w, 409, "walk_conflict", "Прогулка изменилась на другом устройстве. Загрузите состояние с сервера.")
	default:
		failure(w, err)
	}
}
func RegisterWalks(r chi.Router, authentication AuthService, service WalkService) {
	r.Post("/v1/me/walks", func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		var body walks.Create
		if !walkBody(w, r, &body) {
			return
		}
		body, city, ids, err := prepareWalkCreation(body)
		if err != nil {
			walkFailure(w, err)
			return
		}
		result, err := service.Create(r.Context(), user.ID, body, city, ids)
		if err != nil {
			walkFailure(w, err)
			return
		}
		JSON(w, 200, result)
	})
	r.Get("/v1/me/walks/current", func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		result, err := service.Current(r.Context(), user.ID)
		if err != nil {
			walkFailure(w, err)
			return
		}
		JSON(w, 200, map[string]any{"walk": result})
	})
	r.Get("/v1/me/walks", func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		query, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil {
			walkFailure(w, walks.ErrInvalid)
			return
		}
		for k, v := range query {
			if k != "cursor" || len(v) != 1 {
				walkFailure(w, walks.ErrInvalid)
				return
			}
		}
		result, err := service.List(r.Context(), user.ID, query.Get("cursor"))
		if err != nil {
			walkFailure(w, err)
			return
		}
		JSON(w, 200, result)
	})
	r.Get("/v1/me/walks/{walk_id}", func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		result, err := service.Get(r.Context(), user.ID, chi.URLParam(r, "walk_id"))
		if err != nil {
			walkFailure(w, err)
			return
		}
		JSON(w, 200, result)
	})
	r.Post("/v1/me/walks/{walk_id}/actions", func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		var body walks.Action
		if !walkBody(w, r, &body) {
			return
		}
		result, err := service.Act(r.Context(), user.ID, chi.URLParam(r, "walk_id"), body)
		if err != nil {
			walkFailure(w, err)
			return
		}
		JSON(w, 200, result)
	})
	r.Post("/v1/me/walks/{walk_id}/visits", func(w http.ResponseWriter, r *http.Request) {
		user, ok := authenticateRequest(w, r, authentication)
		if !ok {
			return
		}
		var body struct {
			VisitID int64 `json:"visit_id"`
		}
		if !walkBody(w, r, &body) {
			return
		}
		result, err := service.AttachVisit(r.Context(), user.ID, chi.URLParam(r, "walk_id"), body.VisitID)
		if err != nil {
			walkFailure(w, err)
			return
		}
		JSON(w, 200, result)
	})
}
