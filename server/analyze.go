package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"
)

const maxAnalyzeBodyBytes = 4 << 20
const maxDecodedImageBytes = 2 << 20
const maxAnalyzeImageDimension = 1024

var requestIDPattern = regexp.MustCompile(`^req-[0-9]+$`)
var sessionIDPattern = regexp.MustCompile(`^run-[0-9]+$`)
var drawingIDPattern = regexp.MustCompile(`^drawing-[0-9]+$`)

var analyzePhases = map[string]struct{}{
	"GIFT_MISUNDERSTANDING": {}, "CHARACTER_HABIT": {}, "CO_CREATION": {}, "CHARACTER_RECALL": {},
	"BOOT": {}, "MEET": {}, "IDENTITY": {}, "FREE_PAUSE": {}, "PLAYER_MOMENT": {}, "ENDING": {}, "DONE": {},
}

var allowedActions = map[string]struct{}{
	"IDLE": {}, "LOOK_AT_POINTER": {}, "LOOK_AT_DRAWING": {}, "APPROACH_DRAWING": {},
	"LEAN_IN": {}, "TILT_HEAD": {}, "TRY_USE_DRAWING": {}, "IMITATE_STROKE": {},
	"DRAW_ON_OWN_LAYER": {}, "PICK_UP_DRAWING": {}, "PUT_DOWN_DRAWING": {},
	"PUSH_DRAWING_TO_PLAYER": {}, "HIDE_OWN_DRAWING": {}, "INVITE_PLAYER": {},
	"HESITATE": {}, "HAPPY_SMALL": {}, "SAD_SMALL": {}, "REFUSE_GENTLY": {},
	"WAIT_FOR_PLAYER": {}, "SIT_WITH_PLAYER": {},
}

type analyzeRequest struct {
	RequestID      string         `json:"request_id"`
	SessionID      string         `json:"session_id"`
	PhaseID        string         `json:"phase_id"`
	DrawingID      string         `json:"drawing_id"`
	Revision       int            `json:"revision"`
	Owner          string         `json:"owner"`
	ImageBase64    string         `json:"image_base64"`
	Context        analyzeContext `json:"context"`
	AllowedActions []string       `json:"allowed_actions"`
}

type analyzeContext struct {
	CharacterState string          `json:"character_state"`
	RecentEvents   []string        `json:"recent_events"`
	Memories       []analyzeMemory `json:"memories"`
}

type analyzeMemory struct {
	MemoryID string `json:"memory_id"`
	Summary  string `json:"summary"`
}

type analyzeResponse struct {
	RequestID         string             `json:"request_id"`
	PhaseID           string             `json:"phase_id"`
	DrawingID         string             `json:"drawing_id"`
	Revision          int                `json:"revision"`
	Mode              Mode               `json:"mode"`
	DrawingCandidates []drawingCandidate `json:"drawing_candidates"`
	PossibleIntents   []string           `json:"possible_intents"`
	SuggestedAction   string             `json:"suggested_action"`
	TargetDrawingID   string             `json:"target_drawing_id"`
	TargetPoint       targetPoint        `json:"target_point"`
	DurationMS        int                `json:"duration_ms"`
	Emotion           string             `json:"emotion"`
	MemoryLinkID      *string            `json:"memory_link_id"`
	Uncertainty       string             `json:"uncertainty"`
	Fallback          bool               `json:"fallback"`
}

type drawingCandidate struct {
	Label      string  `json:"label"`
	Confidence float64 `json:"confidence"`
}

type targetPoint struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

