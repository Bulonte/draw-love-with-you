package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeReactionUpstream struct {
	mu        sync.Mutex
	calls     int
	responses func(call int, request reactionRequest) (reactionResponse, error)
}

func (fake *fakeReactionUpstream) Analyze(context.Context, analyzeRequest) (analyzeResponse, error) {
	return analyzeResponse{}, errors.New("analyze not used in reaction tests")
}

func (fake *fakeReactionUpstream) Reaction(_ context.Context, request reactionRequest) (reactionResponse, error) {
	fake.mu.Lock()
	fake.calls++
	call := fake.calls
	fake.mu.Unlock()
	if fake.responses == nil {
		return reactionResponse{}, errors.New("no fake reaction configured")
	}
	return fake.responses(call, request)
}

func (fake *fakeReactionUpstream) callCount() int {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	return fake.calls
}

func sampleReactionRequest() reactionRequest {
	return reactionRequest{
		RequestID:        "reaction-1",
		SessionID:        "run-1",
		PhaseID:          "CO_CREATION",
		DrawingID:        "drawing-1",
		Revision:         1,
		CanvasRevision:   2,
		MemoryID:         "m-1",
		EvidenceEventIDs: []string{"e-1", "e-2"},
		MemorySummary:    "player drew a house",
		DrawingSummary:   "a small house with a roof",
		AllowedDecisions: []string{"add_detail", "hesitate"},
		AllowedMotifs:    []string{"smoke", "sun", "flower"},
		AllowedRelations: []string{"above", "right", "below"},
		AllowedRecipes:   []string{"reaction.add_detail", "reaction.hesitate"},
		AllowedEmotions:  []string{"curious"},
		AllowedMotifRelations: map[string][]string{
			"smoke":  {"above"},
			"sun":    {"above"},
			"flower": {"right", "below"},
		},
		PreferredMotif: "smoke",
	}
}

func sampleReactionResponse(request reactionRequest) reactionResponse {
	return reactionResponse{
		V: 1, RequestID: request.RequestID, SessionID: request.SessionID, PhaseID: request.PhaseID,
		DrawingID: request.DrawingID, Revision: request.Revision, Decision: "add_detail", Motif: "smoke",
		Relation: "above", Emotion: "curious", PauseMS: 300, Recipe: "reaction.add_detail",
		EvidenceEventIDs: []string{"e-1"}, Mode: reactionModeLive, Fallback: false,
	}
}

func postReaction(t *testing.T, server *Server, body string) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(http.MethodPost, "/api/character-reaction", strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request)
	return response
}

func TestReactionDemoModeReturns503(t *testing.T) {
	server := New(Config{Mode: ModeDemo})
	body, _ := json.Marshal(sampleReactionRequest())
	response := postReaction(t, server, string(body))
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503; body=%s", response.Code, response.Body.String())
	}
	var payload errorResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil || payload.Code != "AI_UNAVAILABLE" {
		t.Fatalf("error payload = %+v err=%v", payload, err)
	}
}

func TestReactionValidationErrorsReturn400(t *testing.T) {
	server := New(Config{Mode: ModeLive})
	valid := sampleReactionRequest()

	cases := map[string]func(*reactionRequest){
		"bad request id":   func(r *reactionRequest) { r.RequestID = "drawing-plan-1" },
		"bad session":      func(r *reactionRequest) { r.SessionID = "bad" },
		"empty evidence":   func(r *reactionRequest) { r.EvidenceEventIDs = nil },
		"forged evidence":  func(r *reactionRequest) { r.EvidenceEventIDs = []string{"x-1"} },
		"long memory":      func(r *reactionRequest) { r.MemorySummary = strings.Repeat("a", 801) },
		"empty allowed":    func(r *reactionRequest) { r.AllowedMotifs = nil },
		"unknown decision": func(r *reactionRequest) { r.AllowedDecisions = []string{"dance"} },
		"zero revision":    func(r *reactionRequest) { r.Revision = 0 },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			request := valid
			mutate(&request)
			body, _ := json.Marshal(request)
			response := postReaction(t, server, string(body))
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400; body=%s", response.Code, response.Body.String())
			}
		})
	}

	unknownField := `{"request_id":"reaction-1","session_id":"run-1","phase_id":"CO_CREATION","drawing_id":"drawing-1","revision":1,"canvas_revision":2,"memory_id":"m-1","evidence_event_ids":["e-1"],"memory_summary":"x","drawing_summary":"y","allowed_decisions":["add_detail"],"allowed_motifs":["smoke"],"allowed_relations":["above"],"allowed_recipes":["reaction.add_detail"],"allowed_emotions":["curious"],"allowed_motif_relations":{"smoke":["above"]},"unexpected":true}`
	if response := postReaction(t, server, unknownField); response.Code != http.StatusBadRequest {
		t.Fatalf("unknown field status = %d, want 400", response.Code)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/character-reaction", strings.NewReader(unknownField))
	request.Header.Set("Content-Type", "text/plain")
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("wrong content type status = %d, want 400", response.Code)
	}
}

