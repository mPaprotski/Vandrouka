package main

import (
	"context"
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Read-only check against an explicitly supplied local fixture catalog.
func TestCatalogCompatibility(t *testing.T) {
	dsn := os.Getenv("ADMIN_FIXTURE_DSN")
	if dsn == "" {
		t.Skip("set ADMIN_FIXTURE_DSN to check local fixtures")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	rows, err := db.Query(ctx, "SELECT id FROM places WHERE is_active AND city_id=(SELECT id FROM cities WHERE slug='minsk')")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		var raw []byte
		if err := db.QueryRow(ctx, readPlace, id).Scan(&raw); err != nil {
			t.Fatal(err)
		}
		var v record
		if err := json.Unmarshal(raw, &v); err != nil {
			t.Fatal(err)
		}
		cats := map[string]int64{}
		for _, c := range v.Categories {
			cats[c] = 1
		}
		if err := v.ValidateCatalog(cats, "minsk", time.Now(), false); err != nil {
			t.Errorf("%d: %v", id, err)
		}
		n++
	}
	if rows.Err() != nil {
		t.Fatal(rows.Err())
	}
	t.Logf("checked %d cards", n)
}
