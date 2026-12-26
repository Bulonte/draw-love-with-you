package server

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	defaultHost           = "127.0.0.1"
	defaultPort           = 0
	defaultMode           = ModeDemo
	defaultRequestTimeout = 8 * time.Second
	maxPort               = 65535
)

// Config contains the local server settings read from environment variables.
type Config struct {
	Host           string
	Port           int
	Mode           Mode
	RequestTimeout time.Duration
	Upstream       UpstreamConfig
}

// LoadConfig reads and validates local server settings.
func LoadConfig() (Config, error) {
	config := Config{
		Host:           defaultHost,
		Port:           defaultPort,
		Mode:           defaultMode,
		RequestTimeout: defaultRequestTimeout,
	}

	if host := strings.TrimSpace(os.Getenv("DRAW_LOVE_HOST")); host != "" {
		if host != "127.0.0.1" {
			return Config{}, fmt.Errorf("DRAW_LOVE_HOST must be 127.0.0.1")
		}
		config.Host = host
	}

	if rawPort := strings.TrimSpace(os.Getenv("DRAW_LOVE_PORT")); rawPort != "" {
		port, err := strconv.Atoi(rawPort)
		if err != nil || port < 0 || port > maxPort {
			return Config{}, fmt.Errorf("DRAW_LOVE_PORT must be between 0 and %d", maxPort)
		}
		config.Port = port
	}

	if rawMode := strings.TrimSpace(os.Getenv("DRAW_LOVE_MODE")); rawMode != "" {
		mode := Mode(rawMode)
		if mode != ModeDemo && mode != ModeLive {
			return Config{}, fmt.Errorf("DRAW_LOVE_MODE must be %q or %q", ModeDemo, ModeLive)
		}
		config.Mode = mode
	}

	if rawTimeout := strings.TrimSpace(os.Getenv("DRAW_LOVE_REQUEST_TIMEOUT")); rawTimeout != "" {
		timeout, err := time.ParseDuration(rawTimeout)
		if err != nil || timeout <= 0 {
			return Config{}, fmt.Errorf("DRAW_LOVE_REQUEST_TIMEOUT must be a positive duration")
		}
		config.RequestTimeout = timeout
	}

	config.Upstream = UpstreamConfig{
		Endpoint:     strings.TrimSpace(os.Getenv("DRAW_LOVE_UPSTREAM_ENDPOINT")),
		APIKey:       strings.TrimSpace(os.Getenv("DRAW_LOVE_UPSTREAM_API_KEY")),
		APIKeyHeader: strings.TrimSpace(os.Getenv("DRAW_LOVE_UPSTREAM_API_KEY_HEADER")),
		Model:        strings.TrimSpace(os.Getenv("DRAW_LOVE_UPSTREAM_MODEL")),
	}
	if err := config.Upstream.Validate(); err != nil {
		return Config{}, err
	}

	return config, nil
}
