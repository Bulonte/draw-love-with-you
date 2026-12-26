package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	maxUpstreamBodyBytes = 1 << 20
	defaultAPIKeyHeader  = "Authorization"
)

// UpstreamClient is the provider-independent boundary for Live AI calls.
// Each implementation makes at most one upstream attempt per Analyze call and
// returns a response mapped onto the frozen frontend contract.
type UpstreamClient interface {
	Analyze(ctx context.Context, request analyzeRequest) (analyzeResponse, error)
}

// UpstreamConfig holds provider settings supplied only from local environment
// variables. No credential value is ever logged or returned to clients.
type UpstreamConfig struct {
	Endpoint     string
	APIKey       string
	APIKeyHeader string
	Model        string
	Client       *http.Client
}

// Validate checks provider settings without exposing any credential value.
func (config UpstreamConfig) Validate() error {
	if config.Endpoint == "" && config.APIKey == "" && config.APIKeyHeader == "" && config.Model == "" {
		return nil
	}
	if config.Endpoint == "" {
		return fmt.Errorf("DRAW_LOVE_UPSTREAM_ENDPOINT is required when upstream settings are present")
	}
	parsed, err := url.Parse(config.Endpoint)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil {
		return fmt.Errorf("DRAW_LOVE_UPSTREAM_ENDPOINT must be an https URL without embedded credentials")
	}
	if config.APIKey == "" {
		return fmt.Errorf("DRAW_LOVE_UPSTREAM_API_KEY is required when an endpoint is configured")
	}
	if config.Model == "" {
		return fmt.Errorf("DRAW_LOVE_UPSTREAM_MODEL is required when an endpoint is configured")
	}
	if config.APIKeyHeader != "" && !isValidHeaderName(config.APIKeyHeader) {
		return fmt.Errorf("DRAW_LOVE_UPSTREAM_API_KEY_HEADER is not a valid HTTP header name")
	}
	return nil
}

func (config UpstreamConfig) ready() bool {
	return config.Endpoint != "" && config.APIKey != "" && config.Model != ""
}

func (config UpstreamConfig) keyHeaderName() string {
	if config.APIKeyHeader != "" {
		return config.APIKeyHeader
	}
	return defaultAPIKeyHeader
}

// jsonUpstreamClient sends a multimodal request to an OpenAI-compatible Chat Completions endpoint.
type jsonUpstreamClient struct {
	config  UpstreamConfig
	client  *http.Client
	timeout time.Duration
}

func newJSONUpstreamClient(config UpstreamConfig, timeout time.Duration) UpstreamClient {
	client := config.Client
	if client == nil {
		client = &http.Client{Timeout: timeout}
	} else {
		client = &http.Client{Transport: client.Transport, CheckRedirect: client.CheckRedirect, Jar: client.Jar, Timeout: timeout}
	}
	return &jsonUpstreamClient{config: config, client: client, timeout: timeout}
}

func (upstream *jsonUpstreamClient) DrawingPlan(ctx context.Context, request drawingPlanRequest) (drawingPlanResponse, error) {
	body, err := json.Marshal(drawingPlanCompletionRequest(request, upstream.config.Model))
	if err != nil {
		return drawingPlanResponse{}, fmt.Errorf("encode drawing plan request: %w", err)
	}
	callCtx := ctx
	cancel := func() {}
	if upstream.timeout > 0 {
		callCtx, cancel = context.WithTimeout(ctx, upstream.timeout)
	}
	defer cancel()
	httpRequest, err := http.NewRequestWithContext(callCtx, http.MethodPost, upstream.config.Endpoint, strings.NewReader(string(body)))
	if err != nil {
		return drawingPlanResponse{}, fmt.Errorf("create drawing plan request: %w", err)
	}
	httpRequest.Header.Set("Content-Type", "application/json")
	credential := upstream.config.APIKey
	if strings.EqualFold(upstream.config.keyHeaderName(), "Authorization") && !strings.Contains(credential, " ") {
		credential = "Bearer " + credential
	}
	httpRequest.Header.Set(upstream.config.keyHeaderName(), credential)
	httpResponse, err := upstream.client.Do(httpRequest)
	if err != nil {
		return drawingPlanResponse{}, fmt.Errorf("upstream plan call failed: %w", err)
	}
	defer httpResponse.Body.Close()
	if httpResponse.StatusCode != http.StatusOK {
		snippet, _ := io.ReadAll(io.LimitReader(httpResponse.Body, 4096))
		sanitized := strings.ReplaceAll(string(snippet), upstream.config.APIKey, "[REDACTED]")
		log.Printf("upstream drawing plan rejected: status=%d body=%s", httpResponse.StatusCode, sanitized)
		return drawingPlanResponse{}, fmt.Errorf("upstream plan status %d", httpResponse.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(httpResponse.Body, maxUpstreamBodyBytes+1))
	if err != nil || len(raw) > maxUpstreamBodyBytes {
		return drawingPlanResponse{}, fmt.Errorf("read upstream plan response failed")
	}
	var envelope struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &envelope) != nil || len(envelope.Choices) != 1 {
		return drawingPlanResponse{}, fmt.Errorf("decode upstream plan completion failed")
	}
	content := strings.TrimSpace(envelope.Choices[0].Message.Content)
	content = strings.TrimSpace(strings.TrimPrefix(content, "```json"))
	content = strings.TrimSpace(strings.TrimPrefix(content, "```"))
	content = strings.TrimSpace(strings.TrimSuffix(content, "```"))
	var response drawingPlanResponse
	decoder := json.NewDecoder(strings.NewReader(content))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&response) != nil || decoder.Decode(new(any)) != io.EOF {
		return drawingPlanResponse{}, fmt.Errorf("decode drawing plan failed")
	}
	return response, nil
}

