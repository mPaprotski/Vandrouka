package routing

import (
	"bytes"
	"compress/gzip"
	"context"
	_ "embed"
	"encoding/binary"
	"fmt"
	"io"
	"math"
	"strings"
	"sync"
)

// Source and redistribution terms: docs/minsk-osm.md.
//
//go:embed minsk.bin.gz
var minskGraph []byte

type arc struct {
	to      int32
	metres  float32
	out, in byte
}
type cell struct{ x, y int }
type Local struct {
	index map[pair]*streetPath
	nodes []Point
	links [][]arc
	grid  map[cell][]int
	modes []byte
	work  sync.Pool
}

func distance(a, b Point) float64 {
	return math.Hypot((a.Lat-b.Lat)*111300, (a.Lon-b.Lon)*65600)
}
func tile(p Point) cell { return cell{int(p.Lon * 200), int(p.Lat * 400)} }

// loadGraph loads a read-only network shared by all requests. No remote fallback.
func loadGraph() (*Local, error) {
	r, err := gzip.NewReader(bytes.NewReader(minskGraph))
	if err != nil {
		return nil, err
	}
	defer r.Close()
	data, err := io.ReadAll(r)
	if err != nil {
		return nil, err
	}
	if len(data) < 8 {
		return nil, fmt.Errorf("missing graph header")
	}
	read := func() int { v := binary.LittleEndian.Uint32(data); data = data[4:]; return int(v) }
	n, m := read(), read()
	if n == 0 || len(data) != 8*n+10*m {
		return nil, fmt.Errorf("invalid graph size")
	}
	g := &Local{nodes: make([]Point, n), links: make([][]arc, n), grid: make(map[cell][]int), modes: make([]byte, n)}
	for i := range g.nodes {
		g.nodes[i] = Point{float64(read()) / 1e6, float64(read()) / 1e6}
	}
	for range m {
		a, b := read(), read()
		if a >= n || b >= n {
			return nil, fmt.Errorf("invalid endpoint")
		}
		f, r := data[0], data[1]
		data = data[2:]
		d := float32(distance(g.nodes[a], g.nodes[b]))
		g.links[a] = append(g.links[a], arc{int32(b), d, f, r})
		g.links[b] = append(g.links[b], arc{int32(a), d, r, f})
	}
	// Snap only to streets with a way in and out of the main network.
	for _, mode := range []byte{1, 2} {
		main := g.largestComponent(mode)
		if len(main) < n/10 {
			return nil, fmt.Errorf("disconnected Minsk network (%d nodes, mode %d)", len(main), mode)
		}
		for _, i := range main {
			g.modes[i] |= mode
		}
	}
	for i, p := range g.nodes {
		if g.modes[i] != 0 {
			key := tile(p)
			g.grid[key] = append(g.grid[key], i)
		}
	}
	g.work.New = func() any {
		return &search{pending: make([]bool, n), dist: make([]float64, n), walked: make([]float32, n), prev: make([]int32, n)}
	}
	return g, nil
}

// Kosaraju's algorithm on the directed edges for a single travel mode.
func (g *Local) largestComponent(mode byte) []int {
	seen := make([]bool, len(g.nodes))
	order := make([]int, 0, len(seen))
	var dfs func(int)
	dfs = func(i int) {
		seen[i] = true
		for _, e := range g.links[i] {
			if e.out&mode != 0 && !seen[e.to] {
				dfs(int(e.to))
			}
		}
		order = append(order, i)
	}
	for i := range seen {
		if !seen[i] {
			dfs(i)
		}
	}
	clear(seen)
	var best, component []int
	for k := len(order) - 1; k >= 0; k-- {
		root := order[k]
		if seen[root] {
			continue
		}
		component = append(component[:0], root)
		seen[root] = true
		for j := 0; j < len(component); j++ {
			for _, e := range g.links[component[j]] {
				if e.in&mode != 0 && !seen[e.to] {
					seen[e.to] = true
					component = append(component, int(e.to))
				}
			}
		}
		if len(component) > len(best) {
			best = append(best[:0], component...)
		}
	}
	return best
}

type snap struct {
	id     int
	offset float64
}

