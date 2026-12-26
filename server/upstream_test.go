package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeUpstream is a controllable test double implementing UpstreamClient.
type fakeUpstream struct {
	mu        sync.Mutex
	calls     int
	responses func(call int, ctx context.Context, request analyzeRequest) (analyzeResponse, error)
}

func (fake *fakeUpstream) Analyze(ctx context.Context, request analyzeRequest) (analyzeResponse, error) {
	fake.mu.Lock()
	fake.calls++
	call := fake.calls
	fake.mu.Unlock()
	if fake.responses == nil {
		return analyzeResponse{}, errors.New("fake upstream has no response configured")
	}
	return fake.responses(call, ctx, request)
}

func (fake *fakeUpstream) callCount() int {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	return fake.calls
}

func assertSafeFallback(t *testing.T, body []byte, wantAction string) analyzeResponse {
	t.Helper()
	var result analyzeResponse
	if err := json.Unmarshal(body, &result); err != nil {
		t.Fatalf("decode response: %v; body=%s", err, body)
	}
	if err := validateAnalyzeResponse(analyzeRequest{RequestID: result.RequestID, PhaseID: result.PhaseID, DrawingID: result.DrawingID, Revision: result.Revision, AllowedActions: []string{wantAction}}, result); err != nil {
		t.Fatalf("fallback response violates contract: %v; body=%s", err, body)
	}
	if !result.Fallback || result.Mode != ModeLive || result.SuggestedAction != wantAction {
		t.Fatalf("fallback = %+v, want mode=live fallback=true action=%q", result, wantAction)
	}
	return result
}

func TestLiveUpstreamValidResponseIsReturned(t *testing.T) {
	upstream := &fakeUpstream{responses: func(_ int, _ context.Context, request analyzeRequest) (analyzeResponse, error) {
		return analyzeResponse{RequestID: request.RequestID, PhaseID: request.PhaseID, DrawingID: request.DrawingID, Revision: request.Revision, Mode: ModeLive, DrawingCandidates: []drawingCandidate{{Label: "fish", Confidence: 0.62}}, PossibleIntents: []string{"playful_object"}, SuggestedAction: "TRY_USE_DRAWING", TargetDrawingID: request.DrawingID, TargetPoint: targetPoint{X: 0.5, Y: 0.5}, DurationMS: 1200, Emotion: "curious", Uncertainty: "medium"}, nil
	}}
	server := New(Config{Mode: ModeLive})
	server.SetUpstream(upstream)
	health := httptest.NewRecorder()
	server.Handler().ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	var healthPayload healthResponse
	if err := json.Unmarshal(health.Body.Bytes(), &healthPayload); err != nil {
		t.Fatal(err)
	}
	if healthPayload.Mode != ModeLive || !healthPayload.AIAvailable {
		t.Fatalf("health = %+v, want live available", healthPayload)
	}
	response := postAnalyze(server, testAnalyzeRequest(t, "GIFT_MISUNDERSTANDING", 2))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d; body=%s", response.Code, response.Body.String())
	}
	var result analyzeResponse
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Fallback || result.Mode != ModeLive || result.SuggestedAction != "TRY_USE_DRAWING" {
		t.Fatalf("unexpected live response: %+v", result)
	}
	if upstream.callCount() != 1 {
		t.Fatalf("upstream calls = %d, want 1", upstream.callCount())
	}
}

func TestLiveUpstreamErrorsAndInvalidResponsesFallBackWithoutRetry(t *testing.T) {
	secret := "sk-test-DO-NOT-LEAK-9f8e7d"
	tests := []struct {
		name       string
		upstreamFn func(int, context.Context, analyzeRequest) (analyzeResponse, error)
	}{
		{"timeout", func(_ int, _ context.Context, _ analyzeRequest) (analyzeResponse, error) {
			return analyzeResponse{}, context.DeadlineExceeded
		}},
		{"network error", func(_ int, _ context.Context, _ analyzeRequest) (analyzeResponse, error) {
			return analyzeResponse{}, errors.New(secret + " upstream stack trace")
		}},
		{"wrong request id", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.RequestID = "req-999"
			return v, nil
		}},
		{"wrong phase", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.PhaseID = "ENDING"
			return v, nil
		}},
		{"wrong revision", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.Revision++
			return v, nil
		}},
		{"wrong target", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.TargetDrawingID = "drawing-999"
			return v, nil
		}},
		{"unrequested action", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.SuggestedAction = "PUSH_DRAWING_TO_PLAYER"
			return v, nil
		}},
		{"invalid action", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.SuggestedAction = "RUN_ARBITRARY_CODE"
			return v, nil
		}},
		{"too many candidates", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.DrawingCandidates = []drawingCandidate{{"a", .5}, {"b", .5}, {"c", .5}, {"d", .5}}
			return v, nil
		}},
		{"invalid confidence", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.DrawingCandidates[0].Confidence = 1.5
			return v, nil
		}},
		{"too many intents", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.PossibleIntents = []string{"a", "b", "c", "d", "e", "f"}
			return v, nil
		}},
		{"bad point", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.TargetPoint.X = 1.2
			return v, nil
		}},
		{"bad duration", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.DurationMS = 5001
			return v, nil
		}},
		{"bad emotion", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.Emotion = "ecstatic"
			return v, nil
		}},
		{"bad uncertainty", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.Uncertainty = "certain"
			return v, nil
		}},
		{"bad mode", func(_ int, _ context.Context, r analyzeRequest) (analyzeResponse, error) {
			v := demoAnalyzeResponse(r)
			v.Mode = "other"
			return v, nil
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			upstream := &fakeUpstream{responses: test.upstreamFn}
			server := New(Config{Mode: ModeLive})
			server.SetUpstream(upstream)
			response := postAnalyze(server, testAnalyzeRequest(t, "CO_CREATION", 1))
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d", response.Code)
			}
			body := response.Body.Bytes()
			if strings.Contains(string(body), secret) || strings.Contains(string(body), "UPSTREAM_") || strings.Contains(string(body), "stack trace") {
				t.Fatalf("leaked upstream detail: %s", body)
			}
			result := assertSafeFallback(t, body, "LOOK_AT_DRAWING")
			if result.RequestID != "req-102" || result.PhaseID != "CO_CREATION" || result.DrawingID != "drawing-17" || result.Revision != 1 {
				t.Fatalf("fallback identity = %+v", result)
			}
			if upstream.callCount() != 1 {
				t.Fatalf("calls = %d, want 1", upstream.callCount())
			}
		})
	}
}

