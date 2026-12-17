package apihttp

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"time"
	"unicode/utf8"

	"github.com/yourname/vandrouka/backend/internal/visits"
)

func readVisitInput(w http.ResponseWriter, r *http.Request) (visits.Input, bool) {
	content, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || content != "application/json" {
		Error(w, 415, "unsupported_media_type", "Требуется application/json")
		return visits.Input{}, false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			Error(w, 413, "request_too_large", "Слишком большой запрос")
		} else {
			Error(w, 400, "invalid_request", "Не удалось прочитать параметры посещения")
		}
		return visits.Input{}, false
	}
	invalid := func() (visits.Input, bool) {
		Error(w, 400, "invalid_request", "Некорректные параметры посещения")
		return visits.Input{}, false
	}
	if !utf8.Valid(raw) || checkUniqueJSON(json.NewDecoder(bytes.NewReader(raw))) != nil {
		return invalid()
	}
	// Pointer coordinates distinguish missing/null fields from a valid zero fix.
	var body struct {
		CapturedAt *time.Time      `json:"captured_at"`
		PhotoID    string          `json:"photo_id"`
		WalkID     json.RawMessage `json:"walk_id"`
		Location   *struct {
			Lat        *float64  `json:"lat"`
			Lon        *float64  `json:"lon"`
			Accuracy   *float64  `json:"accuracy_m"`
			ObservedAt time.Time `json:"observed_at"`
		} `json:"location"`
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&body) != nil || decoder.Decode(new(any)) != io.EOF {
		return invalid()
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		return invalid()
	}
	for name := range fields {
		if name != "captured_at" && name != "photo_id" && name != "walk_id" && name != "location" {
			return invalid()
		}
	}
	var walkID string
	if len(body.WalkID) > 0 {
		// An absent walk_id preserves the old request. Explicit null/empty values are invalid.
		if json.Unmarshal(body.WalkID, &walkID) != nil || walkID == "" {
			return invalid()
		}
	}
	location := body.Location
	if location == nil || location.Lat == nil || location.Lon == nil || location.Accuracy == nil {
		Error(w, 400, "invalid_request", "Требуются координаты и точность GPS")
		return visits.Input{}, false
	}
	return visits.Input{CapturedAt: body.CapturedAt, PhotoID: body.PhotoID, WalkID: walkID, Location: visits.Location{
		Lat: *location.Lat, Lon: *location.Lon, AccuracyM: *location.Accuracy, ObservedAt: location.ObservedAt,
	}}, true
}