func (g *Local) nearest(p Point, mode byte) snap {
	best := snap{-1, 250}
	key := tile(p)
	for x := key.x - 1; x <= key.x+1; x++ {
		for y := key.y - 1; y <= key.y+1; y++ {
			for _, i := range g.grid[cell{x, y}] {
				if g.modes[i]&mode == 0 {
					continue
				}
				if d := distance(p, g.nodes[i]); d < best.offset {
					best = snap{i, d}
				}
			}
		}
	}
	return best
}

type entry struct {
	id     int
	metres float64
}
type frontier []entry

// Keep the same strict comparisons and left-child tie break as container/heap.
// The GPS search touches hundreds of thousands of nodes. Using typed entries
// avoids allocating an interface box at every push and pop.
func (q *frontier) push(v entry) {
	a := append(*q, v)
	i := len(a) - 1
	for i > 0 {
		parent := (i - 1) / 2
		if a[parent].metres <= v.metres {
			break
		}
		a[i] = a[parent]
		i = parent
	}
	a[i] = v
	*q = a
}

func (q *frontier) pop() entry {
	a := *q
	root, last := a[0], a[len(a)-1]
	a = a[:len(a)-1]
	if len(a) > 0 {
		i := 0
		for i < len(a)/2 {
			child := 2*i + 1
			if child+1 < len(a) && a[child+1].metres < a[child].metres {
				child++
			}
			if a[child].metres >= last.metres {
				break
			}
			a[i] = a[child]
			i = child
		}
		a[i] = last
	}
	*q = a
	return root
}

type search struct {
	pending []bool
	dist    []float64
	walked  []float32
	prev    []int32
	q       frontier
}

