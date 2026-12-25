package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net"
	"net/http"
	"testing"
	"testing/fstest"
	"time"
)

func TestHTTPServerLifecycleAndContractEndpoints(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	api := New(Config{Host: "127.0.0.1", Mode: ModeDemo})
	httpServer := &http.Server{Handler: api.Handler(), ReadHeaderTimeout: time.Second}
	serveErr := make(chan error, 1)
	go func() {
		serveErr <- httpServer.Serve(listener)
	}()

	baseURL := "http://" + listener.Addr().String()
	client := &http.Client{Timeout: 2 * time.Second}

	healthHTTPResponse, err := client.Get(baseURL + "/api/health")
	if err != nil {
		t.Fatalf("GET /api/health: %v", err)
	}
	var health healthResponse
	if err := json.NewDecoder(healthHTTPResponse.Body).Decode(&health); err != nil {
		healthHTTPResponse.Body.Close()
		t.Fatal(err)
	}
	healthHTTPResponse.Body.Close()
	if health.Mode != ModeDemo || health.AIAvailable {
		t.Fatalf("health = %+v, want demo and ai unavailable", health)
	}

	modeRequest, err := http.NewRequest(http.MethodPost, baseURL+"/api/mode", bytes.NewBufferString(`{"mode":"live"}`))
	if err != nil {
		t.Fatal(err)
	}
	modeRequest.Header.Set("Content-Type", "application/json")
	modeHTTPResponse, err := client.Do(modeRequest)
	if err != nil {
		t.Fatalf("POST /api/mode: %v", err)
	}
	var mode modeResponse
	if err := json.NewDecoder(modeHTTPResponse.Body).Decode(&mode); err != nil {
		modeHTTPResponse.Body.Close()
		t.Fatal(err)
	}
	modeHTTPResponse.Body.Close()
	if mode.Mode != ModeLive {
		t.Fatalf("mode response = %+v, want live", mode)
	}

	analyzeHTTPResponse, err := client.Post(baseURL+"/api/analyze", "application/json", bytes.NewBufferString(integrationAnalyzeBody(t)))
	if err != nil {
		t.Fatalf("POST /api/analyze: %v", err)
	}
	var analyzePayload analyzeResponse
	if err := json.NewDecoder(analyzeHTTPResponse.Body).Decode(&analyzePayload); err != nil {
		analyzeHTTPResponse.Body.Close()
		t.Fatal(err)
	}
	analyzeHTTPResponse.Body.Close()
	if analyzeHTTPResponse.StatusCode != http.StatusOK || !analyzePayload.Fallback || analyzePayload.Mode != ModeLive {
		t.Fatalf("analyze response status=%d payload=%+v, want live fallback", analyzeHTTPResponse.StatusCode, analyzePayload)
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		t.Fatalf("shutdown server: %v", err)
	}
	if err := <-serveErr; err != http.ErrServerClosed {
		t.Fatalf("Serve() error = %v, want ErrServerClosed", err)
	}
}

func TestHTTPServerServesFrontendAndAPI(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	frontend := fstest.MapFS{
		"index.html":                 {Data: []byte("<html>game</html>")},
		"assets/app-abcdef123456.js": {Data: []byte("console.log('game')")},
	}
	api := New(Config{Host: "127.0.0.1", Mode: ModeDemo}, frontend)
	httpServer := &http.Server{Handler: api.Handler(), ReadHeaderTimeout: time.Second}
	serveErr := make(chan error, 1)
	go func() {
		serveErr <- httpServer.Serve(listener)
	}()

	baseURL := "http://" + listener.Addr().String()
	client := &http.Client{Timeout: 2 * time.Second}

	pageResponse, err := client.Get(baseURL + "/")
	if err != nil {
		t.Fatalf("GET /: %v", err)
	}
	var pageBody bytes.Buffer
	if _, err := pageBody.ReadFrom(pageResponse.Body); err != nil {
		pageResponse.Body.Close()
		t.Fatal(err)
	}
	pageResponse.Body.Close()
	if pageResponse.StatusCode != http.StatusOK || pageBody.String() != "<html>game</html>" {
		t.Fatalf("GET / status=%d body=%q", pageResponse.StatusCode, pageBody.String())
	}
	if got := pageResponse.Header.Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("GET / Cache-Control = %q, want no-cache", got)
	}

	assetResponse, err := client.Get(baseURL + "/assets/app-abcdef123456.js")
	if err != nil {
		t.Fatalf("GET asset: %v", err)
	}
	assetResponse.Body.Close()
	if assetResponse.StatusCode != http.StatusOK || assetResponse.Header.Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Fatalf("asset response status=%d cache=%q", assetResponse.StatusCode, assetResponse.Header.Get("Cache-Control"))
	}

	healthResponse, err := client.Get(baseURL + "/api/health")
	if err != nil {
		t.Fatalf("GET /api/health: %v", err)
	}
	healthResponse.Body.Close()
	if healthResponse.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/health status = %d", healthResponse.StatusCode)
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		t.Fatalf("shutdown server: %v", err)
	}
	if err := <-serveErr; err != http.ErrServerClosed {
		t.Fatalf("Serve() error = %v, want ErrServerClosed", err)
	}
}

func integrationAnalyzeBody(t *testing.T) string {
	t.Helper()
	var buffer bytes.Buffer
	if err := png.Encode(&buffer, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	payload := analyzeRequest{
		RequestID: "req-501", SessionID: "run-1", PhaseID: "CO_CREATION",
		DrawingID: "drawing-1", Revision: 1,
		ImageBase64:    base64.StdEncoding.EncodeToString(buffer.Bytes()),
		Context:        analyzeContext{CharacterState: "curious"},
		AllowedActions: []string{"LOOK_AT_DRAWING"},
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}