func (upstream *jsonUpstreamClient) Reaction(ctx context.Context, request reactionRequest) (reactionResponse, error) {
	body, err := json.Marshal(reactionCompletionRequest(request, upstream.config.Model))
	if err != nil {
		return reactionResponse{}, fmt.Errorf("encode reaction request: %w", err)
	}
	callCtx := ctx
	cancel := func() {}
	if upstream.timeout > 0 {
		callCtx, cancel = context.WithTimeout(ctx, upstream.timeout)
	}
	defer cancel()
	httpRequest, err := http.NewRequestWithContext(callCtx, http.MethodPost, upstream.config.Endpoint, strings.NewReader(string(body)))
	if err != nil {
		return reactionResponse{}, fmt.Errorf("create reaction request: %w", err)
	}
	httpRequest.Header.Set("Content-Type", "application/json")
	credential := upstream.config.APIKey
	if strings.EqualFold(upstream.config.keyHeaderName(), "Authorization") && !strings.Contains(credential, " ") {
		credential = "Bearer " + credential
	}
	httpRequest.Header.Set(upstream.config.keyHeaderName(), credential)
	httpResponse, err := upstream.client.Do(httpRequest)
	if err != nil {
		return reactionResponse{}, retryableUpstreamError{err: fmt.Errorf("upstream reaction call failed: %w", err)}
	}
	defer httpResponse.Body.Close()
	if httpResponse.StatusCode != http.StatusOK {
		snippet, _ := io.ReadAll(io.LimitReader(httpResponse.Body, 4096))
		sanitized := strings.ReplaceAll(string(snippet), upstream.config.APIKey, "[REDACTED]")
		log.Printf("upstream reaction rejected: status=%d body=%s", httpResponse.StatusCode, sanitized)
		statusErr := fmt.Errorf("upstream reaction status %d", httpResponse.StatusCode)
		if httpResponse.StatusCode >= 500 {
			return reactionResponse{}, retryableUpstreamError{err: statusErr}
		}
		return reactionResponse{}, statusErr
	}
	raw, err := io.ReadAll(io.LimitReader(httpResponse.Body, maxUpstreamBodyBytes+1))
	if err != nil || len(raw) > maxUpstreamBodyBytes {
		return reactionResponse{}, retryableUpstreamError{err: fmt.Errorf("read upstream reaction response failed")}
	}
	var envelope struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &envelope) != nil || len(envelope.Choices) != 1 {
		return reactionResponse{}, fmt.Errorf("decode upstream reaction completion failed")
	}
	content := stripJSONFence(envelope.Choices[0].Message.Content)
	var response reactionResponse
	decoder := json.NewDecoder(strings.NewReader(content))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&response) != nil || decoder.Decode(new(any)) != io.EOF {
		return reactionResponse{}, fmt.Errorf("decode reaction failed")
	}
	return response, nil
}

