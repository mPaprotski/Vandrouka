package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Include archived places so that a restored card still has its categories.
const usageSQL = `SELECT id,updated_at,ARRAY(SELECT place_id FROM place_categories
 WHERE category_id=categories.id ORDER BY place_id) FROM categories WHERE slug=$1`

type categoryRemoval struct {
	Slug        string    `json:"slug"`
	Updated     time.Time `json:"updated"`
	Places      []int64   `json:"places"`
	Replacement string    `json:"replacement"`
}

func categoryUsage(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request) {
	var id int64
	v := categoryRemoval{Slug: r.PathValue("slug")}
	err := db.QueryRow(r.Context(), usageSQL, v.Slug).Scan(&id, &v.Updated, &v.Places)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		failure(w)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func deleteCategory(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Admin-Request") != "1" {
		http.Error(w, "Недопустимый запрос", 403)
		return
	}
	var v categoryRemoval
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 131072))
	dec.DisallowUnknownFields()
	if dec.Decode(&v) != nil || dec.Decode(new(any)) != io.EOF || v.Slug != r.PathValue("slug") || v.Updated.IsZero() || v.Places == nil {
		http.Error(w, "Проверьте данные категории", 400)
		return
	}
	if v.Replacement == v.Slug || (len(v.Places) > 0) != (v.Replacement != "") {
		http.Error(w, "Выберите другую категорию для переноса", 400)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	tx, err := db.Begin(ctx)
	if err != nil {
		failure(w)
		return
	}
	defer tx.Rollback(ctx)
	// Freeze membership only for the short transaction after confirmation.
	if _, err = tx.Exec(ctx, "LOCK TABLE places, categories, place_categories IN SHARE ROW EXCLUSIVE MODE"); err != nil {
		failure(w)
		return
	}
	var id int64
	var updated time.Time
	var linked []int64
	err = tx.QueryRow(ctx, usageSQL, v.Slug).Scan(&id, &updated, &linked)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && (!updated.Equal(v.Updated) || !slices.Equal(linked, v.Places))) {
		http.Error(w, "Категория или её точки изменились. Обновите страницу.", 409)
		return
	}
	if err != nil {
		failure(w)
		return
	}
	var changes []byte
	if len(linked) > 0 {
		var to int64
		err = tx.QueryRow(ctx, "SELECT id FROM categories WHERE slug=$1", v.Replacement).Scan(&to)
		if errors.Is(err, pgx.ErrNoRows) {
			http.Error(w, "Категория для переноса больше недоступна", 409)
			return
		}
		if err != nil {
			failure(w)
			return
		}
		_, err = tx.Exec(ctx, `INSERT INTO place_categories(place_id,category_id)
 SELECT place_id,$2 FROM place_categories WHERE category_id=$1 ON CONFLICT DO NOTHING`, id, to)
		if err != nil {
			failure(w)
			return
		}
		err = tx.QueryRow(ctx, `WITH previous AS MATERIALIZED (
 SELECT id,updated_at FROM places WHERE id=ANY($1::bigint[])),
 changed AS (UPDATE places p SET updated_at=clock_timestamp() FROM previous old
 WHERE p.id=old.id RETURNING p.id,old.updated_at AS before,p.updated_at AS after)
 SELECT json_agg(changed) FROM changed`, linked).Scan(&changes)
		if err != nil {
			failure(w)
			return
		}
	} else {
		changes = []byte("[]")
	}
	// The foreign key cascades only the old category's join rows.
	if _, err = tx.Exec(ctx, "DELETE FROM categories WHERE id=$1", id); err != nil || tx.Commit(ctx) != nil {
		failure(w)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(changes)
}
