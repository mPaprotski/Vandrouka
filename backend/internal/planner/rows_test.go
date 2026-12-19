package planner

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/yourname/vandrouka/backend/internal/routing"
)

type countedRows struct {
	t               *testing.T
	full            SliceMatrix
	calls, elements int
}

func (c *countedRows) Between(_ context.Context, src, dst []routing.Point) (routing.Matrix, error) {
	if len(src)+len(dst) > 25 || len(src)*len(dst) < 2 {
		c.t.Fatal("invalid batch")
	}
	c.calls++
	c.elements += len(src) * len(dst)
	out := make(routing.Matrix, len(src))
	for i, a := range src {
		for _, b := range dst {
			out[i] = append(out[i], c.full.Leg(int(a.Lon), int(b.Lon)))
		}
	}
	return out, nil
}

func TestPlanningRowsMatchFull(t *testing.T) {
	for _, n := range []int{49, 61, 73} {
		places := make([]Place, n-1)
		full := make(SliceMatrix, n)
		for i := range full {
			if i > 0 {
				places[i-1] = Place{ID: int64(i), Location: Point{Lon: float64(i)}, Importance: 1 + i%5, VisitMinutes: 10}
			}
			for j := range full {
				full[i] = append(full[i], routing.Leg{Seconds: float64((i*73 + j*41) % 600), Kilometers: float64((i*7+j)%12) / 10, Reachable: (i+j*3)%7 != 0})
			}
		}
		builder := NewRouterMatrixBuilder(routing.NewMapboxClient("", "test", time.Second))
		for limit := 1; limit <= 3; limit++ {
			for seed := 1; seed <= 10; seed++ {
				req := Request{BudgetMinutes: 90, Pace: PaceNormal, StartAt: time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC), Seed: int64(seed), MaxStops: &limit}
				p := New()
				want, err := p.PlanVariants(req, places, full, true)
				if err != nil || len(want) == 0 {
					t.Fatalf("baseline %v", err)
				}
				m := builder.PlanningRows(req, places)
				c := &countedRows{t: t, full: full}
				m.client = c
				for {
					got, err := p.PlanVariants(req, places, m, true)
					if err != nil {
						t.Fatal(err)
					}
					if m.Complete() {
						if !reflect.DeepEqual(got, want) {
							t.Fatalf("different routes n=%d limit=%d seed=%d", n, limit, seed)
						}
						break
					}
					if err := m.Fetch(context.Background()); err != nil {
						t.Fatal(err)
					}
				}
				if c.elements > n*n || c.calls == 0 || (n == 61 && c.calls >= 19) {
					t.Fatalf("calls=%d elements=%d", c.calls, c.elements)
				}
				if n == 61 && seed == 1 {
					t.Logf("limit=%d calls=%d elements=%d", limit, c.calls, c.elements)
				}
			}
		}
	}
}
