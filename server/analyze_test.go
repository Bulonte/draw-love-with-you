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

func testAnalyzeRequest(t *testing.T, phase string, revision int) string {
	t.Helper()
	var imageBuffer bytes.Buffer
	if err := png.Encode(&imageBuffer, image.NewRGBA(image.Rect(0, 0, 8, 8))); err != nil {
		t.Fatal(err)
	}
	payload := analyzeRequest{
		RequestID: "req-102", SessionID: "run-001", PhaseID: phase,
		DrawingID: "drawing-17", Revision: revision, Owner: "player",
		ImageBase64:    base64.StdEncoding.EncodeToString(imageBuffer.Bytes()),
		Context:        analyzeContext{CharacterState: "curious"},
		AllowedActions: []string{"TRY_USE_DRAWING", "LOOK_AT_DRAWING", "TILT_HEAD"},
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func postAnalyze(server *Server, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request)
	return response
}

func TestAnalyzeDemoIsDeterministicAndEchoesIdentity(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	body := testAnalyzeRequest(t, "GIFT_MISUNDERSTANDING", 3)
	first := postAnalyze(server, body)
	second := postAnalyze(server, body)
	if first.Code != http.StatusOK || second.Code != http.StatusOK {
		t.Fatalf("statuses = %d, %d; bodies = %s / %s; want 200", first.Code, second.Code, first.Body.String(), second.Body.String())
	}
	if first.Body.String() != second.Body.String() {
		t.Fatalf("demo response is not deterministic:\n%s\n%s", first.Body.String(), second.Body.String())
	}
	var response analyzeResponse
	if err := json.Unmarshal(first.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if response.RequestID != "req-102" || response.PhaseID != "GIFT_MISUNDERSTANDING" || response.DrawingID != "drawing-17" || response.Revision != 3 {
		t.Fatalf("identity fields not echoed: %+v", response)
	}
	if response.Mode != ModeDemo || response.Fallback || response.SuggestedAction != "TRY_USE_DRAWING" {
		t.Fatalf("unexpected demo response: %+v", response)
	}
}

func TestAnalyzeDemoRespectsRequestedActionWhitelist(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	body := testAnalyzeRequest(t, "CO_CREATION", 1)
	body = strings.Replace(body, `"TRY_USE_DRAWING","LOOK_AT_DRAWING","TILT_HEAD"`, `"TILT_HEAD"`, 1)
	response := postAnalyze(server, body)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", response.Code, response.Body.String())
	}
	var payload analyzeResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.SuggestedAction != "TILT_HEAD" {
		t.Fatalf("suggested_action = %q, want TILT_HEAD", payload.SuggestedAction)
	}
}

func TestAnalyzeResponseValidatorRejectsOutOfContractResponse(t *testing.T) {
	requestBody := testAnalyzeRequest(t, "CO_CREATION", 1)
	var request analyzeRequest
	if err := json.Unmarshal([]byte(requestBody), &request); err != nil {
		t.Fatal(err)
	}
	response := demoAnalyzeResponse(request)
	response.SuggestedAction = "PUSH_DRAWING_TO_PLAYER"
	if err := validateAnalyzeResponse(request, response); err == nil {
		t.Fatal("validator accepted action that was not requested")
	}
}

func TestAnalyzeLiveWithoutUpstreamReturnsFallback(t *testing.T) {
	server := New(Config{Mode: ModeLive})
	response := postAnalyze(server, testAnalyzeRequest(t, "CO_CREATION", 1))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", response.Code)
	}
	var payload analyzeResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Fallback || payload.Mode != ModeLive || payload.SuggestedAction != "LOOK_AT_DRAWING" {
		t.Fatalf("unexpected fallback payload: %+v", payload)
	}
}

func TestAnalyzeValidatorRejectsDrawingResponseActionOutsidePlayerDrawingPhases(t *testing.T) {
	var request analyzeRequest
	if err := json.Unmarshal([]byte(testAnalyzeRequest(t, "CHARACTER_HABIT", 1)), &request); err != nil {
		t.Fatal(err)
	}
	response := demoAnalyzeResponse(request)
	response.SuggestedAction = "TRY_USE_DRAWING"
	if err := validateAnalyzeResponse(request, response); err == nil {
		t.Fatal("validator accepted a drawing response action outside a player drawing phase")
	}
}

func TestAnalyzeRejectsInvalidRequestAndImage(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	tests := []struct {
		name string
		body string
		code string
	}{
		{name: "malformed JSON", body: "{", code: "BAD_REQUEST"},
		{name: "invalid phase", body: strings.Replace(testAnalyzeRequest(t, "CO_CREATION", 1), "CO_CREATION", "UNKNOWN_PHASE", 1), code: "BAD_REQUEST"},
		{name: "invalid image", body: strings.Replace(testAnalyzeRequest(t, "CO_CREATION", 1), "iVBOR", "notpng", 1), code: "IMAGE_INVALID"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := postAnalyze(server, test.body)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400; body=%s", response.Code, response.Body.String())
			}
			var payload errorResponse
			if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
				t.Fatal(err)
			}
			if payload.Code != test.code {
				t.Fatalf("code = %q, want %q", payload.Code, test.code)
			}
		})
	}
}
