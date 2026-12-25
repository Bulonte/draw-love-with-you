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
	if payload.Mode != ModeDemo || payload.AIAvailable {
		t.Fatalf("payload = %+v, want demo with unavailable AI", payload)
	}
	if strings.Contains(response.Body.String(), "status") {
		t.Fatalf("health response contains undocumented status field: %s", response.Body.String())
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
	var modePayload modeResponse
	if err := json.Unmarshal(response.Body.Bytes(), &modePayload); err != nil {
		t.Fatal(err)
	}
	if modePayload.Mode != ModeLive {
		t.Fatalf("mode response = %+v, want live", modePayload)
	}
}

func TestModeEndpointRejectsInvalidPayload(t *testing.T) {
	tests := []struct {
		name        string
		contentType string
		body        string
		wantStatus  int
	}{
		{name: "invalid mode", contentType: "application/json", body: `{"mode":"other","request_id":"req-9"}`, wantStatus: http.StatusBadRequest},
		{name: "mode body too large", contentType: "application/json", body: `{"mode":"live","padding":"` + strings.Repeat("x", 2048) + `"}`, wantStatus: http.StatusBadRequest},
		{name: "invalid json", contentType: "application/json", body: `{`, wantStatus: http.StatusBadRequest},
		{name: "wrong content type", contentType: "text/plain", body: `{"mode":"demo"}`, wantStatus: http.StatusBadRequest},
		{name: "unknown field", contentType: "application/json", body: `{"mode":"live","extra":true}`, wantStatus: http.StatusBadRequest},
		{name: "trailing json", contentType: "application/json", body: `{"mode":"live"}{"mode":"demo"}`, wantStatus: http.StatusBadRequest},
		{name: "body too large", contentType: "application/json", body: `{"mode":"live","padding":"` + strings.Repeat("x", 2048) + `"}`, wantStatus: http.StatusBadRequest},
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
			if test.name == "invalid mode" {
				var payload errorResponse
				if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
					t.Fatal(err)
				}
				if payload.Code != "MODE_NOT_FOUND" || payload.RequestID != "req-9" {
					t.Fatalf("error payload = %+v, want MODE_NOT_FOUND with request_id", payload)
				}
			}
			health := httptest.NewRecorder()
			server.Handler().ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/api/health", nil))
			var current healthResponse
			if err := json.Unmarshal(health.Body.Bytes(), &current); err != nil {
				t.Fatal(err)
			}
			if current.Mode != ModeDemo {
				t.Fatalf("mode changed to %q after rejected request, want demo", current.Mode)
			}
		})
	}
}
