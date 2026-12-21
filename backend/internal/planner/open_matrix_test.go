package planner

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/yourname/vandrouka/backend/internal/routing"
)

type rejectReturn struct {
	DistanceMatrix
	t *testing.T
}

func (m rejectReturn) Leg(from, to int) routing.Leg {
	if to == 0 {
		m.t.Fatalf("unexpected return leg from %d", from)
	}
	return m.DistanceMatrix.Leg(from, to)
}

func TestOpenWalkMatrix(t *testing.T) {
	g, err := routing.NewLocal()
	if err != nil {
		t.Fatal(err)
	}
	b := NewRouterMatrixBuilder(g)
	raw, err := os.ReadFile("../routing/minsk-points.json")
	if err != nil {
		t.Fatal(err)
	}
	var points []Point
	if err = json.Unmarshal(raw, &points); err != nil {
		t.Fatal(err)
	}
	if len(points) < 50 {
		t.Fatal("expected large catalog")
	}
	var places []Place
	for i, p := range points[1:] {
		places = append(places, Place{ID: int64(i + 1), Location: p, VisitMinutes: 5, Importance: 3})
	}
	// A non-indexed start near the cathedral. Include duplicate destinations
	// and an unreachable point to check positional mapping in both profiles.
	start := Point{Lat: 53.903526, Lon: 27.550176}
	small := append([]Place{}, places[4:7]...)
	small = append(small, Place{ID: 91, Location: small[0].Location, VisitMinutes: 5, Importance: 2}, Place{ID: 92, Location: Point{}, VisitMinutes: 5, Importance: 2})
	for _, mode := range []string{"walking", "cycling"} {
		ctx := routing.WithTravelMode(context.Background(), mode)
		full, e := b.BuildMatrix(ctx, start, small)
		if e != nil {
			t.Fatal(e)
		}
		open, e := b.BuildOpenMatrix(ctx, start, small)
		if e != nil {
			t.Fatal(e)
		}
		if !full.Leg(1, 0).Reachable {
			t.Fatal("reference lacks return")
		}
		for i := 0; i <= len(small); i++ {
			if open.Leg(i, 0).Reachable {
				t.Fatal("published return")
			}
			for j := 1; j <= len(small); j++ {
				if full.Leg(i, j) != open.Leg(i, j) {
					t.Fatalf("%s changed %d -> %d", mode, i, j)
				}
			}
		}
		limit := 2
		req := Request{BudgetMinutes: 90, Pace: PaceNormal, TravelMode: mode, Start: start, StartAt: time.Date(2026, 12, 21, 19, 0, 0, 0, time.UTC), Seed: 42, MaxStops: &limit}
		plan := func(ps []Place, m DistanceMatrix) []Variant {
			v, e := New().PlanVariants(req, ps, rejectReturn{m, t}, true)
			if e != nil {
				t.Fatal(e)
			}
			return v
		}
		want := plan(small, full)
		if len(want) == 0 || !reflect.DeepEqual(want, plan(small, open)) {
			t.Fatalf("%s changed open variants", mode)
		}
		eager, e := b.BuildOpenMatrix(ctx, start, places)
		if e != nil {
			t.Fatal(e)
		}
		for limit = 1; limit <= 3; limit++ {
			rows := b.PlanningRows(req, places)
			if rows == nil {
				t.Fatal("missing incremental plan")
			}
			expected := plan(places, eager)
			for pass := 0; ; pass++ {
				if pass > len(places)+1 {
					t.Fatal("no progress")
				}
				got := plan(places, rows)
				if rows.Complete() {
					if len(expected) == 0 || !reflect.DeepEqual(got, expected) {
						t.Fatalf("%s limit %d: changed incremental variants", mode, limit)
					}
					break
				}
				if e = rows.Fetch(ctx); e != nil {
					t.Fatal(e)
				}
				for _, row := range rows.Snapshot() {
					if row != nil && row[0].Reachable {
						t.Fatal("fetched start column")
					}
				}
			}
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, e := b.BuildOpenMatrix(ctx, start, small); !errors.Is(e, context.Canceled) {
		t.Fatalf("cancellation: %v", e)
	}
}
