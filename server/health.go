package server

import (
	"encoding/json"
	"io/fs"
	"net/http"
	"strings"
	"sync"
)

// Mode describes how AI-backed behavior is served to the frontend.
type Mode string

const (
	ModeDemo Mode = "demo"
	ModeLive Mode = "live"
)

type healthResponse struct {
	Status string `json:"status"`
	Mode   Mode   `json:"mode"`
}

type modeRequest struct {
	Mode Mode `json:"mode"`
}

// Server exposes the local HTTP API.
type Server struct {
	modeMu sync.RWMutex
	mode   Mode
	mux    *http.ServeMux
}

// New creates a server with the selected initial mode.
func New(config Config, frontend ...fs.FS) *Server {
	server := &Server{mode: config.Mode, mux: http.NewServeMux()}
	server.mux.HandleFunc("GET /api/health", server.handleHealth)
	server.mux.HandleFunc("POST /api/mode", server.handleMode)
	if len(frontend) > 0 && frontend[0] != nil {
		server.mux.Handle("GET /", StaticHandler(frontend[0]))
	}
	return server
}

// Handler returns the HTTP handler for the local API.
func (server *Server) Handler() http.Handler {
	return server.mux
}

func (server *Server) handleHealth(writer http.ResponseWriter, request *http.Request) {
	server.modeMu.RLock()
	mode := server.mode
	server.modeMu.RUnlock()

	writeJSON(writer, http.StatusOK, healthResponse{Status: "ok", Mode: mode})
}

func (server *Server) handleMode(writer http.ResponseWriter, request *http.Request) {
	request.Body = http.MaxBytesReader(writer, request.Body, 1024)
	if !strings.HasPrefix(request.Header.Get("Content-Type"), "application/json") {
		writeError(writer, http.StatusUnsupportedMediaType, "content_type", "Content-Type must be application/json")
		return
	}

	decoder := json.NewDecoder(request.Body)
	decoder.DisallowUnknownFields()
	var payload modeRequest
	if err := decoder.Decode(&payload); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_json", "Request body must contain a valid mode")
		return
	}
	if payload.Mode != ModeDemo && payload.Mode != ModeLive {
		writeError(writer, http.StatusBadRequest, "invalid_mode", "mode must be demo or live")
		return
	}

	server.modeMu.Lock()
	server.mode = payload.Mode
	server.modeMu.Unlock()
	writeJSON(writer, http.StatusOK, healthResponse{Status: "ok", Mode: payload.Mode})
}

type errorResponse struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(writer http.ResponseWriter, status int, payload any) {
	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(payload)
}

func writeError(writer http.ResponseWriter, status int, code string, message string) {
	writeJSON(writer, status, errorResponse{Code: code, Message: message})
}
