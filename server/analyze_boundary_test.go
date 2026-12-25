package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func analyzePayloadWithImage(t *testing.T, width int, height int) map[string]any {
	t.Helper()
	var imageBuffer bytes.Buffer
	if err := png.Encode(&imageBuffer, image.NewRGBA(image.Rect(0, 0, width, height))); err != nil {
		t.Fatal(err)
	}
	return map[string]any{
		"request_id": "req-201", "session_id": "run-1", "phase_id": "CO_CREATION",
		"drawing_id": "drawing-1", "revision": 1, "owner": "player",
		"image_base64":    base64.StdEncoding.EncodeToString(imageBuffer.Bytes()),
		"context":         map[string]any{"character_state": "curious"},
		"allowed_actions": []string{"LOOK_AT_DRAWING", "TILT_HEAD"},
	}
}

func postAnalyzeJSON(t *testing.T, server *Server, payload any) *httptest.ResponseRecorder {
	t.Helper()
	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return postAnalyze(server, string(encoded))
}

func TestAnalyzeRejectsOversizedBody(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	body := strings.Repeat("x", maxAnalyzeBodyBytes+1)
	response := postAnalyze(server, body)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", response.Code)
	}
	var payload errorResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Code != "BAD_REQUEST" {
		t.Fatalf("code = %q, want BAD_REQUEST", payload.Code)
	}
}

func TestAnalyzeRejectsUnknownField(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	payload := analyzePayloadWithImage(t, 4, 4)
	payload["unexpected"] = true
	response := postAnalyzeJSON(t, server, payload)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400; body=%s", response.Code, response.Body.String())
	}
}

func TestAnalyzeRejectsInvalidPNGVariants(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	tests := []struct {
		name string
		edit func(map[string]any)
	}{
		{name: "data URL prefix", edit: func(payload map[string]any) {
			payload["image_base64"] = "data:image/png;base64," + payload["image_base64"].(string)
		}},
		{name: "invalid base64", edit: func(payload map[string]any) {
			payload["image_base64"] = "not-base64"
		}},
		{name: "oversized dimensions", edit: func(payload map[string]any) {
			payload["image_base64"] = base64.StdEncoding.EncodeToString(oversizedPNG(t))
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			payload := analyzePayloadWithImage(t, 4, 4)
			test.edit(payload)
			response := postAnalyzeJSON(t, server, payload)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400; body=%s", response.Code, response.Body.String())
			}
			var errorPayload errorResponse
			if err := json.Unmarshal(response.Body.Bytes(), &errorPayload); err != nil {
				t.Fatal(err)
			}
			if errorPayload.Code != "IMAGE_INVALID" || errorPayload.RequestID != "req-201" {
				t.Fatalf("error payload = %+v, want IMAGE_INVALID with request_id", errorPayload)
			}
		})
	}
}

func oversizedPNG(t *testing.T) []byte {
	t.Helper()
	var buffer bytes.Buffer
	if err := png.Encode(&buffer, image.NewRGBA(image.Rect(0, 0, 1, 1))); err != nil {
		t.Fatal(err)
	}
	data := buffer.Bytes()
	width := make([]byte, 4)
	width[0], width[1], width[2], width[3] = 0, 0, 0x08, 0x01
	copy(data[16:20], width)
	return data
}

func TestAnalyzeFallbackEchoesIdentityForEmptyAndRestrictedActions(t *testing.T) {
	server := New(Config{Mode: ModeLive})
	tests := []struct {
		name           string
		allowedActions []string
		wantAction     string
	}{
		{name: "empty action list", allowedActions: []string{}, wantAction: "LOOK_AT_DRAWING"},
		{name: "restricted action list", allowedActions: []string{"TILT_HEAD"}, wantAction: "TILT_HEAD"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			payload := analyzePayloadWithImage(t, 4, 4)
			payload["request_id"] = "req-301"
			payload["phase_id"] = "GIFT_MISUNDERSTANDING"
			payload["drawing_id"] = "drawing-9"
			payload["revision"] = 7
			payload["allowed_actions"] = test.allowedActions
			response := postAnalyzeJSON(t, server, payload)
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200; body=%s", response.Code, response.Body.String())
			}
			var result analyzeResponse
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if !result.Fallback || result.Mode != ModeLive || result.SuggestedAction != test.wantAction {
				t.Fatalf("fallback payload = %+v, want action %q", result, test.wantAction)
			}
			if result.RequestID != "req-301" || result.PhaseID != "GIFT_MISUNDERSTANDING" || result.DrawingID != "drawing-9" || result.Revision != 7 {
				t.Fatalf("fallback identity = %+v, want request identity echoed", result)
			}
		})
	}
}

