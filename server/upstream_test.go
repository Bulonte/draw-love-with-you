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
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"request_id":"req-102","phase_id":"CO_CREATION","drawing_id":"drawing-17","revision":1,"mode":"live","drawing_candidates":[{"label":"fish","confidence":0.62}],"possible_intents":["playful_object"],"suggested_action":"TRY_USE_DRAWING","target_drawing_id":"drawing-17","target_point":{"x":0.5,"y":0.5},"duration_ms":1200,"emotion":"curious","uncertainty":"medium","fallback":false}`))
		}, false},
		{"http 500", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(500)
			_, _ = w.Write([]byte("private stack " + secret))
		}, true},
		{"error json", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"error":{"message":"private ` + secret + `"}}`))
		}, true},
		{"multiple json", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"request_id":"req-102"}{"request_id":"req-103"}`))
		}, true},
		{"timeout", func(w http.ResponseWriter, _ *http.Request) { time.Sleep(2 * timeout) }, true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var calls int
			var mu sync.Mutex
			var gotKey string
			var gotBody analyzeRequest
			upstreamServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				mu.Lock()
				calls++
				gotKey = r.Header.Get("X-Test-Key")
				raw, err := io.ReadAll(r.Body)
				if err == nil {
					_ = json.Unmarshal(raw, &gotBody)
				}
				mu.Unlock()
				test.handler(w, r)
			}))
			defer upstreamServer.Close()
			config := UpstreamConfig{Endpoint: upstreamServer.URL, APIKey: secret, APIKeyHeader: "X-Test-Key", Client: upstreamServer.Client()}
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
			gotCalls, key, forwarded := calls, gotKey, gotBody
			mu.Unlock()
			if gotCalls != 1 || key != secret {
				t.Fatalf("calls=%d credential forwarded=%t", gotCalls, key == secret)
			}
			if forwarded.RequestID != sent.RequestID || forwarded.PhaseID != sent.PhaseID || forwarded.DrawingID != sent.DrawingID || forwarded.Revision != sent.Revision {
				t.Fatalf("forwarded identity = %+v", forwarded)
			}
			if strings.Contains(forwarded.ImageBase64, "data:") {
				t.Fatal("data URL forwarded")
			}
			if _, err := base64.StdEncoding.DecodeString(forwarded.ImageBase64); err != nil {
				t.Fatal(err)
			}
			if strings.Contains(response.Body.String(), secret) || strings.Contains(response.Body.String(), "private") {
				t.Fatalf("response leaked upstream detail: %s", response.Body.String())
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
