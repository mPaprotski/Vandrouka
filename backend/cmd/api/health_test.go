package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHealthClock(t *testing.T) {
	for _, available := range []bool{true, false} {
		w := httptest.NewRecorder()
		start := time.Now().UTC().Truncate(time.Millisecond)
		health(func(context.Context) error {
			if !available {
				return context.DeadlineExceeded
			}
			return nil
		})(w, httptest.NewRequest("GET", "/health", nil))
		var body struct {
			Status     string
			ServerTime time.Time `json:"server_time"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("clock must not be cached")
		}
		if available {
			if w.Code != 200 || body.Status != "ok" || body.ServerTime.Before(start) || body.ServerTime.After(time.Now()) {
				t.Fatal(w.Code, body)
			}
		} else if w.Code != 503 || body.Status != "unavailable" || !body.ServerTime.IsZero() {
			t.Fatal(w.Code, body)
		}
	}
}
