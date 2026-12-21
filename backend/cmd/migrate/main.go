package main

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"os"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/yourname/vandrouka/backend/internal/config"
)

func main() {
	if err := run(); err != nil {
		slog.Error("migration failed", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	command := "up"
	if len(os.Args) > 1 {
		command = os.Args[1]
	}
	db, err := sql.Open("pgx", cfg.PostgresDSN)
	if err != nil {
		return err
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		return err
	}
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	if command == "offline-release" {
		return offlineRelease(ctx, db)
	}
	var args []string
	if len(os.Args) > 2 {
		args = os.Args[2:]
	}
	return goose.RunContext(ctx, command, db, "migrations", args...)
}

// Do not run older migrations or future releases on container restart.
func offlineRelease(ctx context.Context, db *sql.DB) error {
	lock, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer lock.Close()
	if _, err = lock.ExecContext(ctx, "SELECT pg_advisory_lock(694699447920)"); err != nil {
		return err
	}
	defer lock.ExecContext(context.Background(), "SELECT pg_advisory_unlock(694699447920)")
	var version int64
	if err = lock.QueryRowContext(ctx, "SELECT version_id FROM goose_db_version ORDER BY id DESC LIMIT 1").Scan(&version); err != nil {
		return err
	}
	if version < 26 || version > 34 {
		return fmt.Errorf("unexpected database version %d for offline release", version)
	}
	// Production and the quest branch share versions 1-25 and have different
	// version 26 migrations. Neither 27 nor 28 depends on quest_steps.
	var known bool
	if err = lock.QueryRowContext(ctx, `SELECT to_regclass('nearby_captures') IS NOT NULL OR EXISTS (
 SELECT 1 FROM pg_attribute WHERE attrelid='quest_steps'::regclass
 AND attname='custom_point' AND NOT attisdropped)`).Scan(&known); err != nil {
		return err
	}
	if !known {
		return fmt.Errorf("unrecognized schema at migration 26")
	}
	if err = goose.UpToContext(ctx, db, "migrations", 34); err != nil {
		return err
	}
	if _, err = lock.ExecContext(ctx, "SELECT r.route_key,p.client_upload_id,p.client_digest FROM saved_routes r,visit_photos p LIMIT 0"); err != nil {
		return err
	}
	if _, err = lock.ExecContext(ctx, "SELECT q.custom_point,c.id,v.captured_at FROM quest_steps q,nearby_captures c,visits v LIMIT 0"); err != nil {
		return err
	}
	slog.Info("offline and quest schema verified", "from", version, "version", 34)
	return nil
}
