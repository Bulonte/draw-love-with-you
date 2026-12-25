package server

import (
	"bytes"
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
	server.modeMu.RUnlock()
	if mode != ModeDemo {
		writeJSON(writer, http.StatusOK, fallbackAnalyzeResponse(payload, ModeLive))
		return
	}
	writeJSON(writer, http.StatusOK, demoAnalyzeResponse(payload))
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
	action := "TRY_USE_DRAWING"
	if len(payload.AllowedActions) > 0 {
		if _, ok := containsAction(payload.AllowedActions, action); !ok {
			action = "LOOK_AT_DRAWING"
		}
	}
	return analyzeResponse{
		RequestID: payload.RequestID, PhaseID: payload.PhaseID, DrawingID: payload.DrawingID,
		Revision: payload.Revision, Mode: ModeDemo,
		DrawingCandidates: []drawingCandidate{{Label: choice.label, Confidence: choice.confidence}},
		PossibleIntents:   []string{choice.intent}, SuggestedAction: action,
		TargetDrawingID: payload.DrawingID, TargetPoint: targetPoint{X: 0.5, Y: 0.5},
		DurationMS: 1200, Emotion: "curious", Uncertainty: "medium", Fallback: false,
	}
}

func fallbackAnalyzeResponse(payload analyzeRequest, mode Mode) analyzeResponse {
	return analyzeResponse{
		RequestID: payload.RequestID, PhaseID: payload.PhaseID, DrawingID: payload.DrawingID,
		Revision: payload.Revision, Mode: mode, DrawingCandidates: []drawingCandidate{},
		PossibleIntents: []string{}, SuggestedAction: "LOOK_AT_DRAWING",
		TargetDrawingID: payload.DrawingID, TargetPoint: targetPoint{X: 0.5, Y: 0.5},
		DurationMS: 1200, Emotion: "hesitant", Uncertainty: "high", Fallback: true,
	}
}

func containsAction(actions []string, expected string) (int, bool) {
	for index, action := range actions {
		if action == expected {
			return index, true
		}
	}
	return 0, false
}
