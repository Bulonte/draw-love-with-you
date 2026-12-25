//go:build !production

package server

import (
	"testing"
	"testing/fstest"
)

func TestEmbeddedFrontendIsUnavailablePlaceholderByDefault(t *testing.T) {
	frontend, err := EmbeddedFrontend()
	if err != nil {
		t.Fatalf("EmbeddedFrontend() error = %v", err)
	}
	if HasEmbeddedFrontend(frontend) {
		t.Fatal("default build reported placeholder as a playable frontend")
	}
}

func TestHasEmbeddedFrontendRequiresBuiltIndex(t *testing.T) {
	if !HasEmbeddedFrontend(fstest.MapFS{"index.html": {Data: []byte("<html>app</html>")}}) {
		t.Fatal("built index.html was not recognized")
	}
	if HasEmbeddedFrontend(fstest.MapFS{}) {
		t.Fatal("missing index.html was reported as available")
	}
	if HasEmbeddedFrontend(fstest.MapFS{"index.html": {Data: []byte(`<meta name="data-draw-love-placeholder" content="true">`)}}) {
		t.Fatal("placeholder index was reported as a built application")
	}
}
