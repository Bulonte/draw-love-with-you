package server

import (
	"os"
	"testing"
	"time"
)

func TestLoadConfigDefaultsToLoopbackDemo(t *testing.T) {
	clearConfigEnvironment(t)

	config, err := LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig() error = %v", err)
	}
	if config.Host != "127.0.0.1" {
		t.Fatalf("Host = %q, want 127.0.0.1", config.Host)
	}
	if config.Mode != ModeDemo {
		t.Fatalf("Mode = %q, want %q", config.Mode, ModeDemo)
	}
	if config.RequestTimeout != 8*time.Second {
		t.Fatalf("RequestTimeout = %s, want 8s", config.RequestTimeout)
	}
}

func TestLoadConfigRejectsNonLoopbackHost(t *testing.T) {
	clearConfigEnvironment(t)
	t.Setenv("DRAW_LOVE_HOST", "0.0.0.0")

	if _, err := LoadConfig(); err == nil {
		t.Fatal("LoadConfig() error = nil, want non-loopback host error")
	}
}

func TestLoadConfigRejectsInvalidMode(t *testing.T) {
	clearConfigEnvironment(t)
	t.Setenv("DRAW_LOVE_MODE", "automatic")

	if _, err := LoadConfig(); err == nil {
		t.Fatal("LoadConfig() error = nil, want invalid mode error")
	}
}

func clearConfigEnvironment(t *testing.T) {
	t.Helper()
	for _, key := range []string{
		"DRAW_LOVE_HOST", "DRAW_LOVE_PORT", "DRAW_LOVE_MODE", "DRAW_LOVE_REQUEST_TIMEOUT",
		"DRAW_LOVE_UPSTREAM_ENDPOINT", "DRAW_LOVE_UPSTREAM_API_KEY", "DRAW_LOVE_UPSTREAM_API_KEY_HEADER", "DRAW_LOVE_UPSTREAM_MODEL",
	} {
		if err := os.Unsetenv(key); err != nil {
			t.Fatalf("Unsetenv(%q) error = %v", key, err)
		}
	}
}
