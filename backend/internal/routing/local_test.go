package routing

import (
	"context"
	"errors"
	"math"
	"testing"
)

func TestMinskRouting(t *testing.T) {
	g, err := NewLocal()
	if err != nil {
		t.Fatal(err)
	}
	points := []Point{{53.903333, 27.556111}, {53.908333, 27.555833}, {53.8947, 27.5476}}
	for _, mode := range []string{"walking", "cycling"} {
		ctx := WithTravelMode(context.Background(), mode)
		m, err := g.Matrix(ctx, points)
		if err != nil {
			t.Fatal(err)
		}
		route, err := g.Route(ctx, points)
		if err != nil {
			t.Fatal(err)
		}
		if len(route.Legs) != 2 || len(route.Shapes) != 1 || len(route.Shapes[0]) < 35 {
			t.Fatalf("invalid geometry: %+v", route)
		}
		for i, l := range route.Legs {
			if !l.Reachable || l != m[i][i+1] || l.Kilometers < 0.5 || l.Kilometers > 5 || l.Seconds <= 0 || m[i][i].Kilometers != 0 {
				t.Fatalf("%s leg %d: %+v", mode, i, l)
			}
		}
		t.Log(mode, route.Kilometers, route.Seconds)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := g.Matrix(ctx, points); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, err := g.Route(context.Background(), []Point{points[0], {0, 0}}); !errors.Is(err, ErrNoRoute) {
		t.Fatal(err)
	}
	if _, err := g.Matrix(context.Background(), []Point{{math.NaN(), 0}}); err == nil {
		t.Fatal("NaN accepted")
	}
	if polyline6([]Point{{0, 0}, {.000001, -.000001}}) != "??A@" {
		t.Fatal("polyline precision")
	}
}
