package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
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
	Client       *http.Client
}

// Validate checks provider settings without exposing any credential value.
func (config UpstreamConfig) Validate() error {
	if config.Endpoint == "" && config.APIKey == "" && config.APIKeyHeader == "" {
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
	if config.APIKeyHeader != "" && !isValidHeaderName(config.APIKeyHeader) {
		return fmt.Errorf("DRAW_LOVE_UPSTREAM_API_KEY_HEADER is not a valid HTTP header name")
	}
	return nil
}

func (config UpstreamConfig) ready() bool {
	return config.Endpoint != "" && config.APIKey != ""
}

func (config UpstreamConfig) keyHeaderName() string {
	if config.APIKeyHeader != "" {
		return config.APIKeyHeader
	}
	return defaultAPIKeyHeader
}

// jsonUpstreamClient is a single-attempt HTTP transport for a JSON upstream
// whose request and response already follow the frozen analyze contract.
// It is not installed without provider configuration; a vendor adapter must map
// its own multimodal payload before any real provider is enabled.
type jsonUpstreamClient struct {
	config  UpstreamConfig
	client  *http.Client
	timeout time.Duration
}

func newJSONUpstreamClient(config UpstreamConfig, timeout time.Duration) UpstreamClient {
	client := config.Client
	if client == nil {
		client = &http.Client{}
	}
	client.Timeout = timeout
	return &jsonUpstreamClient{config: config, client: client, timeout: timeout}
}

func (upstream *jsonUpstreamClient) Analyze(ctx context.Context, request analyzeRequest) (analyzeResponse, error) {
	body, err := json.Marshal(upstreamRequestFromAnalyze(request))
	if err != nil {
		return analyzeResponse{}, fmt.Errorf("encode upstream request: %w", err)
	}
	callCtx, cancel := context.WithTimeout(ctx, upstream.timeout)
	defer cancel()

	httpRequest, err := http.NewRequestWithContext(callCtx, http.MethodPost, upstream.config.Endpoint, strings.NewReader(string(body)))
	if err != nil {
		return analyzeResponse{}, fmt.Errorf("create upstream request: %w", err)
	}
	httpRequest.Header.Set("Content-Type", "application/json")
	httpRequest.Header.Set(upstream.config.keyHeaderName(), upstream.config.APIKey)

	httpResponse, err := upstream.client.Do(httpRequest)
	if err != nil {
		return analyzeResponse{}, fmt.Errorf("upstream call: %w", err)
	}
	defer httpResponse.Body.Close()
	if httpResponse.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(httpResponse.Body, 64))
		return analyzeResponse{}, fmt.Errorf("upstream status %d", httpResponse.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(httpResponse.Body, maxUpstreamBodyBytes+1))
	if err != nil {
		return analyzeResponse{}, fmt.Errorf("read upstream response: %w", err)
	}
	if len(raw) > maxUpstreamBodyBytes {
		return analyzeResponse{}, fmt.Errorf("upstream response too large")
	}
	var response analyzeResponse
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&response); err != nil {
		return analyzeResponse{}, fmt.Errorf("decode upstream response: %w", err)
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return analyzeResponse{}, fmt.Errorf("upstream response must contain one JSON object")
	}
	return response, nil
}

// upstreamRequestFromAnalyze forwards only frozen contract fields and never
// passes a data URL prefix to an upstream provider.
func upstreamRequestFromAnalyze(request analyzeRequest) map[string]any {
	encoded := request.ImageBase64
	if strings.Contains(encoded, "data:") {
		encoded = ""
	}
	return map[string]any{
		"request_id":      request.RequestID,
		"session_id":      request.SessionID,
		"phase_id":        request.PhaseID,
		"drawing_id":      request.DrawingID,
		"revision":        request.Revision,
		"image_base64":    encoded,
		"context":         request.Context,
		"allowed_actions": request.AllowedActions,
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