func stripJSONFence(content string) string {
	content = strings.TrimSpace(content)
	content = strings.TrimSpace(strings.TrimPrefix(content, "```json"))
	content = strings.TrimSpace(strings.TrimPrefix(content, "```"))
	content = strings.TrimSpace(strings.TrimSuffix(content, "```"))
	return content
}

func reactionCompletionRequest(request reactionRequest, model string) map[string]any {
	allowed := map[string]any{
		"allowed_decisions":       request.AllowedDecisions,
		"allowed_motifs":          request.AllowedMotifs,
		"allowed_relations":       request.AllowedRelations,
		"allowed_recipes":         request.AllowedRecipes,
		"allowed_emotions":        request.AllowedEmotions,
		"allowed_motif_relations": request.AllowedMotifRelations,
		"preferred_motif":         request.PreferredMotif,
	}
	contract := reactionResponse{
		V: 1, RequestID: request.RequestID, SessionID: request.SessionID, PhaseID: request.PhaseID, DrawingID: request.DrawingID,
		Revision: request.Revision, Decision: request.AllowedDecisions[0], Motif: request.AllowedMotifs[0],
		Relation: request.AllowedRelations[0], Emotion: request.AllowedEmotions[0], PauseMS: 300,
		Recipe: recipeForDecision[request.AllowedDecisions[0]], EvidenceEventIDs: request.EvidenceEventIDs[:1], Mode: reactionModeLive, Fallback: false,
	}
	userText := fmt.Sprintf(
		"Request identity: %s\nMemory summary: %s\nDrawing summary: %s\nEvidence event IDs: %s\nAllowed choices: %s\nResponse contract example: %s",
		mustJSON(map[string]any{"request_id": request.RequestID, "session_id": request.SessionID, "phase_id": request.PhaseID, "drawing_id": request.DrawingID, "revision": request.Revision}),
		request.MemorySummary, request.DrawingSummary, mustJSON(request.EvidenceEventIDs), mustJSON(allowed), mustJSON(contract),
	)
	userContent := []any{map[string]string{"type": "text", "text": userText}}
	if imageData, err := encodeUpstreamBase64(request.CanvasImageBase64); err == nil && imageData != "" {
		userContent = append(userContent, map[string]any{"type": "image_url", "image_url": map[string]string{"url": "data:image/png;base64," + imageData}})
	}
	return map[string]any{
		"model":           model,
		"temperature":     0.7,
		"response_format": map[string]string{"type": "json_object"},
		"messages": []any{
			map[string]string{"role": "system", "content": reactionSystemPrompt()},
			map[string]any{"role": "user", "content": userContent},
		},
	}
}

func drawingPlanCompletionRequest(request drawingPlanRequest, model string) map[string]any {
	contract := drawingPlanResponse{RequestID: request.RequestID, SessionID: request.SessionID, PhaseID: request.PhaseID, CanvasRevision: request.CanvasRevision, MemoryID: request.MemoryID, V: 1, ExpressionIntent: "remember_detail", EvidenceEventIDs: request.EvidenceEventIDs, Strokes: []plannedStroke{{ID: "stroke-1", Points: []plannedPoint{{X: .3, Y: .3, T: 0}, {X: .4, Y: .35, T: 200}, {X: .45, Y: .4, T: 400}}, Width: .004, Style: "blue-gray"}}, Performance: struct {
		PauseMS int `json:"pause_ms"`
	}{PauseMS: 350}, Presentation: "place_between"}
	contract.Composition.X, contract.Composition.Y, contract.Composition.W, contract.Composition.H = .18, .18, .64, .64
	imageData, err := encodeUpstreamBase64(request.CanvasImageBase64)
	if err != nil {
		imageData = ""
	}
	userContent := []any{map[string]string{"type": "text", "text": fmt.Sprintf("Validated response contract: %s\\nTrue memory: %s\\nVisible original stroke summary: %s\\nUse the image as the actual paper context. Add a distinctly new character drawing that recalls the specific memorable change or interaction. Keep it visually separate from the source drawing, but recognizable as a response to it.", mustJSON(contract), request.MemorySummary, request.StrokeSummary)}}
	if imageData != "" {
		userContent = append(userContent, map[string]any{"type": "image_url", "image_url": map[string]string{"url": "data:image/png;base64," + imageData}})
	}
	return map[string]any{"model": model, "temperature": .85, "response_format": map[string]string{"type": "json_object"}, "messages": []any{
		map[string]string{"role": "system", "content": "Draw one new, specific, childlike doodle that responds to the supplied true memory and the visible paper. Build a recognizable silhouette with varied straight and curved segments, then add at least two details that specifically match the memory. Do not default to circles, loops, faces, smileys, generic blobs, or decorative arcs. The points must form a legible object or creature; choose its shape from the memory and image, not from a canned symbol. Use 3-7 deliberate strokes: silhouette, structural feature, and meaningful details. Coordinates are normalized; do not trace or cover the player's drawing. Return exactly the response JSON schema with identity and evidence copied exactly. Use 3-7 strokes, 6-35 distinct points each, include visible direction changes and corners where suitable, times nondecreasing 0..8000. Each stroke ID unique, style blue-gray or graphite-soft, width .003..012. Composition must contain every point. Make the drawing recognizable as a concrete response rather than abstract marks."},
		map[string]any{"role": "user", "content": userContent},
	}}
}

