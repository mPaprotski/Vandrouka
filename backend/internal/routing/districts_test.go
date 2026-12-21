package routing

import (
	"bytes"
	"encoding/json"
	"os"
	"slices"
	"testing"
)

// Use real street distances from the four previously empty GPS24 starts.
// These coordinates must never become precomputed origins.
func TestMinskDistrictWalks(t *testing.T) {
	raw, err := os.ReadFile("../../migrations/000033_minsk_districts.sql")
	if err != nil {
		t.Fatal(err)
	}
	parts := bytes.Split(raw, []byte("$districts$"))
	if len(parts) != 3 {
		t.Fatal("missing district data")
	}
	var places []struct {
		Point
		Slug string
	}
	if err = json.Unmarshal(parts[1], &places); err != nil {
		t.Fatal(err)
	}
	g, err := NewLocal()
	if err != nil {
		t.Fatal(err)
	}
	indexed := minskPoints(t)
	stops := map[string]Point{}
	for _, p := range places {
		if !slices.Contains(indexed, p.Point) {
			t.Errorf("%s missing from street index", p.Slug)
		}
		stops[p.Slug] = p.Point
	}
	for _, tc := range []struct {
		start Point
		a, b  string
	}{
		{Point{53.836087, 27.695326}, "trostenets-gates", "trostenets-wagon"},
		{Point{53.883466, 27.440842}, "sukharevo-family", "medvezhino"},
		{Point{53.881364, 27.678672}, "luzhok", "angarskaya-forest"},
		{Point{53.958401, 27.546042}, "novinki-convent", "novinki-ornament"},
	} {
		if slices.Contains(indexed, tc.start) {
			t.Fatal("benchmark origin indexed")
		}
		legs, err := g.Between(WithTravelMode(t.Context(), "walking"), []Point{tc.start}, []Point{stops[tc.a], stops[tc.b]})
		if err != nil {
			t.Fatal(err)
		}
		for i, leg := range legs[0] {
			if !leg.Reachable || leg.Seconds <= 0 || leg.Seconds > 70*60 {
				t.Errorf("%s: %+v", []string{tc.a, tc.b}[i], leg)
			}
		}
	}
}
