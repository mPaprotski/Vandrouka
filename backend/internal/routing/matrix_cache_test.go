package routing

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"
)

func TestLegCacheDirectionModeExpiryAndIsolation(t *testing.T) {
	c := newLegCache(8, time.Minute)
	now := time.Unix(1000, 0)
	c.now = func() time.Time { return now }
	a, b := Point{Lon: 1}, Point{Lon: 2}
	c.put("walking", []Point{a}, []Point{b}, Matrix{{{Seconds: 12, Reachable: true}}})
	if _, ok := c.get("walking", []Point{b}, []Point{a}); ok {
		t.Fatal("reversed edge reused")
	}
	if _, ok := c.get("cycling", []Point{a}, []Point{b}); ok {
		t.Fatal("wrong mode reused")
	}
	got, ok := c.get("walking", []Point{a}, []Point{b})
	if !ok || got[0][0].Seconds != 12 {
		t.Fatal(got, ok)
	}
	got[0][0].Seconds = 99
	got, _ = c.get("walking", []Point{a}, []Point{b})
	if got[0][0].Seconds != 12 {
		t.Fatal("shared matrix mutated")
	}
	now = now.Add(time.Minute)
	if _, ok = c.get("walking", []Point{a}, []Point{b}); ok {
		t.Fatal("expired edge reused")
	}
}
func TestLegCacheBoundedAndUnreachable(t *testing.T) {
	c := newLegCache(2, time.Minute)
	a, b, d := Point{Lon: 1}, Point{Lon: 2}, Point{Lon: 3}
	c.put("walking", []Point{a}, []Point{a, b}, Matrix{{{Reachable: true}, {}}})
	m, ok := c.get("walking", []Point{a}, []Point{b})
	if !ok || m[0][0].Reachable {
		t.Fatal("unreachable edge lost")
	}
	c.put("walking", []Point{d}, []Point{d}, Matrix{{{Reachable: true}}})
	if len(c.entries) != 2 {
		t.Fatal("unbounded cache")
	}
	if _, ok := c.get("walking", []Point{a}, []Point{a}); ok {
		t.Fatal("least recently used entry retained")
	}
}
func TestMapboxCancelledWaitDoesNotReserve(t *testing.T) {
	c := NewMapboxClient("", "token", time.Second)
	c.next = time.Now().Add(time.Hour)
	before := c.next
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	for i := 0; i < 100; i++ {
		if err := c.wait(ctx); !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	}
	if c.next != before {
		t.Fatal("cancelled calls consumed reservations")
	}
	ctx, cancel = context.WithTimeout(context.Background(), time.Millisecond)
	defer cancel()
	if err := c.wait(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	if c.next != before {
		t.Fatal("timed out call consumed reservation")
	}
}
func TestMapboxWaitSpacesAdmissions(t *testing.T) {
	c := NewMapboxClient("", "token", time.Second)
	c.interval = 15 * time.Millisecond
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := c.wait(ctx); err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	if err := c.wait(ctx); err != nil {
		t.Fatal(err)
	}
	if time.Since(started) < c.interval-time.Millisecond {
		t.Fatal("pacing bypassed")
	}
}

func TestLegCacheConcurrentAccess(t *testing.T) {
	c := newLegCache(32, time.Minute)
	var wg sync.WaitGroup
	for worker := 0; worker < 8; worker++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 100; i++ {
				from, to := Point{Lon: float64(worker)}, Point{Lon: float64(i % 16)}
				c.put("walking", []Point{from}, []Point{to}, Matrix{{{Seconds: float64(i), Reachable: true}}})
				m, ok := c.get("walking", []Point{from}, []Point{to})
				if ok {
					m[0][0].Seconds = -1
				}
			}
		}(worker)
	}
	wg.Wait()
	if len(c.entries) > 32 {
		t.Fatal("cache exceeded capacity")
	}
}
