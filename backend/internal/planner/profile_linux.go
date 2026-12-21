package planner

import (
	"log/slog"
	"os"
	"runtime/metrics"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Process and cgroup counters include concurrent work. The residual is
// an estimate only, not a per-goroutine scheduler wait measurement.
func processMicros() int64 {
	var r syscall.Rusage
	if syscall.Getrusage(syscall.RUSAGE_SELF, &r) != nil {
		return -1
	}
	return (r.Utime.Nano() + r.Stime.Nano()) / 1000
}

func throttledMicros() int64 {
	data, err := os.ReadFile("/sys/fs/cgroup/cpu.stat")
	if err != nil {
		return -1
	}
	for _, line := range strings.Split(string(data), "\n") {
		if v, ok := strings.CutPrefix(line, "throttled_usec "); ok {
			if n, e := strconv.ParseInt(v, 10, 64); e == nil {
				return n
			}
		}
	}
	return -1
}

func startMatrixProfile(places int) func() {
	samples := []metrics.Sample{{Name: "/gc/cycles/total:gc-cycles"}, {Name: "/cpu/classes/gc/total:cpu-seconds"}, {Name: "/gc/heap/allocs:bytes"}}
	metrics.Read(samples)
	cycles, gc, alloc := samples[0].Value.Uint64(), samples[1].Value.Float64(), samples[2].Value.Uint64()
	throttle, cpu := throttledMicros(), processMicros()
	start := time.Now()
	return func() {
		wall := time.Since(start).Microseconds()
		end, t := processMicros(), throttledMicros()
		metrics.Read(samples)
		attrs := []any{"places", places, "wall_us", wall, "gc_cycles", samples[0].Value.Uint64() - cycles, "gc_cpu_us", int64((samples[1].Value.Float64() - gc) * 1e6), "alloc_bytes", samples[2].Value.Uint64() - alloc}
		if cpu >= 0 && end >= cpu {
			attrs = append(attrs, "process_cpu_us", end-cpu, "wait_est_us", max(int64(0), wall-(end-cpu)))
		}
		if throttle >= 0 && t >= throttle {
			attrs = append(attrs, "cgroup_throttled_us", t-throttle)
		}
		slog.Info("local matrix profile", attrs...)
	}
}