func (g *Local) shortest(ctx context.Context, s *search, from int, targets []snap, mode byte) error {
	clear(s.pending)
	remaining := 0
	for _, t := range targets {
		if t.id >= 0 && !s.pending[t.id] {
			s.pending[t.id] = true
			remaining++
		}
	}
	clear(s.dist)
	// Store distance + 1 so the zero value denotes an unseen vertex.
	s.dist[from] = 1
	s.walked[from] = 0
	s.q = append(s.q[:0], entry{from, 1})
	for steps := 0; len(s.q) > 0 && remaining > 0; steps++ {
		if steps%512 == 0 && ctx.Err() != nil {
			return ctx.Err()
		}
		v := s.q.pop()
		if v.metres != s.dist[v.id] {
			continue
		}
		if s.pending[v.id] {
			s.pending[v.id] = false
			remaining--
		}
		for _, e := range g.links[v.id] {
			if e.out&mode == 0 {
				continue
			}
			// Use equivalent cycling metres as cost and retain the actual
			// dismounted distance for reporting.
			d := v.metres + float64(e.metres)
			walk := s.walked[v.id]
			if mode == 2 && e.out&4 != 0 {
				d += float64(e.metres) * (15.0/4.8 - 1)
				walk += e.metres
			}
			if s.dist[e.to] == 0 || d < s.dist[e.to] {
				s.dist[e.to] = d
				s.walked[e.to] = walk
				s.prev[e.to] = int32(v.id)
				s.q.push(entry{int(e.to), d})
			}
		}
	}
	return ctx.Err()
}
func localMode(ctx context.Context) byte {
	if ctx.Value(modeKey{}) == "cycling" {
		return 2
	}
	return 1
}
func leg(a, b snap, s *search, mode byte, same bool) Leg {
	if a.id < 0 || b.id < 0 || s.dist[b.id] == 0 {
		return Leg{}
	}
	return measuredLeg(a, b, s.dist[b.id]-1, s.walked[b.id], mode, same)
}
func measuredLeg(a, b snap, cost float64, walked float32, mode byte, same bool) Leg {
	if same {
		return Leg{Reachable: true}
	}
	offset := a.offset + b.offset

	metres := cost + offset
	seconds := metres * 3.6 / 4.8
	if mode == 2 {
		metres -= float64(walked) * (15.0/4.8 - 1)
		seconds = cost*3.6/15 + offset*3.6/4.8
	}
	return Leg{Reachable: true, Kilometers: metres / 1000, Seconds: seconds}
}
func (g *Local) Matrix(ctx context.Context, p []Point) (Matrix, error) { return g.Between(ctx, p, p) }
func (g *Local) Between(ctx context.Context, src, dst []Point) (Matrix, error) {
	if err := validateCoordinates(src); err != nil {
		return nil, err
	}
	if err := validateCoordinates(dst); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	mode := localMode(ctx)
	targets := make([]snap, len(dst))
	for j, p := range dst {
		targets[j] = g.nearest(p, mode)
	}
	result := make(Matrix, len(src))
	var s *search
	for i, p := range src {
		result[i] = make([]Leg, len(dst))
		a := g.nearest(p, mode)
		if a.id < 0 {
			continue
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		var missing []snap
		var columns []int
		for j, b := range targets {
			if b.id < 0 {
				continue
			}
			if path := g.index[pair{mode, a.id, b.id}]; path != nil {
				result[i][j] = measuredLeg(a, b, path.Cost, path.Walked, mode, p == dst[j])
			} else {
				missing = append(missing, b)
				columns = append(columns, j)
			}
		}
		if len(missing) == 0 {
			continue
		}
		if s == nil {
			s = g.work.Get().(*search)
			defer g.work.Put(s)
		}
		if err := g.shortest(ctx, s, a.id, missing, mode); err != nil {
			return nil, err
		}
		for _, j := range columns {
			result[i][j] = leg(a, targets[j], s, mode, p == dst[j])
		}
	}
	return result, nil
}

func (g *Local) Route(ctx context.Context, p []Point) (Route, error) {
	if err := validateCoordinates(p); err != nil {
		return Route{}, err
	}
	if len(p) < 2 {
		return Route{}, fmt.Errorf("route requires at least two points")
	}
	if err := ctx.Err(); err != nil {
		return Route{}, err
	}
	var s *search
	mode := localMode(ctx)
	a := g.nearest(p[0], mode)
	var out Route
	path := []Point{p[0]}
	for i := 1; i < len(p); i++ {
		b := g.nearest(p[i], mode)
		if a.id < 0 || b.id < 0 {
			return Route{}, ErrNoRoute
		}
		if err := ctx.Err(); err != nil {
			return Route{}, err
		}
		var l Leg
		cached := g.index[pair{mode, a.id, b.id}]
		if cached != nil {
			l = measuredLeg(a, b, cached.Cost, cached.Walked, mode, p[i-1] == p[i])
		} else {
			if s == nil {
				s = g.work.Get().(*search)
				defer g.work.Put(s)
			}
			if err := g.shortest(ctx, s, a.id, []snap{b}, mode); err != nil {
				return Route{}, err
			}
			l = leg(a, b, s, mode, p[i-1] == p[i])
		}
		if !l.Reachable {
			return Route{}, ErrNoRoute
		}
		out.Legs = append(out.Legs, l)
		out.Seconds += l.Seconds
		out.Kilometers += l.Kilometers
		if p[i-1] != p[i] {
			if cached != nil {
				for k := len(cached.Reverse) - 1; k >= 0; k-- {
					path = append(path, g.nodes[cached.Reverse[k]])
				}
			} else {
				start := len(path)
				for v := b.id; ; v = int(s.prev[v]) {
					path = append(path, g.nodes[v])
					if v == a.id {
						break
					}
				}
				for l, r := start, len(path)-1; l < r; l, r = l+1, r-1 {
					path[l], path[r] = path[r], path[l]
				}
			}
		}
		path = append(path, p[i])
		a = b
	}
	out.Shapes = []string{polyline6(path)}
	return out, nil
}
func polyline6(points []Point) string {
	var buf strings.Builder
	var prev [2]int
	for _, p := range points {
		for i, c := range []float64{p.Lat, p.Lon} {
			value := int(math.Round(c * 1e6))
			delta := value - prev[i]
			prev[i] = value
			n := delta << 1
			if delta < 0 {
				n = ^n
			}
			for n >= 32 {
				buf.WriteByte(byte(n&31|32) + 63)
				n >>= 5
			}
			buf.WriteByte(byte(n) + 63)
		}
	}
	return buf.String()
}