func TestAnalyzeRejectsInvalidRequestFields(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	tests := []struct {
		name  string
		edit  func(map[string]any)
		code  string
		reqID string
	}{
		{name: "missing request_id", edit: func(payload map[string]any) { delete(payload, "request_id") }, code: "BAD_REQUEST", reqID: ""},
		{name: "invalid request_id", edit: func(payload map[string]any) { payload["request_id"] = "bad" }, code: "BAD_REQUEST", reqID: "bad"},
		{name: "invalid session_id", edit: func(payload map[string]any) { payload["session_id"] = "session" }, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "invalid drawing_id", edit: func(payload map[string]any) { payload["drawing_id"] = "drawing" }, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "unknown phase", edit: func(payload map[string]any) { payload["phase_id"] = "UNKNOWN" }, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "non-positive revision", edit: func(payload map[string]any) { payload["revision"] = 0 }, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "invalid owner", edit: func(payload map[string]any) { payload["owner"] = "system" }, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "empty character state", edit: func(payload map[string]any) { payload["context"] = map[string]any{"character_state": "  "} }, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "too many recent events", edit: func(payload map[string]any) {
			events := make([]string, 21)
			for index := range events {
				events[index] = "PLAYER_STARTED_DRAWING"
			}
			payload["context"] = map[string]any{"character_state": "curious", "recent_events": events}
		}, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "too many memories", edit: func(payload map[string]any) {
			memories := make([]map[string]any, 4)
			for index := range memories {
				memories[index] = map[string]any{"memory_id": "m-1", "summary": "ok"}
			}
			payload["context"] = map[string]any{"character_state": "curious", "memories": memories}
		}, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "memory summary too long", edit: func(payload map[string]any) {
			payload["context"] = map[string]any{"character_state": "curious", "memories": []map[string]any{
				{"memory_id": "m-1", "summary": strings.Repeat("x", 501)},
			}}
		}, code: "BAD_REQUEST", reqID: "req-201"},
		{name: "unsupported action", edit: func(payload map[string]any) { payload["allowed_actions"] = []string{"EXECUTE_SCRIPT"} }, code: "BAD_REQUEST", reqID: "req-201"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			payload := analyzePayloadWithImage(t, 4, 4)
			test.edit(payload)
			response := postAnalyzeJSON(t, server, payload)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400; body=%s", response.Code, response.Body.String())
			}
			var errorPayload errorResponse
			if err := json.Unmarshal(response.Body.Bytes(), &errorPayload); err != nil {
				t.Fatal(err)
			}
			if errorPayload.Code != test.code || errorPayload.RequestID != test.reqID {
				t.Fatalf("error payload = %+v, want code=%q request_id=%q", errorPayload, test.code, test.reqID)
			}
			if errorPayload.Message == "" {
				t.Fatal("error message must not be empty")
			}
		})
	}
}

func TestAnalyzeRejectsMultipleJSONValuesAndWrongContentType(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	payload := analyzePayloadWithImage(t, 4, 4)
	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		name        string
		contentType string
		body        string
	}{
		{name: "trailing json", contentType: "application/json", body: string(encoded) + `{"extra":true}`},
		{name: "wrong content type", contentType: "text/plain", body: string(encoded)},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(test.body))
			request.Header.Set("Content-Type", test.contentType)
			response := httptest.NewRecorder()
			server.Handler().ServeHTTP(response, request)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400; body=%s", response.Code, response.Body.String())
			}
			var errorPayload errorResponse
			if err := json.Unmarshal(response.Body.Bytes(), &errorPayload); err != nil {
				t.Fatal(err)
			}
			if errorPayload.Code != "BAD_REQUEST" {
				t.Fatalf("code = %q, want BAD_REQUEST", errorPayload.Code)
			}
		})
	}
}

func TestAnalyzeRejectsEmptyActionFallbackNeverReturnsUnrequestedAction(t *testing.T) {
	server := New(Config{Mode: ModeLive})
	payload := analyzePayloadWithImage(t, 4, 4)
	payload["allowed_actions"] = []string{}
	response := postAnalyzeJSON(t, server, payload)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", response.Code)
	}
	var result analyzeResponse
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.SuggestedAction != "LOOK_AT_DRAWING" || !result.Fallback {
		t.Fatalf("payload = %+v, want safe fallback", result)
	}
}
