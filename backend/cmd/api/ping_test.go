package main

import (
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
)

func TestPingWithoutDependencies(t *testing.T) {
	r := chi.NewRouter()
	registerPing(r)
	for _, method := range []string{"GET", "POST"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, "/ping", nil))
		if method == "POST" {
			if w.Code != 405 {
				t.Fatalf("POST returned %d", w.Code)
			}
			continue
		}
		if w.Code != 204 || w.Body.Len() != 0 || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("unexpected ping: %d %v %q", w.Code, w.Header(), w.Body.String())
		}
	}
}
