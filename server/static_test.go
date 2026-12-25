package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestStaticHandlerServesIndexAndAssets(t *testing.T) {
	handler := StaticHandler(fstest.MapFS{
		"index.html":                 {Data: []byte("<html>home</html>")},
		"assets/app-abcdef123456.js": {Data: []byte("console.log('ok')")},
		"assets/app.js":              {Data: []byte("console.log('plain')")},
	})

	tests := []struct {
		name          string
		path          string
		wantBody      string
		wantCache     string
		wantMediaType string
	}{
		{name: "root", path: "/", wantBody: "<html>home</html>", wantCache: "no-cache", wantMediaType: "text/html"},
		{name: "hashed asset", path: "/assets/app-abcdef123456.js", wantBody: "console.log('ok')", wantCache: "public, max-age=31536000, immutable", wantMediaType: "application/javascript"},
		{name: "plain asset", path: "/assets/app.js", wantBody: "console.log('plain')", wantCache: "no-cache", wantMediaType: "application/javascript"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d", response.Code, http.StatusOK)
			}
			if response.Body.String() != test.wantBody {
				t.Fatalf("body = %q, want %q", response.Body.String(), test.wantBody)
			}
			if got := response.Header().Get("Cache-Control"); got != test.wantCache {
				t.Fatalf("Cache-Control = %q, want %q", got, test.wantCache)
			}
			if got := response.Header().Get("Content-Type"); !strings.HasPrefix(got, test.wantMediaType) {
				t.Fatalf("Content-Type = %q, want prefix %q", got, test.wantMediaType)
			}
		})
	}
}

func TestStaticHandlerRejectsMissingAndUnsafePaths(t *testing.T) {
	handler := StaticHandler(fstest.MapFS{"index.html": {Data: []byte("home")}})
	for _, requestPath := range []string{"/missing.js", "/../secret", "/%2e%2e/secret", "/..\\secret"} {
		t.Run(requestPath, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, requestPath, nil))
			if response.Code != http.StatusNotFound {
				t.Fatalf("status = %d, want %d", response.Code, http.StatusNotFound)
			}
		})
	}
}

func TestStaticHandlerWithoutFilesystemReturnsNotFound(t *testing.T) {
	response := httptest.NewRecorder()
	StaticHandler(nil).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/", nil))
	if response.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", response.Code, http.StatusNotFound)
	}
}
