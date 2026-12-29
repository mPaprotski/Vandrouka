package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yourname/vandrouka/backend/internal/importer"
	"github.com/yourname/vandrouka/backend/internal/places"
)

const placeFields = `SELECT json_build_object(
 'ID',p.id,'Created',p.created_at,'Updated',p.updated_at,'Booking',p.requires_booking,'Editorial',p.editorial,
 'Name',p.name,'Slug',p.slug,'Summary',p.summary,'Lat',p.lat,'Lon',p.lon,'Importance',p.importance,
 'MustSee',p.must_see,'VisitMinutes',p.visit_minutes,'HoursKnown',p.hours_known,'PriceKnown',p.price_known,'VerifiedAt',p.verified_at,
 'Categories',ARRAY(SELECT c.slug FROM place_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.place_id=p.id ORDER BY c.slug),
 'OpeningHours',(SELECT json_object_agg(day_name,spans) FROM (
 SELECT (ARRAY['sunday','monday','tuesday','wednesday','thursday','friday','saturday'])[weekday+1] AS day_name,
 json_agg(left(open_time::text,5)||'-'||left(close_time::text,5) ORDER BY open_time) spans FROM opening_hours WHERE place_id=p.id GROUP BY weekday) h),
 'OpeningExceptions',ARRAY(SELECT json_build_object('Date',date,'Closed',is_closed,'Note',note,
 'Hours',CASE WHEN is_closed THEN ARRAY[]::text[] ELSE ARRAY[left(open_time::text,5)||'-'||left(close_time::text,5)] END)
 FROM opening_exceptions WHERE place_id=p.id ORDER BY date),
 'Prices',ARRAY(SELECT json_build_object('Kind',kind,'Amount',amount,'Currency',currency) FROM ticket_prices WHERE place_id=p.id ORDER BY id),
 'Links',ARRAY(SELECT json_build_object('Kind',kind,'URL',url,'Title',title) FROM place_links WHERE place_id=p.id ORDER BY id))
 AS card FROM places p WHERE p.city_id=(SELECT id FROM cities WHERE slug='minsk')`

const readPlace = placeFields + ` AND p.id=$1 AND p.is_active`

