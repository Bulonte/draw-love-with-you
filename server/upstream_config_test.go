package server

import (
	"testing"
)

func TestLoadConfigUpstreamBoundary(t *testing.T) {
	tests := []struct {
		name    string
		env     map[string]string
		wantErr bool
		ready   bool
	}{
		{name: "unset upstream", env: map[string]string{}, wantErr: false, ready: false},
		{name: "endpoint without key", env: map[string]string{"DRAW_LOVE_UPSTREAM_ENDPOINT": "https://api.example.test/v1"}, wantErr: true},
		{name: "key without endpoint", env: map[string]string{"DRAW_LOVE_UPSTREAM_API_KEY": "sk-test-not-real"}, wantErr: true},
		{name: "plaintext http endpoint", env: map[string]string{
			"DRAW_LOVE_UPSTREAM_ENDPOINT": "http://api.example.test/v1",
			"DRAW_LOVE_UPSTREAM_API_KEY":  "sk-test-not-real",
		}, wantErr: true},
		{name: "endpoint with embedded credentials", env: map[string]string{
			"DRAW_LOVE_UPSTREAM_ENDPOINT": "https://user:pass@api.example.test/v1",
			"DRAW_LOVE_UPSTREAM_API_KEY":  "sk-test-not-real",
		}, wantErr: true},
		{name: "invalid key header", env: map[string]string{
			"DRAW_LOVE_UPSTREAM_ENDPOINT":       "https://api.example.test/v1",
			"DRAW_LOVE_UPSTREAM_API_KEY":        "sk-test-not-real",
			"DRAW_LOVE_UPSTREAM_API_KEY_HEADER": "Bad Header:Name",
		}, wantErr: true},
		{name: "configured without real connection", env: map[string]string{
			"DRAW_LOVE_UPSTREAM_ENDPOINT": "https://api.example.test/v1",
			"DRAW_LOVE_UPSTREAM_API_KEY":  "sk-test-not-real",
		}, wantErr: false, ready: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			clearConfigEnvironment(t)
			for key, value := range test.env {
				t.Setenv(key, value)
			}
			config, err := LoadConfig()
			if test.wantErr {
				if err == nil {
					t.Fatal("LoadConfig() error = nil, want validation error")
				}
				return
			}
			if err != nil {
				t.Fatalf("LoadConfig() error = %v", err)
			}
			if config.Upstream.ready() != test.ready {
				t.Fatalf("Upstream.ready() = %v, want %v", config.Upstream.ready(), test.ready)
			}
			if test.ready && config.RequestTimeout != defaultRequestTimeout {
				t.Fatalf("RequestTimeout = %s, want %s", config.RequestTimeout, defaultRequestTimeout)
			}
		})
	}
}
