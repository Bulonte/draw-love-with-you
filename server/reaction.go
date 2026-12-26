package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	maxReactionBodyBytes       = 64 << 10
	maxReactionCanvasImageLen  = 400 * 1024
	maxReactionEvidenceIDs     = 12
	maxReactionMemorySummary   = 800
	maxReactionDrawingSummary  = 600
	reactionPauseMaxMS         = 1200
	reactionFallbackPauseMS    = 300
	reactionModeDemo           = "demo"
	reactionModeLive           = "live"
)

var reactionRequestIDPattern = regexp.MustCompile(`^reaction-[0-9]+$`)
var reactionEvidenceIDPattern = regexp.MustCompile(`^e-[0-9]+$`)

type reactionRequest struct {
	RequestID             string              `json:"request_id"`
	SessionID             string              `json:"session_id"`
	PhaseID               string              `json:"phase_id"`
	DrawingID             string              `json:"drawing_id"`
	Revision              int                 `json:"revision"`
	CanvasRevision        int                 `json:"canvas_revision"`
	MemoryID              string              `json:"memory_id"`
	EvidenceEventIDs      []string            `json:"evidence_event_ids"`
	MemorySummary         string              `json:"memory_summary"`
	DrawingSummary        string              `json:"drawing_summary"`
	AllowedDecisions      []string            `json:"allowed_decisions"`
	AllowedMotifs         []string            `json:"allowed_motifs"`
	AllowedRelations      []string            `json:"allowed_relations"`
	AllowedRecipes        []string            `json:"allowed_recipes"`
	AllowedEmotions       []string            `json:"allowed_emotions"`
	AllowedMotifRelations map[string][]string `json:"allowed_motif_relations"`
	PreferredMotif        string              `json:"preferred_motif,omitempty"`
	CanvasImageBase64     string              `json:"canvas_image_base64,omitempty"`
}

type reactionResponse struct {
	V                int      `json:"v"`
	RequestID        string   `json:"request_id"`
	SessionID        string   `json:"session_id"`
	PhaseID          string   `json:"phase_id"`
	DrawingID        string   `json:"drawing_id"`
	Revision         int      `json:"revision"`
	Decision         string   `json:"decision"`
	Motif            string   `json:"motif"`
	Relation         string   `json:"relation"`
	Emotion          string   `json:"emotion"`
	PauseMS          int      `json:"pause_ms"`
	Recipe           string   `json:"recipe"`
	EvidenceEventIDs []string `json:"evidence_event_ids"`
	Mode             string   `json:"mode"`
	Fallback         bool     `json:"fallback"`
}

type reactionUpstream interface {
	Reaction(context.Context, reactionRequest) (reactionResponse, error)
}

// retryableUpstreamError marks a network or 5xx failure that may be retried once.
type retryableUpstreamError struct {
	err error
}

func (r retryableUpstreamError) Error() string { return r.err.Error() }
func (r retryableUpstreamError) Unwrap() error { return r.err }

func isRetryableUpstreamError(err error) bool {
	var target retryableUpstreamError
	return errors.As(err, &target)
}

var recipeForDecision = map[string]string{
	"add_detail": "reaction.add_detail",
	"relay":      "reaction.relay",
	"echo":       "reaction.echo",
	"offer":      "reaction.offer",
	"hesitate":   "reaction.hesitate",
	"refuse":     "reaction.refuse",
}

func (server *Server) handleReaction(writer http.ResponseWriter, request *http.Request) {
	request.Body = http.MaxBytesReader(writer, request.Body, maxReactionBodyBytes)
	if !strings.HasPrefix(request.Header.Get("Content-Type"), "application/json") {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Content-Type must be application/json", "")
		return
	}
	decoder := json.NewDecoder(request.Body)
	decoder.DisallowUnknownFields()
	var payload reactionRequest
	if err := decoder.Decode(&payload); err != nil {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Request body must be valid JSON within the size limit", "")
		return
	}
	if decoder.Decode(new(any)) != io.EOF {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Request body must contain exactly one JSON object", payload.RequestID)
		return
	}
	if err := validateReactionRequest(payload); err != nil {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", err.Error(), payload.RequestID)
		return
	}

	server.modeMu.RLock()
	mode, upstream := server.mode, server.upstream
	server.modeMu.RUnlock()
	if mode != ModeLive || upstream == nil {
		writeError(writer, http.StatusServiceUnavailable, "AI_UNAVAILABLE", "Live reaction service is unavailable", payload.RequestID)
		return
	}
	reactor, ok := upstream.(reactionUpstream)
	if !ok {
		writeError(writer, http.StatusServiceUnavailable, "AI_UNAVAILABLE", "Live reaction service is unavailable", payload.RequestID)
		return
	}

	ctx := request.Context()
	cancel := func() {}
	if server.reactionTimeout > 0 {
		ctx, cancel = context.WithTimeout(ctx, server.reactionTimeout)
	}
	defer cancel()

	response, err := callReactionWithRetry(ctx, reactor, payload)
	if err == nil {
		if validationErr := validateReactionResponse(payload, response); validationErr == nil {
			writeJSON(writer, http.StatusOK, response)
			return
		}
	}
	writeJSON(writer, http.StatusOK, buildReactionFallback(payload))
}

