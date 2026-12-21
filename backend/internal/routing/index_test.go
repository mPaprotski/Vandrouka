package routing

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/gob"
	"encoding/json"
	"os"
	"reflect"
	"testing"
	"time"
)

func minskPoints(t *testing.T) []Point {
	data, err := os.ReadFile("minsk-points.json")
	if err != nil {
		t.Fatal(err)
	}
	var p []Point
	if err = json.Unmarshal(data, &p); err != nil {
		t.Fatal(err)
	}
	return p
}

// Regenerate with go generate ./internal/routing. Never contact an API.
func TestGenerateMinskIndex(t *testing.T) {
	if os.Getenv("BUILD_MINSK_INDEX") != "1" {
		t.Skip("offline generator")
	}
	g, err := loadGraph()
	if err != nil {
		t.Fatal(err)
	}
	points := minskPoints(t)
	s := g.work.Get().(*search)
	idx := streetIndex{Graph: sha256.Sum256(minskGraph)}
	for _, mode := range []byte{1, 2} {
		targets := make([]snap, len(points))
		for i, p := range points {
			targets[i] = g.nearest(p, mode)
		}
		start := time.Now()
		for _, a := range targets {
			if a.id < 0 {
				continue
			}
			if err = g.shortest(context.Background(), s, a.id, targets, mode); err != nil {
				t.Fatal(err)
			}
			for _, b := range targets {
				if b.id < 0 || s.dist[b.id] == 0 {
					continue
				}
				entry := streetPath{Key: pair{mode, a.id, b.id}, Cost: s.dist[b.id] - 1, Walked: s.walked[b.id]}
				for v := b.id; ; v = int(s.prev[v]) {
					entry.Reverse = append(entry.Reverse, int32(v))
					if v == a.id {
						break
					}
				}
				idx.Paths = append(idx.Paths, entry)
			}
		}
		t.Log(mode, time.Since(start), len(idx.Paths))
	}
	f, err := os.Create("minsk.idx.gz")
	if err != nil {
		t.Fatal(err)
	}
	z := gzip.NewWriter(f)
	if err = gob.NewEncoder(z).Encode(idx); err != nil {
		t.Fatal(err)
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	if err = f.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestIndexedMatchesGraph(t *testing.T) {
	g, err := NewLocal()
	if err != nil {
		t.Fatal(err)
	}
	points := minskPoints(t)
	index := g.index
	for _, profile := range []string{"walking", "cycling"} {
		ctx := WithTravelMode(context.Background(), profile)
		g.index = index
		for _, a := range points {
			mode := localMode(ctx)
			from := g.nearest(a, mode)
			for _, b := range points {
				to := g.nearest(b, mode)
				if g.index[pair{mode, from.id, to.id}] == nil {
					t.Fatalf("missing %s index entry %v -> %v", profile, a, b)
				}
			}
		}
		start := time.Now()
		full, err := g.Matrix(ctx, points)
		if err != nil {
			t.Fatal(err)
		}
		t.Log(profile, len(full), "rows", time.Since(start))
		// Exercise asymmetric paths, a changed endpoint, different offsets at
		// the same graph node, a duplicate and a destination outside Minsk.
		shifted := points[0]
		shifted.Lat += 0.0000001
		path := []Point{shifted, points[2], points[3], points[2], points[2], {53.90239, 27.56201}}
		targets := append(append([]Point{}, path...), Point{})
		got, err := g.Between(ctx, path[:2], targets)
		if err != nil {
			t.Fatal(err)
		}
		route, err := g.Route(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		g.index = nil
		want, err := g.Between(ctx, path[:2], targets)
		if err != nil {
			t.Fatal(err)
		}
		baseline, err := g.Route(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, want) || !reflect.DeepEqual(route, baseline) {
			t.Fatal("indexed costs or polyline differ")
		}
		if !full[0][2].Reachable || got[0][len(targets)-1].Reachable {
			t.Fatal("reachability changed")
		}
	}
}
