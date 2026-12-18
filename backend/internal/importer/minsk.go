package importer

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/yourname/vandrouka/backend/internal/places"
	"github.com/yourname/vandrouka/backend/migrations"
)

const minskVerified = "2026-12-18"

type minskCard struct {
	Slug, Name, Summary string
	Minutes             int
	Lat, Lon            *float64
	Times               []struct {
		Day   int
		Start string `json:"start_at"`
		End   string `json:"end_at"`
	}
	Adult     float64
	Editorial json.RawMessage
}

func minskCards(ctx context.Context, tx pgx.Tx) (map[string]minskCard, error) {
	// Before migration 31 the migration itself will apply the same data later.
	var ready bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM pg_attribute WHERE attrelid='places'::regclass AND attname='editorial' AND NOT attisdropped)`).Scan(&ready); err != nil || !ready {
		return nil, err
	}
	data, err := migrations.MinskCatalog()
	if err != nil {
		return nil, err
	}
	var cards []minskCard
	if err = json.Unmarshal([]byte(data), &cards); err != nil {
		return nil, err
	}
	bySlug := make(map[string]minskCard, len(cards))
	for _, c := range cards {
		bySlug[c.Slug] = c
	}
	if len(bySlug) != 60 || len(cards) != 60 {
		return nil, fmt.Errorf("expected 60 distinct Minsk cards")
	}
	return bySlug, nil
}

// Overlay the fields owned by migration 31. Leave categories, exceptions,
// non-official links and uncorrected coordinates from the base dataset intact.
func (c minskCard) apply(p Place) (Place, error) {
	p.Name, p.Summary, p.VisitMinutes, p.VerifiedAt = c.Name, c.Summary, c.Minutes, minskVerified
	if c.Lat != nil {
		p.Lat = *c.Lat
	}
	if c.Lon != nil {
		p.Lon = *c.Lon
	}
	p.HoursKnown = len(c.Times) > 0
	p.OpeningHours = map[string][]string{}
	for _, h := range c.Times {
		day := strings.ToLower(time.Weekday(h.Day).String())
		p.OpeningHours[day] = append(p.OpeningHours[day], h.Start+"-"+h.End)
	}
	kind := "adult"
	if c.Adult == 0 {
		kind = "free"
	}
	p.PriceKnown = true
	p.Prices = []Price{{Kind: kind, Amount: c.Adult, Currency: "BYN"}}
	var details struct{ Website string }
	if err := json.Unmarshal(c.Editorial, &details); err != nil {
		return p, err
	}
	links := make([]Link, 0, len(p.Links)+1)
	for _, link := range p.Links {
		if link.Kind != "official" {
			links = append(links, link)
		}
	}
	if details.Website != "" {
		links = append(links, Link{Kind: "official", URL: details.Website, Title: "Сайт достопримечательности"})
	}
	p.Links = links
	return p, nil
}

// A later YAML has no story. Keep the existing story, but derive display
// fields from the new source so the client never shows stale prices or hours.
func (c minskCard) editorialFor(p Place) (json.RawMessage, error) {
	if p.VerifiedAt == minskVerified {
		return c.Editorial, nil
	}
	var details places.Editorial
	if err := json.Unmarshal(c.Editorial, &details); err != nil {
		return nil, err
	}
	details.Website = ""
	for _, link := range p.Links {
		if link.Kind == "official" {
			details.Website = link.URL
			break
		}
	}
	// Empty price hints delegate rendering to the structured prices.
	details.Price, details.PriceDetail = "", ""
	var days []string
	if p.HoursKnown {
		for i, label := range []string{"Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"} {
			day := strings.ToLower(time.Weekday((i + 1) % 7).String())
			if spans := p.OpeningHours[day]; len(spans) > 0 {
				days = append(days, label+" "+strings.Join(spans, ", "))
			}
		}
	}
	details.HoursDetail = ""
	details.Schedule = strings.Join(days, "; ")
	if details.Schedule == "" {
		details.Schedule = "Расписание нужно уточнить"
	}
	return json.Marshal(details)
}
