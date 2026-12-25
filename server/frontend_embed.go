//go:build !production

package server

import (
	"embed"
	"io/fs"
)

//go:embed frontend-placeholder
var embeddedFrontend embed.FS

// EmbeddedFrontend returns the checked-in placeholder frontend.
func EmbeddedFrontend() (fs.FS, error) {
	return fs.Sub(embeddedFrontend, "frontend-placeholder")
}
