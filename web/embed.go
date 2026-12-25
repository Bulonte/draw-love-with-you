//go:build production

// Package web embeds the Vite output directly from its build directory.
package web

import "embed"

//go:embed dist/index.html dist/assets
var Dist embed.FS
