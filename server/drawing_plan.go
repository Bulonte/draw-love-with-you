package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"
)

const maxDrawingPlanBodyBytes = 64 << 10

var planRequestIDPattern = regexp.MustCompile(`^drawing-plan-[0-9]+$`)
var planMemoryIDPattern = regexp.MustCompile(`^m-[0-9]+$`)

type drawingPlanRequest struct {
	RequestID         string   `json:"request_id"`
	SessionID         string   `json:"session_id"`
	PhaseID           string   `json:"phase_id"`
	CanvasRevision    int      `json:"canvas_revision"`
	MemoryID          string   `json:"memory_id"`
	EvidenceEventIDs  []string `json:"evidence_event_ids"`
	MemorySummary     string   `json:"memory_summary"`
	CanvasImageBase64 string   `json:"canvas_image_base64"`
	StrokeSummary     string   `json:"stroke_summary"`
}

type plannedStroke struct {
	ID     string         `json:"id"`
	Points []plannedPoint `json:"points"`
	Width  float64        `json:"width"`
	Style  string         `json:"style"`
}
type plannedPoint struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	T int     `json:"t"`
}
type drawingPlanResponse struct {
	RequestID        string   `json:"request_id"`
	SessionID        string   `json:"session_id"`
	PhaseID          string   `json:"phase_id"`
	CanvasRevision   int      `json:"canvas_revision"`
	MemoryID         string   `json:"memory_id"`
	V                int      `json:"v"`
	ExpressionIntent string   `json:"expression_intent"`
	EvidenceEventIDs []string `json:"evidence_event_ids"`
	Composition      struct {
		X float64 `json:"x"`
		Y float64 `json:"y"`
		W float64 `json:"w"`
		H float64 `json:"h"`
	} `json:"composition"`
	Strokes     []plannedStroke `json:"strokes"`
	Performance struct {
		PauseMS int `json:"pause_ms"`
	} `json:"performance"`
	Presentation string `json:"presentation"`
}

type planUpstream interface {
	DrawingPlan(context.Context, drawingPlanRequest) (drawingPlanResponse, error)
}

func (server *Server) handleDrawingPlan(writer http.ResponseWriter, request *http.Request) {
	request.Body = http.MaxBytesReader(writer, request.Body, maxDrawingPlanBodyBytes)
	if !strings.HasPrefix(request.Header.Get("Content-Type"), "application/json") {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Content-Type must be application/json", "")
		return
	}
	decoder := json.NewDecoder(request.Body)
	decoder.DisallowUnknownFields()
	var payload drawingPlanRequest
	if err := decoder.Decode(&payload); err != nil {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Request body must be valid JSON within the size limit", "")
		return
	}
	if decoder.Decode(new(any)) != io.EOF {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Request body must contain exactly one JSON object", payload.RequestID)
		return
	}
	if err := validateDrawingPlanRequest(payload); err != nil {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", err.Error(), payload.RequestID)
		return
	}
	server.modeMu.RLock()
	mode, upstream := server.mode, server.upstream
	server.modeMu.RUnlock()
	if mode != ModeLive || upstream == nil {
		writeError(writer, http.StatusServiceUnavailable, "AI_UNAVAILABLE", "Live drawing plan service is unavailable", payload.RequestID)
		return
	}
	planner, ok := upstream.(planUpstream)
	if !ok {
		writeError(writer, http.StatusServiceUnavailable, "AI_UNAVAILABLE", "Live drawing plan service is unavailable", payload.RequestID)
		return
	}
	ctx := request.Context()
	cancel := func() {}
	if server.drawingPlanTimeout > 0 {
		ctx, cancel = context.WithTimeout(ctx, server.drawingPlanTimeout)
	}
	defer cancel()
	response, err := planner.DrawingPlan(ctx, payload)
	if err != nil {
		writeError(writer, http.StatusBadGateway, "AI_PLAN_FAILED", "Live drawing plan request failed", payload.RequestID)
		return
	}
	if err := validateDrawingPlanResponse(payload, response); err != nil {
		writeError(writer, http.StatusBadGateway, "AI_PLAN_INVALID", "Live drawing plan response failed validation", payload.RequestID)
		return
	}
	writeJSON(writer, http.StatusOK, response)
}

func finite(value float64) bool { return !math.IsNaN(value) && !math.IsInf(value, 0) }

