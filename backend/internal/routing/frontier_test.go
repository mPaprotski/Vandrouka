package routing

import (
	"container/heap"
	"math/rand"
	"testing"
)

type referenceHeap []entry

func (q referenceHeap) Len() int           { return len(q) }
func (q referenceHeap) Less(i, j int) bool { return q[i].metres < q[j].metres }
func (q referenceHeap) Swap(i, j int)      { q[i], q[j] = q[j], q[i] }
func (q *referenceHeap) Push(x any)        { *q = append(*q, x.(entry)) }
func (q *referenceHeap) Pop() any          { a := *q; n := len(a) - 1; *q = a[:n]; return a[n] }
func TestFrontierMatchesHeapWithTies(t *testing.T) {
	var q frontier
	var ref referenceHeap
	rng := rand.New(rand.NewSource(42))
	pop := func() {
		if q.takeMin() != heap.Pop(&ref).(entry) {
			t.Fatal("different pop order")
		}
	}
	for i := 0; i < 10000; i++ {
		if len(q) > 0 && rng.Intn(2) == 0 {
			pop()
			continue
		}
		v := entry{i, float64(rng.Intn(12))}
		q.insert(v)
		heap.Push(&ref, v)
	}
	for len(q) > 0 {
		pop()
	}
	if len(ref) != 0 {
		t.Fatal("lost entries")
	}
}
