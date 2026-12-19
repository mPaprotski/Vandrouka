package routing

import (
	"context"
	"errors"

	"testing"
	"time"
)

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

func TestRollingMinuteIsSharedAndCancellationDoesNotSpendCapacity(t *testing.T) {
	c := NewMapboxClient("", "token", time.Second)
	c.interval = 0
	if len(c.starts) != 56 {
		t.Fatal("unexpected rolling limit")
	}
	for range c.starts {
		if err := c.wait(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	if err := c.wait(ctx); !errors.Is(err, context.DeadlineExceeded) || c.cursor != 0 {
		t.Fatal("full minute should block without reserving", err)
	}
	// Only the oldest slot expires. Exactly one concurrent caller may use it.
	c.starts[0] = time.Now().Add(-time.Minute)
	results := make(chan error, 8)
	ctx2, stop := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer stop()
	for range cap(results) {
		go func() { results <- c.wait(ctx2) }()
	}
	passed := 0
	for range cap(results) {
		if err := <-results; err == nil {
			passed++
		} else if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatal(err)
		}
	}
	if passed != 1 || c.cursor != 1 {
		t.Fatalf("admitted %d, cursor %d", passed, c.cursor)
	}
}