func (server *Server) handleAnalyze(writer http.ResponseWriter, request *http.Request) {
	request.Body = http.MaxBytesReader(writer, request.Body, maxAnalyzeBodyBytes)
	if !strings.HasPrefix(request.Header.Get("Content-Type"), "application/json") {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Content-Type must be application/json", "")
		return
	}

	decoder := json.NewDecoder(request.Body)
	decoder.DisallowUnknownFields()
	var payload analyzeRequest
	if err := decoder.Decode(&payload); err != nil {
		code := "BAD_REQUEST"
		if strings.Contains(err.Error(), "request body too large") {
			code = "BAD_REQUEST"
		}
		writeError(writer, http.StatusBadRequest, code, "Request body must be valid JSON within the size limit", "")
		return
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Request body must contain exactly one JSON object", payload.RequestID)
		return
	}
	if err := validateAnalyzeRequest(payload); err != nil {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", err.Error(), payload.RequestID)
		return
	}
	if _, err := decodePNG(payload.ImageBase64); err != nil {
		writeError(writer, http.StatusBadRequest, "IMAGE_INVALID", "image_base64 must contain a valid PNG within the size limits", payload.RequestID)
		return
	}

	server.modeMu.RLock()
	mode := server.mode
	upstream := server.upstream
	server.modeMu.RUnlock()
	if mode != ModeDemo {
		if upstream == nil {
			writeJSON(writer, http.StatusOK, fallbackAnalyzeResponse(payload, ModeLive, ""))
			return
		}
		callCtx, cancel := context.WithTimeout(request.Context(), server.upstreamTimeout())
		defer cancel()
		upstreamResponse, err := upstream.Analyze(callCtx, payload)
		if err == nil {
			if validationErr := validateAnalyzeResponse(payload, upstreamResponse); validationErr != nil {
				writeJSON(writer, http.StatusOK, fallbackAnalyzeResponse(payload, ModeLive, classifyUpstreamError(validationErr)))
				return
			}
		} else {
			// Only fixed, provider-neutral messages are returned to the frontend.
			writeJSON(writer, http.StatusOK, fallbackAnalyzeResponse(payload, ModeLive, classifyUpstreamError(err)))
			return
		}
		if payload.PhaseID == "IDENTITY" {
			if _, allowed := containsAction(payload.AllowedActions, "TRY_USE_DRAWING"); allowed {
				upstreamResponse.SuggestedAction = "TRY_USE_DRAWING"
				upstreamResponse.TargetDrawingID = payload.DrawingID
			}
		}
		upstreamResponse.Mode = ModeLive
		upstreamResponse.Fallback = false
		writeJSON(writer, http.StatusOK, upstreamResponse)
		return
	}
	response := demoAnalyzeResponse(payload)
	if err := validateAnalyzeResponse(payload, response); err != nil {
		response = fallbackAnalyzeResponse(payload, ModeDemo, "")
	}
	writeJSON(writer, http.StatusOK, response)
}

func validateAnalyzeRequest(payload analyzeRequest) error {
	if !requestIDPattern.MatchString(payload.RequestID) || !sessionIDPattern.MatchString(payload.SessionID) ||
		!drawingIDPattern.MatchString(payload.DrawingID) || strings.TrimSpace(payload.PhaseID) == "" ||
		payload.Revision < 1 || strings.TrimSpace(payload.Context.CharacterState) == "" {
		return fmt.Errorf("required fields are missing or invalid")
	}
	if _, ok := analyzePhases[payload.PhaseID]; !ok {
		return fmt.Errorf("phase_id is not valid for analysis")
	}
	if payload.Owner != "" && payload.Owner != "player" && payload.Owner != "character" {
		return fmt.Errorf("owner must be player or character")
	}
	if len(payload.Context.RecentEvents) > 20 || len(payload.Context.Memories) > 3 {
		return fmt.Errorf("context exceeds the allowed item count")
	}
	for _, memory := range payload.Context.Memories {
		if memory.MemoryID == "" || utf8.RuneCountInString(memory.Summary) > 500 {
			return fmt.Errorf("memory fields are invalid")
		}
	}
	for _, action := range payload.AllowedActions {
		if _, ok := allowedActions[action]; !ok {
			return fmt.Errorf("allowed_actions contains an unsupported action")
		}
	}
	return nil
}

func decodePNG(encoded string) (image.Image, error) {
	if strings.Contains(encoded, "data:") || encoded == "" {
		return nil, fmt.Errorf("PNG base64 must not include a data URL prefix")
	}
	decoded, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(decoded) == 0 || len(decoded) > maxDecodedImageBytes {
		return nil, fmt.Errorf("invalid PNG payload size")
	}
	config, err := png.DecodeConfig(bytes.NewReader(decoded))
	if err != nil || config.Width < 1 || config.Height < 1 || config.Width > maxAnalyzeImageDimension || config.Height > maxAnalyzeImageDimension {
		return nil, fmt.Errorf("invalid PNG dimensions")
	}
	imageData, err := png.Decode(bytes.NewReader(decoded))
	if err != nil {
		return nil, fmt.Errorf("invalid PNG data")
	}
	return imageData, nil
}

func demoAnalyzeResponse(payload analyzeRequest) analyzeResponse {
	preset := []struct {
		label      string
		intent     string
		confidence float64
	}{
		{"fish", "playful_object", 0.62},
		{"hat", "wearable_object", 0.58},
		{"creature", "character_like_object", 0.54},
	}
	index := (len(payload.PhaseID) + payload.Revision - 1) % len(preset)
	choice := preset[index]
	action := selectAllowedAction(payload.AllowedActions, "TRY_USE_DRAWING", "LOOK_AT_DRAWING", "TILT_HEAD")
	return analyzeResponse{
		RequestID: payload.RequestID, PhaseID: payload.PhaseID, DrawingID: payload.DrawingID,
		Revision: payload.Revision, Mode: ModeDemo,
		DrawingCandidates: []drawingCandidate{{Label: choice.label, Confidence: choice.confidence}},
		PossibleIntents:   []string{choice.intent}, SuggestedAction: action,
		TargetDrawingID: payload.DrawingID, TargetPoint: targetPoint{X: 0.5, Y: 0.5},
		DurationMS: 1200, Emotion: "curious", Uncertainty: "medium", Fallback: false,
	}
}

