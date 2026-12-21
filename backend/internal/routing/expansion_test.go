package routing

import (
	"bytes"
	"encoding/json"
	"os"
	"slices"
	"testing"
)

func TestExpandedCatalogIndex(t *testing.T) {
	data, err := os.ReadFile("../../migrations/000034_minsk_expansion.sql")
	if err != nil {
		t.Fatal(err)
	}
	parts := bytes.Split(data, []byte("$expansion$"))
	if len(parts) != 3 {
		t.Fatal("missing expansion")
	}
	var rows []struct {
		Point
		Slug, Category string
		Booking        bool
		Days           []int
		Amount         *int
	}
	if err = json.Unmarshal(parts[1], &rows); err != nil {
		t.Fatal(err)
	}
	indexed := minskPoints(t)
	seen := map[Point]bool{}
	museums, bookings := 0, 0
	for _, p := range rows {
		if seen[p.Point] || !slices.Contains(indexed, p.Point) {
			t.Errorf("duplicate or unindexed %s", p.Slug)
		}
		seen[p.Point] = true
		if p.Category == "museums" {
			museums++
			if p.Booking {
				bookings++
			} else if len(p.Days) == 0 {
				t.Errorf("missing schedule %s", p.Slug)
			}
			if p.Amount != nil && *p.Amount == 0 {
				t.Errorf("unverified free entry %s", p.Slug)
			}
		}
	}
	if len(rows) != 100 || museums != 10 || bookings != 3 {
		t.Fatal(len(rows), museums, bookings)
	}
}
