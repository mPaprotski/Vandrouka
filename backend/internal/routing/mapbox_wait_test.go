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