func TestLiveUpstreamTimeoutIsBoundedByRequestTimeout(t *testing.T) {
	block := make(chan struct{})
	upstream := &fakeUpstream{responses: func(_ int, _ context.Context, _ analyzeRequest) (analyzeResponse, error) {
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		select {
		case <-block:
			return analyzeResponse{}, nil
		case <-ctx.Done():
			return analyzeResponse{}, ctx.Err()
		}
	}}
	defer close(block)
	server := New(Config{Mode: ModeLive, RequestTimeout: 50 * time.Millisecond})
	server.SetUpstream(upstream)
	request := httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(testAnalyzeRequest(t, "CO_CREATION", 1)))
	request.Header.Set("Content-Type", "application/json")
	callCtx, cancel := context.WithTimeout(request.Context(), 50*time.Millisecond)
	defer cancel()
	start := time.Now()
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request.WithContext(callCtx))
	if response.Code != http.StatusOK || time.Since(start) > time.Second {
		t.Fatalf("timeout did not fall back promptly: status=%d", response.Code)
	}
	assertSafeFallback(t, response.Body.Bytes(), "LOOK_AT_DRAWING")
	if upstream.callCount() != 1 {
		t.Fatalf("calls = %d, want 1", upstream.callCount())
	}
}

func TestLiveUpstreamAddsBearerSchemeForAuthorizationHeader(t *testing.T) {
	const secret = "local-test-key"
	upstreamServer := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.Header.Get("Authorization") != "Bearer "+secret {
			writer.WriteHeader(http.StatusUnauthorized)
			return
		}
		response := demoAnalyzeResponse(analyzeRequest{RequestID: "req-102", PhaseID: "CO_CREATION", DrawingID: "drawing-17", Revision: 1, AllowedActions: []string{"LOOK_AT_DRAWING"}})
		response.Mode = ModeLive
		response.SuggestedAction = "LOOK_AT_DRAWING"
		encoded, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": string(mustJSON(response))}}}})
		writer.Header().Set("Content-Type", "application/json")
		_, _ = writer.Write(encoded)
	}))
	defer upstreamServer.Close()
	config := UpstreamConfig{Endpoint: upstreamServer.URL, APIKey: secret, Model: "vision-model", Client: upstreamServer.Client()}
	request := analyzeRequest{RequestID: "req-102", SessionID: "run-001", PhaseID: "CO_CREATION", DrawingID: "drawing-17", Revision: 1, Owner: "player", ImageBase64: "iVBORw0KGgo=", Context: analyzeContext{CharacterState: "curious"}, AllowedActions: []string{"LOOK_AT_DRAWING"}}
	_, err := newJSONUpstreamClient(config, time.Second).Analyze(context.Background(), request)
	if err != nil {
		t.Fatalf("Analyze() with Bearer authorization: %v", err)
	}
}

