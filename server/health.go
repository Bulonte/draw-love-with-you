package server

import (
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Mode describes how AI-backed behavior is served to the frontend.
type Mode string

const (
	ModeDemo Mode = "demo"
	ModeLive Mode = "live"
)

type healthResponse struct {
	Mode         Mode   `json:"mode"`
	AIAvailable  bool   `json:"ai_available"`
	ReactionMode string `json:"reaction_mode"`
}

type modeResponse struct {
	Mode Mode `json:"mode"`
}

type modeRequest struct {
	Mode      Mode   `json:"mode"`
	RequestID string `json:"request_id"`
}

// Server exposes the local HTTP API.
type Server struct {
	modeMu             sync.RWMutex
	mode               Mode
	upstream           UpstreamClient
	requestTimeout     time.Duration
	drawingPlanTimeout time.Duration
	reactionTimeout    time.Duration
	reactionMode       string
	mux                *http.ServeMux
}

// New creates a server with the selected initial mode.
func New(config Config, frontend ...fs.FS) *Server {
	reactionMode := config.ReactionMode
	if reactionMode == "" {
		reactionMode = defaultReactionMode
	}
	server := &Server{
		mode:               config.Mode,
		requestTimeout:     config.RequestTimeout,
		drawingPlanTimeout: config.DrawingPlanTimeout,
		reactionTimeout:    config.ReactionTimeout,
		reactionMode:       reactionMode,
		mux:                http.NewServeMux(),
	}
	if config.Upstream.ready() {
		server.upstream = newJSONUpstreamClient(config.Upstream, config.DrawingPlanTimeout)
	}
	server.mux.HandleFunc("GET /api/health", server.handleHealth)
	server.mux.HandleFunc("POST /api/mode", server.handleMode)
	server.mux.HandleFunc("POST /api/analyze", server.handleAnalyze)
	server.mux.HandleFunc("POST /api/character-drawing-plan", server.handleDrawingPlan)
	server.mux.HandleFunc("POST /api/character-reaction", server.handleReaction)
	if len(frontend) > 0 && frontend[0] != nil {
		server.mux.Handle("GET /", StaticHandler(frontend[0]))
	}
	return server
}

// SetUpstream installs a provider-specific Live AI client for tests or a
// future vendor adapter. Passing nil disables Live upstream calls.
func (server *Server) SetUpstream(upstream UpstreamClient) {
	server.modeMu.Lock()
	server.upstream = upstream
	server.modeMu.Unlock()
}

func (server *Server) currentUpstream() UpstreamClient {
	server.modeMu.RLock()
	upstream := server.upstream
	server.modeMu.RUnlock()
	return upstream
}

func (server *Server) upstreamTimeout() time.Duration {
	if server.requestTimeout > 0 {
		return server.requestTimeout
	}
	return defaultRequestTimeout
}

// Handler returns the HTTP handler for the local API.
func (server *Server) Handler() http.Handler {
	return server.mux
}

func (server *Server) handleHealth(writer http.ResponseWriter, request *http.Request) {
	server.modeMu.RLock()
	mode := server.mode
	server.modeMu.RUnlock()

	available := mode == ModeLive && server.currentUpstream() != nil
	reactionMode := server.reactionMode
	if reactionMode == "" {
		reactionMode = defaultReactionMode
	}
	writeJSON(writer, http.StatusOK, healthResponse{Mode: mode, AIAvailable: available, ReactionMode: reactionMode})
}

func (server *Server) handleMode(writer http.ResponseWriter, request *http.Request) {
	request.Body = http.MaxBytesReader(writer, request.Body, 1024)
	requestID := request.URL.Query().Get("request_id")
	if !strings.HasPrefix(request.Header.Get("Content-Type"), "application/json") {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Content-Type must be application/json", requestID)
		return
	}

	decoder := json.NewDecoder(request.Body)
	decoder.DisallowUnknownFields()
	var payload modeRequest
	if err := decoder.Decode(&payload); err != nil {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Request body must contain a valid mode", requestID)
		return
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		writeError(writer, http.StatusBadRequest, "BAD_REQUEST", "Request body must contain exactly one JSON object", requestID)
		return
	}
	if payload.RequestID != "" {
		requestID = payload.RequestID
	}
	if payload.Mode != ModeDemo && payload.Mode != ModeLive {
		writeError(writer, http.StatusBadRequest, "MODE_NOT_FOUND", "mode must be demo or live", requestID)
		return
	}

	server.modeMu.Lock()
	server.mode = payload.Mode
	server.modeMu.Unlock()
	writeJSON(writer, http.StatusOK, modeResponse{Mode: payload.Mode})
}

type errorResponse struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	RequestID string `json:"request_id"`
}

func writeJSON(writer http.ResponseWriter, status int, payload any) {
	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(payload)
}

func writeError(writer http.ResponseWriter, status int, code string, message string, requestID string) {
	writeJSON(writer, status, errorResponse{Code: code, Message: message, RequestID: requestID})
}
