package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealthReturnsCurrentMode(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/health", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", response.Code, http.StatusOK)
	}
	if got := response.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
		t.Fatalf("Content-Type = %q, want application/json", got)
	}

	var payload healthResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if payload.Status != "ok" || payload.Mode != ModeDemo {
		t.Fatalf("payload = %+v, want ok/demo", payload)
	}
}

func TestModeEndpointUpdatesHealth(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	request := httptest.NewRequest(http.MethodPost, "/api/mode", strings.NewReader(`{"mode":"live"}`))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body: %s", response.Code, http.StatusOK, response.Body.String())
	}

	health := httptest.NewRecorder()
	server.Handler().ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	var payload healthResponse
	if err := json.Unmarshal(health.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode health response: %v", err)
	}
	if payload.Mode != ModeLive {
		t.Fatalf("mode = %q, want %q", payload.Mode, ModeLive)
	}
}

func TestModeEndpointRejectsInvalidPayload(t *testing.T) {
	tests := []struct {
		name        string
		contentType string
		body        string
		wantStatus  int
	}{
		{name: "invalid mode", contentType: "application/json", body: `{"mode":"other"}`, wantStatus: http.StatusBadRequest},
		{name: "invalid json", contentType: "application/json", body: `{`, wantStatus: http.StatusBadRequest},
		{name: "wrong content type", contentType: "text/plain", body: `{"mode":"demo"}`, wantStatus: http.StatusUnsupportedMediaType},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			server := New(Config{Mode: ModeDemo})
			request := httptest.NewRequest(http.MethodPost, "/api/mode", strings.NewReader(test.body))
			request.Header.Set("Content-Type", test.contentType)
			response := httptest.NewRecorder()
			server.Handler().ServeHTTP(response, request)
			if response.Code != test.wantStatus {
				t.Fatalf("status = %d, want %d", response.Code, test.wantStatus)
			}
		})
	}
}