func TestReactionHappyPath(t *testing.T) {
	upstream := &fakeReactionUpstream{responses: func(_ int, request reactionRequest) (reactionResponse, error) {
		return sampleReactionResponse(request), nil
	}}
	server := New(Config{Mode: ModeLive})
	server.SetUpstream(upstream)
	body, _ := json.Marshal(sampleReactionRequest())
	response := postReaction(t, server, string(body))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body=%s", response.Code, response.Body.String())
	}
	var payload reactionResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Motif != "smoke" || payload.Relation != "above" || payload.Fallback {
		t.Fatalf("payload = %+v", payload)
	}
}

func TestReactionWhitelistViolationFallsBack(t *testing.T) {
	upstream := &fakeReactionUpstream{responses: func(_ int, request reactionRequest) (reactionResponse, error) {
		response := sampleReactionResponse(request)
		response.Relation = "inside" // not allowed for smoke
		return response, nil
	}}
	server := New(Config{Mode: ModeLive})
	server.SetUpstream(upstream)
	body, _ := json.Marshal(sampleReactionRequest())
	response := postReaction(t, server, string(body))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}
	var payload reactionResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Fallback || payload.Mode != reactionModeDemo || payload.Relation != "above" {
		t.Fatalf("fallback payload = %+v", payload)
	}
}

func TestReactionForgedEvidenceFallsBack(t *testing.T) {
	upstream := &fakeReactionUpstream{responses: func(_ int, request reactionRequest) (reactionResponse, error) {
		response := sampleReactionResponse(request)
		response.EvidenceEventIDs = []string{"e-999"}
		return response, nil
	}}
	server := New(Config{Mode: ModeLive})
	server.SetUpstream(upstream)
	body, _ := json.Marshal(sampleReactionRequest())
	response := postReaction(t, server, string(body))
	var payload reactionResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Fallback || payload.EvidenceEventIDs[0] != "e-1" {
		t.Fatalf("fallback payload = %+v", payload)
	}
}

func TestReactionUpstream5xxRetriesOnceThenFallsBack(t *testing.T) {
	upstream := &fakeReactionUpstream{responses: func(call int, request reactionRequest) (reactionResponse, error) {
		return reactionResponse{}, retryableUpstreamError{err: errors.New("boom")}
	}}
	server := New(Config{Mode: ModeLive})
	server.SetUpstream(upstream)
	body, _ := json.Marshal(sampleReactionRequest())
	response := postReaction(t, server, string(body))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}
	if upstream.callCount() != 2 {
		t.Fatalf("calls = %d, want 2 (1 retry)", upstream.callCount())
	}
	var payload reactionResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Fallback {
		t.Fatalf("expected fallback, got %+v", payload)
	}
}

func TestReactionNonRetryableErrorDoesNotRetry(t *testing.T) {
	upstream := &fakeReactionUpstream{responses: func(call int, request reactionRequest) (reactionResponse, error) {
		return reactionResponse{}, errors.New("400 bad")
	}}
	server := New(Config{Mode: ModeLive})
	server.SetUpstream(upstream)
	body, _ := json.Marshal(sampleReactionRequest())
	response := postReaction(t, server, string(body))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}
	if upstream.callCount() != 1 {
		t.Fatalf("calls = %d, want 1", upstream.callCount())
	}
}

func TestReactionUpstreamTimeoutFallsBack(t *testing.T) {
	upstream := &fakeReactionUpstream{responses: func(call int, request reactionRequest) (reactionResponse, error) {
		time.Sleep(50 * time.Millisecond)
		return sampleReactionResponse(request), nil
	}}
	server := New(Config{Mode: ModeLive, ReactionTimeout: 10 * time.Millisecond})
	server.SetUpstream(upstream)
	body, _ := json.Marshal(sampleReactionRequest())
	response := postReaction(t, server, string(body))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}
	var payload reactionResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Fallback {
		t.Fatalf("expected fallback on timeout, got %+v", payload)
	}
}
