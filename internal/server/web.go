package server

import (
	"errors"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"strings"
)

// webApp serves the built single-page app. Paths that are not files get
// index.html, so links into the app work on reload; files under assets/
// have content hashes in their names and may be cached for good.
func webApp(dir string) (http.Handler, error) {
	root := os.DirFS(dir)
	if _, err := fs.Stat(root, "index.html"); err != nil {
		return nil, errors.New("server: the web directory has no index.html; build the web app first")
	}
	files := http.FileServerFS(root)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if info, err := fs.Stat(root, name); err != nil || info.IsDir() || name == "index.html" {
			if strings.HasPrefix(name, "assets/") {
				http.NotFound(w, r) // a missing asset is a real 404, not a page
				return
			}
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFileFS(w, r, root, "index.html")
			return
		}
		if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		files.ServeHTTP(w, r)
	}), nil
}

// securityHeaders sets the headers every page and response of the site
// carries. The content security policy allows scripts only from the site
// itself, and connections only back to it (including its WebSocket).
func securityHeaders(public *url.URL, next http.Handler) http.Handler {
	ws := "ws://" + public.Host
	if public.Scheme == "https" {
		ws = "wss://" + public.Host
	}
	csp := strings.Join([]string{
		"default-src 'self'",
		"script-src 'self'",
		// The editor generates its element styles from the format rules.
		"style-src 'self' 'unsafe-inline'",
		// Storyboard images are fetched with the session and shown from blob: URLs.
		"img-src 'self' data: blob:",
		"connect-src 'self' " + ws,
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self'",
		"frame-ancestors 'none'",
	}, "; ")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		if public.Scheme == "https" {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		next.ServeHTTP(w, r)
	})
}