func TestLiveUpstreamHTTPTransportSingleAttemptAndStrictResponse(t *testing.T) {
	secret := "sk-secret-DO-NOT-SEND"
	const timeout = 60 * time.Millisecond
	tests := []struct {
		name         string
		handler      http.HandlerFunc
		wantFallback bool
	}{
		{"valid json", func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("X-Test-Key") != secret {
				w.WriteHeader(401)
				return
			}
			var upstreamRequest map[string]any
			if err := json.NewDecoder(r.Body).Decode(&upstreamRequest); err != nil || upstreamRequest["model"] != "vision-model" {
				w.WriteHeader(400)
				return
			}
			messages, ok := upstreamRequest["messages"].([]any)
			if !ok || len(messages) != 2 {
				w.WriteHeader(400)
				return
			}
			userMessage, ok := messages[1].(map[string]any)
			if !ok {
				w.WriteHeader(400)
				return
			}
			content, contentOK := userMessage["content"].([]any)
			if !contentOK || len(content) != 2 {
				w.WriteHeader(400)
				return
			}
			imageBlock, imageOK := content[1].(map[string]any)
			if !imageOK {
				w.WriteHeader(400)
				return
			}
			imageURL, urlOK := imageBlock["image_url"].(map[string]any)
			if !urlOK {
				w.WriteHeader(400)
				return
			}
			url, urlIsString := imageURL["url"].(string)
			if !urlIsString || !strings.HasPrefix(url, "data:image/png;base64,") {
				w.WriteHeader(400)
				return
			}
			contractResponse := demoAnalyzeResponse(analyzeRequest{RequestID: "req-102", PhaseID: "CO_CREATION", DrawingID: "drawing-17", Revision: 1, AllowedActions: []string{"TRY_USE_DRAWING"}})
			contractResponse.Mode = ModeLive
			contractJSON, _ := json.Marshal(contractResponse)
			encoded, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": string(contractJSON)}}}})
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(encoded)
		}, false},
		{"plain contract response rejected", func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"request_id":"req-102","phase_id":"CO_CREATION","drawing_id":"drawing-17","revision":1}`))
		}, true},
		{"multiple json", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"request_id\":\"req-102\"}{\"request_id\":\"req-103\"}"}}]}`))
		}, true},
		{"http 500", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(500)
			_, _ = w.Write([]byte("private stack " + secret))
		}, true},
		{"error json", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"error":{"message":"private ` + secret + `"}}`))
		}, true},
		{"timeout", func(w http.ResponseWriter, _ *http.Request) { time.Sleep(2 * timeout) }, true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var calls int
			var mu sync.Mutex
			var gotKey string
			var gotModel, gotImageURL string
			upstreamServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				bodyBytes, _ := io.ReadAll(r.Body)
				r.Body = io.NopCloser(strings.NewReader(string(bodyBytes)))
				test.handler(w, r)
				var body map[string]any
				_ = json.Unmarshal(bodyBytes, &body)
				var localModel, localImageURL string
				messages, _ := body["messages"].([]any)
				if len(messages) > 1 {
					user, _ := messages[1].(map[string]any)
					content, _ := user["content"].([]any)
					if len(content) > 1 {
						image, _ := content[1].(map[string]any)
						imageURL, _ := image["image_url"].(map[string]any)
						localImageURL, _ = imageURL["url"].(string)
					}
				}
				localModel, _ = body["model"].(string)
				mu.Lock()
				calls++
				gotKey = r.Header.Get("X-Test-Key")
				gotModel, gotImageURL = localModel, localImageURL
				mu.Unlock()
			}))
			defer upstreamServer.Close()
			config := UpstreamConfig{Endpoint: upstreamServer.URL, APIKey: secret, APIKeyHeader: "X-Test-Key", Model: "vision-model", Client: upstreamServer.Client()}
			if err := config.Validate(); err != nil {
				t.Fatal(err)
			}
			server := New(Config{Mode: ModeLive, RequestTimeout: timeout, Upstream: config})
			var sent analyzeRequest
			raw := testAnalyzeRequest(t, "CO_CREATION", 1)
			if err := json.Unmarshal([]byte(raw), &sent); err != nil {
				t.Fatal(err)
			}
			response := postAnalyze(server, raw)
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d", response.Code)
			}
			mu.Lock()
			gotCalls, key, model, imageURL := calls, gotKey, gotModel, gotImageURL
			mu.Unlock()
			if test.name == "timeout" && gotCalls == 0 {
				return
			}
			if gotCalls != 1 || key != secret {
				t.Fatalf("calls=%d credential forwarded=%t", gotCalls, key == secret)
			}
			if model != "vision-model" || !strings.HasPrefix(imageURL, "data:image/png;base64,") {
				t.Fatalf("forwarded model/image = %q / %q", model, imageURL[:min(len(imageURL), 32)])
			}
			if _, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(imageURL, "data:image/png;base64,")); err != nil {
				t.Fatal(err)
			}
			if strings.Contains(response.Body.String(), secret) || strings.Contains(response.Body.String(), "private") {
				t.Fatalf("response leaked upstream detail: %s", response.Body.String())
			}
			if test.name == "valid json" && test.wantFallback {
				t.Fatalf("valid mock unexpectedly fell back: %s", response.Body.String())
			}
			if test.wantFallback {
				assertSafeFallback(t, response.Body.Bytes(), "LOOK_AT_DRAWING")
			} else {
				var result analyzeResponse
				if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
					t.Fatal(err)
				}
				if result.Fallback || result.Mode != ModeLive || result.SuggestedAction != "TRY_USE_DRAWING" {
					t.Fatalf("invalid live response: %+v", result)
				}
			}
		})
	}
}