func allowedDrawingPlanPhase(phase string) bool {
	switch phase {
	case "CHARACTER_RECALL", "IDENTITY", "GIFT_MISUNDERSTANDING", "CO_CREATION", "FREE_PAUSE":
		return true
	default:
		return false
	}
}

func allowedDrawingPlanMemoryID(memoryID string) bool {
	return planMemoryIDPattern.MatchString(memoryID) || regexp.MustCompile(`^m-live-e-[0-9]+$`).MatchString(memoryID)
}

func validateDrawingPlanRequest(request drawingPlanRequest) error {
	if !planRequestIDPattern.MatchString(request.RequestID) || !sessionIDPattern.MatchString(request.SessionID) || !allowedDrawingPlanMemoryID(request.MemoryID) || request.CanvasRevision < 0 || !allowedDrawingPlanPhase(request.PhaseID) {
		return fmt.Errorf("request identity or phase is invalid")
	}
	if len(request.EvidenceEventIDs) == 0 || len(request.EvidenceEventIDs) > 12 || utf8.RuneCountInString(request.MemorySummary) == 0 || utf8.RuneCountInString(request.MemorySummary) > 800 || utf8.RuneCountInString(request.StrokeSummary) > 1200 || len(request.CanvasImageBase64) > 2_800_000 {
		return fmt.Errorf("memory evidence is invalid")
	}
	seen := map[string]bool{}
	for _, id := range request.EvidenceEventIDs {
		if !regexp.MustCompile(`^e-[0-9]+$`).MatchString(id) || seen[id] {
			return fmt.Errorf("memory evidence IDs are invalid")
		}
		seen[id] = true
	}
	return nil
}

func validateDrawingPlanResponse(request drawingPlanRequest, response drawingPlanResponse) error {
	if response.RequestID != request.RequestID || response.SessionID != request.SessionID || response.PhaseID != request.PhaseID || response.CanvasRevision != request.CanvasRevision || response.MemoryID != request.MemoryID || response.V != 1 {
		return fmt.Errorf("response identity mismatch")
	}
	if response.ExpressionIntent != "remember_detail" && response.ExpressionIntent != "offer_company" && response.ExpressionIntent != "share_attempt" {
		return fmt.Errorf("expression intent invalid")
	}
	if len(response.EvidenceEventIDs) == 0 || len(response.EvidenceEventIDs) > len(request.EvidenceEventIDs) {
		return fmt.Errorf("evidence IDs invalid")
	}
	allowedEvidence := map[string]bool{}
	for _, id := range request.EvidenceEventIDs {
		allowedEvidence[id] = true
	}
	for _, id := range response.EvidenceEventIDs {
		if !allowedEvidence[id] {
			return fmt.Errorf("foreign evidence ID")
		}
	}
	r := response.Composition
	if !finite(r.X) || !finite(r.Y) || !finite(r.W) || !finite(r.H) || r.X < 0 || r.Y < 0 || r.W <= 0 || r.H <= 0 || r.X+r.W > 1 || r.Y+r.H > 1 {
		return fmt.Errorf("composition invalid")
	}
	if len(response.Strokes) < 3 || len(response.Strokes) > 12 || response.Performance.PauseMS < 0 || response.Performance.PauseMS > 2500 || (response.Presentation != "place_between" && response.Presentation != "leave_on_paper") {
		return fmt.Errorf("plan limits invalid")
	}
	pointCount := 0
	duration := 0
	ids := map[string]bool{}
	for _, stroke := range response.Strokes {
		if stroke.ID == "" || ids[stroke.ID] || (stroke.Style != "blue-gray" && stroke.Style != "graphite-soft") || !finite(stroke.Width) || stroke.Width < .001 || stroke.Width > .02 || len(stroke.Points) < 6 || len(stroke.Points) > 100 {
			return fmt.Errorf("stroke invalid")
		}
		ids[stroke.ID] = true
		pointCount += len(stroke.Points)
		last := -1
		for _, point := range stroke.Points {
			if !finite(point.X) || !finite(point.Y) || point.X < r.X || point.X > r.X+r.W || point.Y < r.Y || point.Y > r.Y+r.H || point.T < last || point.T > 8000 {
				return fmt.Errorf("point invalid")
			}
			last = point.T
			if point.T > duration {
				duration = point.T
			}
		}
	}
	if pointCount > 800 || duration > 8000 {
		return fmt.Errorf("plan point or duration limit exceeded")
	}
	return nil
}