func (upstream *jsonUpstreamClient) Analyze(ctx context.Context, request analyzeRequest) (analyzeResponse, error) {
	body, err := json.Marshal(chatCompletionRequest(request, upstream.config.Model))
	if err != nil {
		return analyzeResponse{}, fmt.Errorf("encode upstream request: %w", err)
	}
	callCtx := ctx
	cancel := func() {}
	if upstream.timeout > 0 {
		callCtx, cancel = context.WithTimeout(ctx, upstream.timeout)
	}
	defer cancel()

	httpRequest, err := http.NewRequestWithContext(callCtx, http.MethodPost, upstream.config.Endpoint, strings.NewReader(string(body)))
	if err != nil {
		return analyzeResponse{}, fmt.Errorf("create upstream request: %w", err)
	}
	httpRequest.Header.Set("Content-Type", "application/json")
	credential := upstream.config.APIKey
	if strings.EqualFold(upstream.config.keyHeaderName(), "Authorization") && !strings.Contains(credential, " ") {
		credential = "Bearer " + credential
	}
	httpRequest.Header.Set(upstream.config.keyHeaderName(), credential)

	httpResponse, err := upstream.client.Do(httpRequest)
	if err != nil {
		return analyzeResponse{}, fmt.Errorf("upstream call: %w", err)
	}
	defer httpResponse.Body.Close()
	if httpResponse.StatusCode != http.StatusOK {
		snippet, _ := io.ReadAll(io.LimitReader(httpResponse.Body, 4096))
		sanitized := strings.ReplaceAll(string(snippet), upstream.config.APIKey, "[REDACTED]")
		log.Printf("upstream rejected request: status=%d body=%s", httpResponse.StatusCode, sanitized)
		return analyzeResponse{}, fmt.Errorf("upstream status %d", httpResponse.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(httpResponse.Body, maxUpstreamBodyBytes+1))
	if err != nil {
		return analyzeResponse{}, fmt.Errorf("read upstream response: %w", err)
	}
	if len(raw) > maxUpstreamBodyBytes {
		return analyzeResponse{}, fmt.Errorf("upstream response too large")
	}
	var envelope struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil || len(envelope.Choices) != 1 {
		return analyzeResponse{}, fmt.Errorf("decode upstream completion failed")
	}
	content := strings.TrimSpace(envelope.Choices[0].Message.Content)
	content = strings.TrimSpace(strings.TrimPrefix(content, "```json"))
	content = strings.TrimSpace(strings.TrimPrefix(content, "```"))
	content = strings.TrimSpace(strings.TrimSuffix(content, "```"))
	var response analyzeResponse
	decoder := json.NewDecoder(strings.NewReader(strings.TrimSpace(content)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&response); err != nil {
		return analyzeResponse{}, fmt.Errorf("decode upstream analysis failed: %w", err)
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return analyzeResponse{}, fmt.Errorf("upstream analysis must contain one JSON object: %v", err)
	}
	return response, nil
}

// chatCompletionRequest forwards the original drawing and limits the model to a structured, identity-bound action suggestion.
func chatCompletionRequest(request analyzeRequest, model string) map[string]any {
	encoded, err := encodeUpstreamBase64(request.ImageBase64)
	if err != nil {
		encoded = ""
	}
	dataURL := "data:image/png;base64," + encoded
	contract := map[string]any{
		"request_id": request.RequestID, "phase_id": request.PhaseID, "drawing_id": request.DrawingID,
		"revision": request.Revision, "mode": "live", "drawing_candidates": []drawingCandidate{},
		"possible_intents": []string{}, "suggested_action": "LOOK_AT_DRAWING", "target_drawing_id": request.DrawingID,
		"target_point": targetPoint{X: 0.5, Y: 0.5}, "duration_ms": 1200, "emotion": "curious",
		"memory_link_id": nil, "uncertainty": "medium", "fallback": false,
	}
	return map[string]any{
		"model": model, "temperature": 0.2, "response_format": map[string]string{"type": "json_object"},
		"messages": []any{
			map[string]string{"role": "system", "content": "You observe a child's drawing and suggest one gentle character action. Never decide whether a game phase is complete or request a phase transition. When phase_id is IDENTITY and the player has submitted a drawing, strongly prefer TRY_USE_DRAWING so the character makes a small response mark beside the submitted drawing. Use LOOK_AT_DRAWING or TILT_HEAD only when the drawing cannot be safely approached or the drawing response action is absent from allowed_actions. For other phases, choose the action that best fits the phase and drawing. Return one JSON object with exactly the same keys and value types as the supplied response contract; do not add keys or omit keys. Copy request_id, phase_id, drawing_id, revision, mode, target_drawing_id, and fallback exactly from the contract. Keep drawing_candidates as an array of objects, each with exactly label (string) and confidence (number from 0 to 1); keep possible_intents as an array of strings, and memory_link_id as null or a string. Choose suggested_action only from allowed_actions. target_point coordinates are normalized 0..1. Keep duration_ms in 200..5000; emotion one of curious,happy,hesitant,sad,neutral; uncertainty one of low,medium,high. Drawing candidate labels must be brief, tentative and non-identifying."},
			map[string]any{"role": "user", "content": []any{
				map[string]string{"type": "text", "text": fmt.Sprintf("Request contract: %s\nContext: %s\nAllowed actions: %s", mustJSON(contract), mustJSON(request.Context), mustJSON(request.AllowedActions))},
				map[string]any{"type": "image_url", "image_url": map[string]string{"url": dataURL}},
			}},
		},
	}
}

func mustJSON(value any) string {
	encoded, _ := json.Marshal(value)
	return string(encoded)
}

func classifyHTTPError(body []byte) string {
	var envelope struct {
		Error struct {
			Type    string `json:"type"`
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	_ = json.Unmarshal(body, &envelope)
	text := strings.ToLower(envelope.Error.Type + " " + envelope.Error.Code + " " + envelope.Error.Message)
	switch {
	case strings.Contains(text, "auth"), strings.Contains(text, "api key"), strings.Contains(text, "token"):
		return "authentication"
	case strings.Contains(text, "model"):
		return "model"
	case strings.Contains(text, "image"), strings.Contains(text, "vision"), strings.Contains(text, "multimodal"):
		return "image_or_vision_format"
	case strings.Contains(text, "json"), strings.Contains(text, "response_format"):
		return "json_mode_compatibility"
	case strings.Contains(text, "balance"), strings.Contains(text, "quota"), strings.Contains(text, "billing"):
		return "quota_or_billing"
	default:
		return "other_upstream_validation"
	}
}

func isValidHeaderName(name string) bool {
	if name == "" {
		return false
	}
	for _, character := range name {
		if character < 33 || character > 126 || strings.ContainsRune("()<>@,;:\\\"/[]?={} \t", character) {
			return false
		}
	}
	return true
}

// classifyUpstreamError returns only fixed, provider-neutral reason strings.
// Upstream text, stack traces and credentials never reach the frontend or logs.
func classifyUpstreamError(err error) string {
	switch {
	case err == nil:
		return ""
	case errors.Is(err, context.DeadlineExceeded):
		return "UPSTREAM_TIMEOUT: the upstream request timed out"
	default:
		return "UPSTREAM_ERROR: the upstream request failed"
	}
}

// encodeUpstreamBase64 validates raw base64 before a vendor adapter uses it.
func encodeUpstreamBase64(encoded string) (string, error) {
	if strings.Contains(encoded, "data:") {
		return "", fmt.Errorf("image must be raw base64")
	}
	if _, err := base64.StdEncoding.DecodeString(encoded); err != nil {
		return "", fmt.Errorf("invalid image base64: %w", err)
	}
	return encoded, nil
}
