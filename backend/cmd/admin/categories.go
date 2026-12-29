package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var categoryColor = regexp.MustCompile("^#[a-fA-F0-9]{6}$")

type category struct {
	Slug    string    `json:"slug"`
	Name    string    `json:"name"`
	Color   string    `json:"color"`
	Updated time.Time `json:"updated"`
}

func saveCategory(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Admin-Request") != "1" {
		http.Error(w, "Недопустимый запрос", 403)
		return
	}
	var c category
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	create := r.Method == http.MethodPost
	if dec.Decode(&c) != nil || dec.Decode(new(any)) != io.EOF || c.Slug != r.PathValue("slug") || create != c.Updated.IsZero() {
		http.Error(w, "Неверный формат категории", 400)
		return
	}
	c.Name = strings.Join(strings.Fields(c.Name), " ")
	c.Color = strings.ToLower(c.Color)
	if c.Name == "" || len([]rune(c.Name)) > 200 || strings.ContainsRune(c.Name, 0) || !categoryColor.MatchString(c.Color) {
		http.Error(w, "Укажите название до 200 символов и цвет в формате #RRGGBB", 400)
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
	// Serialize name checks and writes. EqualFold handles Cyrillic even with a C database locale.
	if _, err = tx.Exec(ctx, "LOCK TABLE categories IN SHARE ROW EXCLUSIVE MODE"); err != nil {
		failure(w)
		return
	}
	rows, err := tx.Query(ctx, "SELECT name FROM categories WHERE slug<>$1", c.Slug)
	if err != nil {
		failure(w)
		return
	}
	for rows.Next() {
		var name string
		if rows.Scan(&name) != nil {
			rows.Close()
			failure(w)
			return
		}
		if strings.EqualFold(name, c.Name) {
			rows.Close()
			http.Error(w, "Категория с таким названием уже есть", 409)
			return
		}
	}
	if rows.Err() != nil {
		failure(w)
		return
	}
	if create {
		c.Slug = "cat-" + uuid.NewString()
		err = tx.QueryRow(ctx, "INSERT INTO categories(slug,name,color) VALUES($1,$2,$3) RETURNING updated_at", c.Slug, c.Name, c.Color).Scan(&c.Updated)
	} else {
		err = tx.QueryRow(ctx, "UPDATE categories SET name=$2,color=$3,updated_at=clock_timestamp() WHERE slug=$1 AND updated_at=$4 RETURNING updated_at", c.Slug, c.Name, c.Color, c.Updated).Scan(&c.Updated)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		http.Error(w, "Категория изменилась. Обновите страницу.", 409)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		failure(w)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if create {
		w.WriteHeader(201)
	}
	json.NewEncoder(w).Encode(c)
}
