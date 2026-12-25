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
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"draw-love-with-you/server"
)

func main() {
	config, err := server.LoadConfig()
	if err != nil {
		log.Fatalf("load configuration: %v", err)
	}

	listener, err := net.Listen("tcp", net.JoinHostPort(config.Host, fmt.Sprintf("%d", config.Port)))
	if err != nil {
		log.Fatalf("listen on %s:%d: %v", config.Host, config.Port, err)
	}

	var frontend fs.FS
	if _, err := os.Stat(filepath.Join("web", "dist", "index.html")); err == nil {
		frontend, err = fs.Sub(os.DirFS("."), filepath.ToSlash(filepath.Join("web", "dist")))
		if err != nil {
			log.Fatalf("open frontend assets: %v", err)
		}
	} else {
		log.Printf("frontend assets unavailable; serving API only: %v", err)
	}

	httpServer := &http.Server{
		Handler:           server.New(config, frontend).Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       config.RequestTimeout,
		WriteTimeout:      config.RequestTimeout,
		IdleTimeout:       60 * time.Second,
	}

	shutdownSignal := make(chan os.Signal, 1)
	signal.Notify(shutdownSignal, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-shutdownSignal
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(ctx); err != nil {
			log.Printf("shutdown server: %v", err)
		}
	}()

	log.Printf("local server listening at http://%s", listener.Addr())
	if err := httpServer.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("serve HTTP: %v", err)
	}
}
