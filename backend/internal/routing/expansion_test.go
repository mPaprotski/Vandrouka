package routing

import (
	"bytes"
	"container/heap"
	"encoding/json"
	"math/rand"
	"os"
	"slices"
	"testing"
)

type referenceQueue []entry

func (q referenceQueue) Len() int           { return len(q) }
func (q referenceQueue) Less(i, j int) bool { return q[i].metres < q[j].metres }
func (q referenceQueue) Swap(i, j int)      { q[i], q[j] = q[j], q[i] }
func (q *referenceQueue) Push(x any)        { *q = append(*q, x.(entry)) }
func (q *referenceQueue) Pop() any          { n := len(*q) - 1; v := (*q)[n]; *q = (*q)[:n]; return v }

func TestFrontierMatchesHeapWithTies(t *testing.T) {
	var got frontier
	var want referenceQueue
	rng := rand.New(rand.NewSource(34))
	for i := 0; i < 10000 || len(want) > 0; i++ {
		if i < 10000 && (len(want) == 0 || rng.Intn(3) != 0) {
			v := entry{i, float64(rng.Intn(32))}
			got.push(v)
			heap.Push(&want, v)
		} else if a, b := got.pop(), heap.Pop(&want).(entry); a != b {
			t.Fatalf("step %d: %v vs %v", i, a, b)
		}
	}
}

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
