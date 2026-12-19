// Package requestlog carries safe request diagnostics without HTTP dependencies.
package requestlog

import (
	"context"
	"sync"
	"time"
)

type key struct{}
type trace struct {
	mu      sync.Mutex
	stage   string
	since   time.Time
	elapsed map[string]time.Duration
}

func WithTrace(ctx context.Context) context.Context {
	return context.WithValue(ctx, key{}, &trace{stage: "request"})
}
func SetStage(ctx context.Context, stage string) {
	if t, ok := ctx.Value(key{}).(*trace); ok {
		t.mu.Lock()
		if t.elapsed != nil {
			now := time.Now()
			t.elapsed[t.stage] += now.Sub(t.since)
			t.since = now
		}
		t.stage = stage
		t.mu.Unlock()
	}
}
func Stage(ctx context.Context) string {
	if t, ok := ctx.Value(key{}).(*trace); ok {
		t.mu.Lock()
		defer t.mu.Unlock()
		return t.stage
	}
	return "request"
}

// WithTimings records cumulative stage durations only for background jobs.
func WithTimings(ctx context.Context) context.Context {
	return context.WithValue(ctx, key{}, &trace{stage: "request", since: time.Now(), elapsed: make(map[string]time.Duration)})
}

func StageMillis(ctx context.Context) map[string]int64 {
	t, ok := ctx.Value(key{}).(*trace)
	if !ok {
		return nil
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.elapsed == nil {
		return nil
	}
	out := make(map[string]int64, len(t.elapsed)+1)
	for k, d := range t.elapsed {
		out[k] = d.Milliseconds()
	}
	out[t.stage] = (t.elapsed[t.stage] + time.Since(t.since)).Milliseconds()
	return out
}
