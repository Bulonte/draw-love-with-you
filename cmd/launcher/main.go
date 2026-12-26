package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"draw-love-with-you/server"
)

func openBrowser(url string) error {
	var command *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		command = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		command = exec.Command("open", url)
	default:
		command = exec.Command("xdg-open", url)
	}
	if err := command.Start(); err != nil {
		return err
	}
	go func() {
		if err := command.Wait(); err != nil {
			log.Printf("browser command: %v", err)
		}
	}()
	return nil
}

func selectFrontend(embedded, disk fs.FS) fs.FS {
	for _, candidate := range []fs.FS{embedded, disk} {
		if server.HasEmbeddedFrontend(candidate) {
			return candidate
		}
	}
	return nil
}

func main() {
	config, err := server.LoadConfig()
	if err != nil {
		log.Fatalf("load configuration: %v", err)
	}

	listener, err := net.Listen("tcp", net.JoinHostPort(config.Host, fmt.Sprintf("%d", config.Port)))
	if err != nil {
		log.Fatalf("listen on %s:%d: %v", config.Host, config.Port, err)
	}

	frontend, err := server.EmbeddedFrontend()
	if err != nil {
		log.Fatalf("open embedded frontend assets: %v", err)
	}
	frontend = selectFrontend(frontend, os.DirFS(filepath.Join("web", "dist")))
	if frontend == nil {
		log.Print("no usable web/dist/index.html; serving API only")
	}

	writeTimeout := config.RequestTimeout
	if config.DrawingPlanTimeout > writeTimeout {
		writeTimeout = config.DrawingPlanTimeout
	}
	httpServer := &http.Server{
		Handler:           server.New(config, frontend).Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       config.RequestTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       60 * time.Second,
	}

	shutdownSignal := make(chan os.Signal, 1)
	signal.Notify(shutdownSignal, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(shutdownSignal)

	serverURL := "http://" + listener.Addr().String()
	log.Printf("local server listening at %s", serverURL)
	serveErr := make(chan error, 1)
	go func() {
		serveErr <- httpServer.Serve(listener)
	}()
	if frontend != nil {
		if err := openBrowser(serverURL); err != nil {
			log.Printf("open browser: %v", err)
		}
	}
	select {
	case <-shutdownSignal:
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(ctx); err != nil {
			log.Printf("shutdown server: %v", err)
		}
	case err := <-serveErr:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("serve HTTP: %v", err)
		}
	}
}
