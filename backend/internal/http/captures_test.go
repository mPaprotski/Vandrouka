package apihttp

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCaptureJSONRejectsAmbiguousBodies(t *testing.T) {
	for _, body := range []string{`{"place_id":1,"place_id":2}`, `{"place_id":1} {"place_id":2}`, `{"place_id":1,"unknown":true}`, `null`} {
		request := httptest.NewRequest("POST", "/v1/captures/id/confirm", strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		var input *struct {
			Place int64 `json:"place_id"`
		}
		ok := captureJSON(response, request, &input)
		if ok && input != nil {
			t.Fatalf("accepted %s", body)
		}
	}
}