// callReactionWithRetry makes at most two attempts; only network/5xx errors are retried.
func callReactionWithRetry(ctx context.Context, reactor reactionUpstream, payload reactionRequest) (reactionResponse, error) {
	type attemptResult struct {
		response reactionResponse
		err      error
	}
	attempt := func() attemptResult {
		done := make(chan attemptResult, 1)
		go func() {
			response, err := reactor.Reaction(ctx, payload)
			done <- attemptResult{response: response, err: err}
		}()
		select {
		case result := <-done:
			return result
		case <-ctx.Done():
			return attemptResult{err: ctx.Err()}
		}
	}
	result := attempt()
	if result.err == nil {
		return result.response, nil
	}
	if !isRetryableUpstreamError(result.err) || ctx.Err() != nil {
		return reactionResponse{}, result.err
	}
	result = attempt()
	return result.response, result.err
}

func validateReactionRequest(request reactionRequest) error {
	if !reactionRequestIDPattern.MatchString(request.RequestID) || !sessionIDPattern.MatchString(request.SessionID) || !allowedDrawingPlanPhase(request.PhaseID) || request.DrawingID == "" || request.Revision < 1 || request.CanvasRevision < 0 || request.MemoryID == "" {
		return fmt.Errorf("request identity or phase is invalid")
	}
	if len(request.EvidenceEventIDs) == 0 || len(request.EvidenceEventIDs) > maxReactionEvidenceIDs || utf8.RuneCountInString(request.MemorySummary) > maxReactionMemorySummary || utf8.RuneCountInString(request.DrawingSummary) > maxReactionDrawingSummary || len(request.CanvasImageBase64) > maxReactionCanvasImageLen {
		return fmt.Errorf("reaction context is invalid")
	}
	seen := map[string]bool{}
	for _, id := range request.EvidenceEventIDs {
		if !reactionEvidenceIDPattern.MatchString(id) || seen[id] {
			return fmt.Errorf("evidence event IDs are invalid")
		}
		seen[id] = true
	}
	if len(request.AllowedDecisions) == 0 || len(request.AllowedMotifs) == 0 || len(request.AllowedRelations) == 0 || len(request.AllowedRecipes) == 0 || len(request.AllowedEmotions) == 0 {
		return fmt.Errorf("allowed lists must not be empty")
	}
	for _, decision := range request.AllowedDecisions {
		if _, ok := recipeForDecision[decision]; !ok {
			return fmt.Errorf("allowed decision %q is unknown", decision)
		}
	}
	return nil
}

func containsString(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}

func validateReactionResponse(request reactionRequest, response reactionResponse) error {
	if response.V != 1 || response.RequestID != request.RequestID || response.SessionID != request.SessionID || response.PhaseID != request.PhaseID || response.DrawingID != request.DrawingID || response.Revision != request.Revision {
		return fmt.Errorf("response identity mismatch")
	}
	if !containsString(request.AllowedDecisions, response.Decision) {
		return fmt.Errorf("decision not allowed")
	}
	if !containsString(request.AllowedRecipes, response.Recipe) || response.Recipe != recipeForDecision[response.Decision] {
		return fmt.Errorf("recipe not allowed")
	}
	if !containsString(request.AllowedEmotions, response.Emotion) {
		return fmt.Errorf("emotion not allowed")
	}
	if response.PauseMS < 0 || response.PauseMS > reactionPauseMaxMS {
		return fmt.Errorf("pause_ms out of range")
	}
	if !containsString(request.AllowedMotifs, response.Motif) {
		return fmt.Errorf("motif not allowed")
	}
	if !containsString(request.AllowedRelations, response.Relation) {
		return fmt.Errorf("relation not allowed")
	}
	if relations, ok := request.AllowedMotifRelations[response.Motif]; !ok || !containsString(relations, response.Relation) {
		return fmt.Errorf("motif/relation pair not allowed")
	}
	if len(response.EvidenceEventIDs) == 0 || len(response.EvidenceEventIDs) > len(request.EvidenceEventIDs) {
		return fmt.Errorf("evidence IDs invalid")
	}
	for _, id := range response.EvidenceEventIDs {
		if !containsString(request.EvidenceEventIDs, id) {
			return fmt.Errorf("foreign evidence ID")
		}
	}
	return nil
}

// buildReactionFallback returns a legal response built entirely from the request whitelists.
func buildReactionFallback(request reactionRequest) reactionResponse {
	decision := request.AllowedDecisions[0]
	motif, relation := pickFallbackMotifRelation(request)
	recipe := recipeForDecision[decision]
	if !containsString(request.AllowedRecipes, recipe) {
		recipe = request.AllowedRecipes[0]
	}
	emotion := request.AllowedEmotions[0]
	evidence := request.EvidenceEventIDs
	if len(evidence) > 1 {
		evidence = evidence[:1]
	}
	return reactionResponse{
		V:                1,
		RequestID:        request.RequestID,
		SessionID:        request.SessionID,
		PhaseID:          request.PhaseID,
		DrawingID:        request.DrawingID,
		Revision:         request.Revision,
		Decision:         decision,
		Motif:            motif,
		Relation:         relation,
		Emotion:          emotion,
		PauseMS:          reactionFallbackPauseMS,
		Recipe:           recipe,
		EvidenceEventIDs: append([]string{}, evidence...),
		Mode:             reactionModeDemo,
		Fallback:         true,
	}
}

func pickFallbackMotifRelation(request reactionRequest) (string, string) {
	if request.PreferredMotif != "" && containsString(request.AllowedMotifs, request.PreferredMotif) {
		for _, relation := range request.AllowedMotifRelations[request.PreferredMotif] {
			if containsString(request.AllowedRelations, relation) {
				return request.PreferredMotif, relation
			}
		}
	}
	for _, motif := range request.AllowedMotifs {
		for _, relation := range request.AllowedMotifRelations[motif] {
			if containsString(request.AllowedRelations, relation) {
				return motif, relation
			}
		}
	}
	return request.AllowedMotifs[0], request.AllowedRelations[0]
}
