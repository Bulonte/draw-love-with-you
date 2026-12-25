//go:build production

package server

import (
	"fmt"
	"io/fs"

	"draw-love-with-you/web"
)

// EmbeddedFrontend never substitutes files from the launch directory in a release.
func EmbeddedFrontend() (fs.FS, error) {
	frontend, err := fs.Sub(web.Dist, "dist")
	if err != nil {
		return nil, err
	}
	if !HasEmbeddedFrontend(frontend) {
		return nil, fmt.Errorf("web/dist/index.html is empty or a placeholder")
	}
	return frontend, nil
}
