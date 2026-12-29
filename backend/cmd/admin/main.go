// Command admin runs the private Minsk catalog editor on loopback.
package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed web
var files embed.FS

func main() {
	user, pass, dsn := os.Getenv("ADMIN_USER"), os.Getenv("ADMIN_PASSWORD"), os.Getenv("ADMIN_POSTGRES_DSN")
	if strings.TrimSpace(user) == "" || strings.Contains(user, ":") || len(strings.TrimSpace(pass)) < 16 || dsn == "" {
		log.Fatal("Set ADMIN_USER, ADMIN_PASSWORD (16+ characters) and ADMIN_POSTGRES_DSN")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		log.Fatal("Invalid database configuration")
	}
	remote := strings.HasSuffix(cfg.ConnConfig.Host, ".neon.tech")
	if remote {
		if os.Getenv("ADMIN_TARGET") != "production" || cfg.ConnConfig.TLSConfig == nil {
			log.Fatal("Neon requires explicit production target and TLS")
		}
		cfg.ConnConfig.TLSConfig.InsecureSkipVerify = false
		cfg.ConnConfig.TLSConfig.ServerName = cfg.ConnConfig.Host
		cfg.ConnConfig.Fallbacks = nil
		cfg.MaxConns = 4
	}
	db, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil || db.Ping(context.Background()) != nil {
		log.Fatal("Cannot connect to admin database")
	}
	defer db.Close()
	s := http.Server{Addr: "127.0.0.1:8091", Handler: handler(db, user, pass), ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second}
	log.Print("http://127.0.0.1:8091/")
	log.Fatal(s.ListenAndServe())
}

func handler(db *pgxpool.Pool, user, pass string) http.Handler {
	root, _ := fs.Sub(files, "web")
	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(root))
	mux.HandleFunc("GET /api/places", func(w http.ResponseWriter, r *http.Request) { catalog(db, w, r) })
	mux.HandleFunc("POST /api/places", func(w http.ResponseWriter, r *http.Request) { save(db, w, r) })
	mux.HandleFunc("GET /api/places/{id}", func(w http.ResponseWriter, r *http.Request) { detail(db, w, r) })
	mux.HandleFunc("PUT /api/places/{id}", func(w http.ResponseWriter, r *http.Request) { save(db, w, r) })
	mux.HandleFunc("DELETE /api/places/{id}", func(w http.ResponseWriter, r *http.Request) { setActive(db, w, r, false) })
	mux.HandleFunc("GET /api/places/trash", func(w http.ResponseWriter, r *http.Request) { trash(db, w, r) })
	mux.HandleFunc("POST /api/places/{id}/restore", func(w http.ResponseWriter, r *http.Request) { setActive(db, w, r, true) })
	mux.HandleFunc("DELETE /api/places/trash/{id}", func(w http.ResponseWriter, r *http.Request) { purge(db, w, r) })
	mux.HandleFunc("POST /api/categories", func(w http.ResponseWriter, r *http.Request) { saveCategory(db, w, r) })
	mux.HandleFunc("PUT /api/categories/{slug}", func(w http.ResponseWriter, r *http.Request) { saveCategory(db, w, r) })
	mux.HandleFunc("GET /api/categories/{slug}/usage", func(w http.ResponseWriter, r *http.Request) { categoryUsage(db, w, r) })
	mux.HandleFunc("DELETE /api/categories/{slug}", func(w http.ResponseWriter, r *http.Request) { deleteCategory(db, w, r) })
	protected := http.NewCrossOriginProtection().Handler(mux)
	expected := sha256.Sum256([]byte(user + ":" + pass))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; worker-src blob:; connect-src 'self' https://tile.openstreetmap.org; img-src blob: 'self' data: https://tile.openstreetmap.org; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		u, p, ok := r.BasicAuth()
		got := sha256.Sum256([]byte(u + ":" + p))
		if !ok || subtle.ConstantTimeCompare(got[:], expected[:]) != 1 {
			w.Header().Set("WWW-Authenticate", `Basic realm="Vandrouka", charset="UTF-8"`)
			http.Error(w, "Требуется вход", 401)
			return
		}
		protected.ServeHTTP(w, r)
	})
}

func failure(w http.ResponseWriter) {
	http.Error(w, "Ошибка каталога. Обновите карту перед повторной попыткой.", 500)
}

func catalog(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request) {
	var data []byte
	err := db.QueryRow(r.Context(), `SELECT json_build_object(
 'production',$1::boolean,
 'categories',coalesce((SELECT json_agg(json_build_object('slug',slug,'name',name,'color',color,'updated',updated_at) ORDER BY name) FROM categories),'[]'),
 'places',coalesce((SELECT json_agg(json_build_object('id',p.id,'name',p.name,'lat',lat,'lon',lon,
 'categories',ARRAY(SELECT cat.slug FROM place_categories pc JOIN categories cat ON cat.id=pc.category_id WHERE pc.place_id=p.id ORDER BY cat.slug)) ORDER BY p.id)
 FROM places p JOIN cities c ON c.id=p.city_id WHERE c.slug='minsk' AND p.is_active),'[]'))`, os.Getenv("ADMIN_TARGET") == "production").Scan(&data)
	if err != nil {
		failure(w)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}
