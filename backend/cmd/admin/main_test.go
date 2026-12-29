package main

import (
	"crypto/rand"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAccess(t *testing.T) {
	pass := rand.Text()
	h := handler(nil, "editor", pass)
	for _, tc := range []struct {
		method, path, auth, origin string
		header                     bool
		want                       int
	}{
		{"GET", "/", "", "", false, 401},
		{"GET", "/editor.js", "", "", false, 401},
		{"GET", "/api/places", "", "", false, 401},
		{"POST", "/api/places", "", "", true, 401},
		{"POST", "/api/places", rand.Text(), "", true, 401},
		{"POST", "/api/places", pass, "https://other.invalid", true, 403},
		{"POST", "/api/places", pass, "", false, 403},
		{"POST", "/api/places", pass, "", true, 400},
		{"GET", "/api/places/1", "", "", false, 401},
		{"PUT", "/api/places/1", "", "", true, 401},
		{"PUT", "/api/places/1", pass, "https://other.invalid", true, 403},
		{"PUT", "/api/places/1", pass, "", false, 403},
		{"PUT", "/api/places/1", pass, "", true, 400},
		{"DELETE", "/api/places/1", "", "", true, 401},
		{"DELETE", "/api/places/1", pass, "https://other.invalid", true, 403},
		{"DELETE", "/api/places/1", pass, "", false, 403},
		{"DELETE", "/api/places/1", pass, "", true, 400},
		{"DELETE", "/api/places/trash/1", "", "", true, 401},
		{"DELETE", "/api/places/trash/1", pass, "https://other.invalid", true, 403},
		{"DELETE", "/api/places/trash/1", pass, "", false, 403},
		{"DELETE", "/api/places/trash/1", pass, "", true, 400},
		{"GET", "/api/places/trash", "", "", false, 401},
		{"POST", "/api/places/1/restore", "", "", true, 401},
		{"POST", "/api/places/1/restore", pass, "https://other.invalid", true, 403},
		{"POST", "/api/places/1/restore", pass, "", false, 403},
		{"POST", "/api/places/1/restore", pass, "", true, 400},
		{"POST", "/api/categories", "", "", true, 401},
		{"POST", "/api/categories", pass, "https://other.invalid", true, 403},
		{"POST", "/api/categories", pass, "", false, 403},
		{"POST", "/api/categories", pass, "", true, 400},
		{"PUT", "/api/categories/parks", "", "", true, 401},
		{"PUT", "/api/categories/parks", pass, "https://other.invalid", true, 403},
		{"PUT", "/api/categories/parks", pass, "", false, 403},
		{"PUT", "/api/categories/parks", pass, "", true, 400},
		{"GET", "/api/categories/parks/usage", "", "", false, 401},
		{"DELETE", "/api/categories/parks", "", "", true, 401},
		{"DELETE", "/api/categories/parks", pass, "https://other.invalid", true, 403},
		{"DELETE", "/api/categories/parks", pass, "", false, 403},
		{"DELETE", "/api/categories/parks", pass, "", true, 400},
		{"GET", "/", pass, "", false, 200},
	} {
		r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{"unexpected":true}`))
		if tc.auth != "" {
			r.SetBasicAuth("editor", tc.auth)
		}
		if tc.origin != "" {
			r.Header.Set("Origin", tc.origin)
		}
		if tc.header {
			r.Header.Set("X-Admin-Request", "1")
		}
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want || w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%s %s: got %d want %d", tc.method, tc.path, w.Code, tc.want)
		}
	}
}
