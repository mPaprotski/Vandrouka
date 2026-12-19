package requestlog

import (
	"context"
	"testing"
	"time"
)

func TestStageMillisAccumulatesAndReturnsCopy(t *testing.T) {
	ctx := WithTimings(context.Background())
	tr := ctx.Value(key{}).(*trace)
	for i := 0; i < 2; i++ {
		SetStage(ctx, "directions")
		tr.since = tr.since.Add(-time.Second)
		SetStage(ctx, "planner")
	}
	stats := StageMillis(ctx)
	if stats["directions"] < 2000 {
		t.Fatal(stats)
	}
	delete(stats, "directions")
	if StageMillis(ctx)["directions"] < 2000 || StageMillis(WithTrace(ctx)) != nil {
		t.Fatal("trace isolation")
	}
}