func trash(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request) {
	var raw []byte
	err := db.QueryRow(r.Context(), `SELECT coalesce(json_agg(card),'[]') FROM (`+placeFields+` AND NOT p.is_active ORDER BY p.updated_at DESC,p.id DESC) archived`).Scan(&raw)
	if err != nil {
		failure(w)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(raw)
}

func detail(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	var raw []byte
	err = db.QueryRow(r.Context(), readPlace, id).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		failure(w)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(raw)
}

type record struct {
	importer.Place
	ID               int64
	Updated, Created time.Time
	Booking          bool
	Editorial        *places.Editorial
}

func save(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Admin-Request") != "1" {
		http.Error(w, "Недопустимый запрос", 403)
		return
	}
	var v record
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 131072))
	dec.DisallowUnknownFields()
	creating := r.Method == http.MethodPost
	if dec.Decode(&v) != nil || dec.Decode(new(any)) != io.EOF {
		http.Error(w, "Неверный формат карточки", 400)
		return
	}
	id := v.ID
	if creating {
		if id != 0 || !v.Updated.IsZero() || !v.Created.IsZero() {
			http.Error(w, "Для нового места не нужны системные поля", 400)
			return
		}
	} else if id <= 0 || strconv.FormatInt(id, 10) != r.PathValue("id") || v.Updated.IsZero() {
		http.Error(w, "Неверный идентификатор или версия карточки", 400)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	tx, err := db.Begin(ctx)
	if err != nil {
		failure(w)
		return
	}
	defer tx.Rollback(ctx)
	hasSource := creating
	if !creating {
		var updated time.Time
		err = tx.QueryRow(ctx, `SELECT updated_at,EXISTS(SELECT FROM place_links WHERE place_id=p.id) FROM places p WHERE id=$1 AND is_active AND city_id=(SELECT id FROM cities WHERE slug='minsk') FOR UPDATE`, id).Scan(&updated, &hasSource)
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			failure(w)
			return
		}
		if !updated.Equal(v.Updated) {
			http.Error(w, "Карточка уже изменена. Откройте её заново.", 409)
			return
		}
	}
	rows, err := tx.Query(ctx, "SELECT slug,id FROM categories")
	if err != nil {
		failure(w)
		return
	}
	cats := map[string]int64{}
	for rows.Next() {
		var slug string
		var key int64
		if rows.Scan(&slug, &key) != nil {
			rows.Close()
			failure(w)
			return
		}
		cats[slug] = key
	}
	if rows.Err() != nil {
		failure(w)
		return
	}
	v.Name = strings.TrimSpace(v.Name)
	if err = v.ValidateCatalog(cats, "minsk", time.Now().In(time.FixedZone("Minsk", 10800)), hasSource); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	if v.VisitMinutes > 1440 {
		http.Error(w, "Максимум 1440 минут", 400)
		return
	}
	for _, p := range v.Prices {
		if p.Amount > 99999999.99 || math.Round(p.Amount*100)/100 != p.Amount {
			http.Error(w, "Проверьте цену", 400)
			return
		}
	}
	for _, e := range v.OpeningExceptions {
		if len([]rune(e.Note)) > 500 {
			http.Error(w, "Слишком длинная заметка", 400)
			return
		}
	}
	if v.Editorial != nil && v.Editorial.Website != "" {
		u, e := url.Parse(v.Editorial.Website)
		if e != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
			http.Error(w, "Проверьте адрес сайта", 400)
			return
		}
	}
	if creating {
		err = tx.QueryRow(ctx, `INSERT INTO places(city_id,name,slug,summary,lat,lon,importance,must_see,visit_minutes,hours_known,price_known,verified_at,requires_booking,editorial)
 SELECT id,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date,$12,$13::jsonb FROM cities WHERE slug='minsk' RETURNING id`,
			v.Name, v.Slug, v.Summary, v.Lat, v.Lon, v.Importance, v.MustSee, v.VisitMinutes, v.HoursKnown, v.PriceKnown, v.VerifiedAt, v.Booking, v.Editorial).Scan(&id)
	} else {
		_, err = tx.Exec(ctx, `UPDATE places SET name=$2,slug=$3,summary=$4,lat=$5,lon=$6,importance=$7,must_see=$8,visit_minutes=$9,
 hours_known=$10,price_known=$11,verified_at=$12::date,requires_booking=$13,
 editorial=CASE WHEN $14::jsonb IS NULL THEN editorial ELSE coalesce(editorial,'{}') || $14::jsonb END,updated_at=clock_timestamp() WHERE id=$1`,
			id, v.Name, v.Slug, v.Summary, v.Lat, v.Lon, v.Importance, v.MustSee, v.VisitMinutes, v.HoursKnown, v.PriceKnown, v.VerifiedAt, v.Booking, v.Editorial)
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		http.Error(w, "Этот идентификатор уже занят", 409)
		return
	}
	if err != nil || importer.ReplaceDetails(ctx, tx, id, v.Place, cats) != nil || tx.Commit(ctx) != nil {
		failure(w)
		return
	}
	if creating {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(map[string]int64{"id": id})
		return
	}
	w.WriteHeader(204)
}

type placeVersion struct {
	ID      int64
	Updated time.Time
}

func readVersion(w http.ResponseWriter, r *http.Request) (placeVersion, bool) {
	if r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Admin-Request") != "1" {
		http.Error(w, "Недопустимый запрос", 403)
		return placeVersion{}, false
	}
	var target placeVersion
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	dec.DisallowUnknownFields()
	if dec.Decode(&target) != nil || dec.Decode(new(any)) != io.EOF || target.ID <= 0 || strconv.FormatInt(target.ID, 10) != r.PathValue("id") || target.Updated.IsZero() {
		http.Error(w, "Неверный идентификатор или версия карточки", 400)
		return placeVersion{}, false
	}
	return target, true
}

func purge(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request) {
	target, ok := readVersion(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	result, err := db.Exec(ctx, `DELETE FROM places WHERE id=$1 AND updated_at=$2 AND NOT is_active
 AND city_id=(SELECT id FROM cities WHERE slug='minsk')`, target.ID, target.Updated)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23503" {
		http.Error(w, "Место связано с другими записями, например посещениями или квестами. Оно осталось в корзине.", 409)
		return
	}
	if err != nil {
		failure(w)
		return
	}
	if result.RowsAffected() != 1 {
		http.Error(w, "Место изменено или уже не в корзине. Откройте корзину заново.", 409)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Retain the place for existing visits, quests and diary entries.
func setActive(db *pgxpool.Pool, w http.ResponseWriter, r *http.Request, active bool) {
	target, ok := readVersion(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	result, err := db.Exec(ctx, `UPDATE places SET is_active=$3,updated_at=clock_timestamp()
 WHERE id=$1 AND updated_at=$2 AND is_active<>$3 AND city_id=(SELECT id FROM cities WHERE slug='minsk')`, target.ID, target.Updated, active)
	if err != nil {
		failure(w)
		return
	}
	if result.RowsAffected() != 1 {
		http.Error(w, "Состояние места изменилось. Обновите страницу.", 409)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
