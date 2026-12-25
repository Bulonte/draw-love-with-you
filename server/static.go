package server

import (
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

const indexFile = "index.html"

// HasEmbeddedFrontend applies the same entry check to embedded and disk assets.
func HasEmbeddedFrontend(filesystem fs.FS) bool {
	content, err := fs.ReadFile(filesystem, indexFile)
	return err == nil && strings.TrimSpace(string(content)) != "" &&
		!strings.Contains(strings.ToLower(string(content)), "data-draw-love-placeholder")
}

// StaticHandler serves a frontend filesystem rooted at its index.html.
// A nil filesystem is allowed and leaves the API-only server operational.
func StaticHandler(filesystem fs.FS) http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if filesystem == nil {
			http.NotFound(writer, request)
			return
		}

		if request.URL.Path != "/" && !strings.HasPrefix(request.URL.Path, "/assets/") {
			http.NotFound(writer, request)
			return
		}
		name, ok := staticFileName(request.URL.Path)
		if !ok {
			http.NotFound(writer, request)
			return
		}
		if name == "." {
			name = indexFile
		}

		file, err := filesystem.Open(name)
		if err != nil {
			http.NotFound(writer, request)
			return
		}
		defer file.Close()

		info, err := file.Stat()
		if err != nil || info.IsDir() {
			http.NotFound(writer, request)
			return
		}
		content, err := io.ReadAll(file)
		if err != nil {
			http.NotFound(writer, request)
			return
		}

		setStaticHeaders(writer, name, content)
		writer.WriteHeader(http.StatusOK)
		_, _ = writer.Write(content)
	})
}

func staticFileName(requestPath string) (string, bool) {
	if requestPath == "" || requestPath[0] != '/' || strings.Contains(requestPath, "\\") {
		return "", false
	}
	cleaned := path.Clean(strings.TrimPrefix(requestPath, "/"))
	if cleaned == "." {
		return ".", true
	}
	if cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", false
	}
	return cleaned, true
}

func setStaticHeaders(writer http.ResponseWriter, name string, content []byte) {
	contentType := mime.TypeByExtension(path.Ext(name))
	if strings.EqualFold(path.Ext(name), ".js") && strings.HasPrefix(contentType, "text/javascript") {
		contentType = "application/javascript"
	}
	if contentType == "" {
		contentType = http.DetectContentType(content)
	}
	writer.Header().Set("Content-Type", contentType)
	if name == indexFile {
		writer.Header().Set("Cache-Control", "no-cache")
		return
	}
	if hasHashedAssetName(name) {
		writer.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		return
	}
	writer.Header().Set("Cache-Control", "no-cache")
}

func hasHashedAssetName(name string) bool {
	if !strings.HasPrefix(name, "assets/") {
		return false
	}
	base := path.Base(name)
	stem := strings.TrimSuffix(base, path.Ext(base))
	separator := strings.LastIndexAny(stem, ".-")
	if separator < 0 || len(stem)-separator-1 < 8 {
		return false
	}
	for _, character := range stem[separator+1:] {
		if !(character >= '0' && character <= '9') && !(character >= 'a' && character <= 'f') {
			return false
		}
	}
	return true
}
