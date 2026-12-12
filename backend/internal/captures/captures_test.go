package captures

import (
	"github.com/yourname/vandrouka/backend/internal/visits"
	"math"
	"testing"
	"time"
)

func TestCandidateBoundaries(t *testing.T) {
	all := []Candidate{{ID: 7, DistanceM: 150.000001}, {ID: 6, DistanceM: 150}, {ID: 5, DistanceM: 100.000001}, {ID: 4, DistanceM: 100}, {ID: 3, DistanceM: 0}, {ID: 2, DistanceM: math.NaN()}, {ID: 1, DistanceM: -1}}
	near := FilterCandidates(all, InitialRadius)
	if len(near) != 2 || near[0].ID != 3 || near[1].ID != 4 {
		t.Fatalf("initial: %+v", near)
	}
	far := FilterCandidates(all, ExtendedRadius)
	if len(far) != 4 || far[3].ID != 6 {
		t.Fatalf("extended: %+v", far)
	}
	if len(FilterCandidates(nil, ExtendedRadius)) != 0 {
		t.Fatal("empty search")
	}
}
func TestLocationAccuracyAndFreshness(t *testing.T) {
	now := time.Now().UTC()
	base := visits.Location{Lat: 53.9, Lon: 27.5, AccuracyM: 30, ObservedAt: now}
	if !CheckLocation(base, now) {
		t.Fatal("30 m should be accepted")
	}
	for _, change := range []func(*visits.Location){func(l *visits.Location) { l.AccuracyM = 30.000001 }, func(l *visits.Location) { l.ObservedAt = now.Add(-121 * time.Second) }, func(l *visits.Location) { l.ObservedAt = now.Add(31 * time.Second) }, func(l *visits.Location) { l.Lat = math.NaN() }} {
		l := base
		change(&l)
		if CheckLocation(l, now) {
			t.Fatalf("accepted invalid fix: %+v", l)
		}
	}
}
func TestAttemptLifetime(t *testing.T) {
	now := time.Now()
	a := Attempt{Status: "draft", ExpiresAt: now.Add(time.Minute)}
	if editable(a, now) != nil {
		t.Fatal("draft should remain selectable")
	}
	if editable(a, a.ExpiresAt) != ErrExpired {
		t.Fatal("exact expiry")
	}
	a.Status = "confirmed"
	if editable(a, now) != ErrConflict {
		t.Fatal("confirmed is immutable")
	}
}
