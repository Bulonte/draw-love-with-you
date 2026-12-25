//go:build production

package server

import (
	"net/http/httptest"
	"testing"
)

func TestProductionEntry(t *testing.T) {
	frontend, err := EmbeddedFrontend()
	if err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(Config{Mode: ModeDemo}, frontend).Handler().ServeHTTP(response, httptest.NewRequest("GET", "/", nil))
	if response.Code != 200 || response.Body.Len() == 0 {
		t.Fatalf("embedded entry: status=%d bytes=%d", response.Code, response.Body.Len())
	}
}