func fallbackAnalyzeResponse(payload analyzeRequest, mode Mode, reason string) analyzeResponse {
	// reason is intentionally not serialized: upstream error text must never
	// reach the frontend, logs or response bodies.
	_ = reason
	preferredActions := []string{"LOOK_AT_DRAWING", "HESITATE", "WAIT_FOR_PLAYER", "TILT_HEAD", "IDLE"}
	if payload.PhaseID == "IDENTITY" {
		preferredActions = append([]string{"TRY_USE_DRAWING"}, preferredActions...)
	}
	fallbackAction := selectAllowedAction(payload.AllowedActions, preferredActions...)
	return analyzeResponse{
		RequestID: payload.RequestID, PhaseID: payload.PhaseID, DrawingID: payload.DrawingID,
		Revision: payload.Revision, Mode: mode, DrawingCandidates: []drawingCandidate{},
		PossibleIntents: []string{}, SuggestedAction: fallbackAction,
		TargetDrawingID: payload.DrawingID, TargetPoint: targetPoint{X: 0.5, Y: 0.5},
		DurationMS: 1200, Emotion: "hesitant", Uncertainty: "high", Fallback: true,
	}
}

func selectAllowedAction(requested []string, preference ...string) string {
	if len(requested) == 0 {
		return "LOOK_AT_DRAWING"
	}
	for _, candidate := range preference {
		if _, ok := containsAction(requested, candidate); ok {
			return candidate
		}
	}
	return requested[0]
}

func containsAction(actions []string, expected string) (int, bool) {
	for index, action := range actions {
		if action == expected {
			return index, true
		}
	}
	return 0, false
}

func validateAnalyzeResponse(request analyzeRequest, response analyzeResponse) error {
	if response.RequestID != request.RequestID || response.PhaseID != request.PhaseID ||
		response.DrawingID != request.DrawingID || response.Revision != request.Revision {
		return fmt.Errorf("response identity does not match request")
	}
	if response.Mode != ModeDemo && response.Mode != ModeLive {
		return fmt.Errorf("response mode is invalid")
	}
	if len(response.DrawingCandidates) > 3 || len(response.PossibleIntents) > 5 {
		return fmt.Errorf("response candidate limits exceeded")
	}
	for _, candidate := range response.DrawingCandidates {
		if candidate.Label == "" || utf8.RuneCountInString(candidate.Label) > 64 || candidate.Confidence < 0 || candidate.Confidence > 1 {
			return fmt.Errorf("response candidate is invalid")
		}
	}
	for _, intent := range response.PossibleIntents {
		if intent == "" || utf8.RuneCountInString(intent) > 64 {
			return fmt.Errorf("response intent is invalid")
		}
	}
	if _, ok := allowedActions[response.SuggestedAction]; !ok {
		return fmt.Errorf("response action is not allowed")
	}
	if response.SuggestedAction == "TRY_USE_DRAWING" {
		allowedPhase := request.PhaseID == "IDENTITY" || request.PhaseID == "GIFT_MISUNDERSTANDING" || request.PhaseID == "CO_CREATION" || request.PhaseID == "FREE_PAUSE"
		if !allowedPhase || request.Owner != "player" {
			return fmt.Errorf("drawing response action is not allowed in this phase")
		}
	}
	if len(request.AllowedActions) > 0 {
		if _, ok := containsAction(request.AllowedActions, response.SuggestedAction); !ok {
			return fmt.Errorf("response action was not requested")
		}
	}
	if response.TargetDrawingID != request.DrawingID {
		return fmt.Errorf("response target drawing does not match request")
	}
	if response.TargetPoint.X < 0 || response.TargetPoint.X > 1 || response.TargetPoint.Y < 0 || response.TargetPoint.Y > 1 {
		return fmt.Errorf("response target point is out of bounds")
	}
	if response.DurationMS < 200 || response.DurationMS > 5000 {
		return fmt.Errorf("response duration is out of bounds")
	}
	if response.Emotion != "curious" && response.Emotion != "happy" && response.Emotion != "hesitant" && response.Emotion != "sad" && response.Emotion != "neutral" {
		return fmt.Errorf("response emotion is invalid")
	}
	if response.Uncertainty != "low" && response.Uncertainty != "medium" && response.Uncertainty != "high" {
		return fmt.Errorf("response uncertainty is invalid")
	}
	return nil
}
