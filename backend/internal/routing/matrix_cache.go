package routing

import (
	"container/list"
	"sync"
	"time"
)

// Cache directed coordinate pairs, not catalog indices. Values returned to callers
// are copied so a planner cannot mutate shared state. TTL is never extended on hit.
type legKey struct {
	profile  string
	from, to Point
}
type cachedLeg struct {
	key     legKey
	leg     Leg
	expires time.Time
}
type legCache struct {
	mu      sync.Mutex
	entries map[legKey]*list.Element
	lru     list.List
	limit   int
	ttl     time.Duration
	now     func() time.Time
}

func newLegCache(limit int, ttl time.Duration) *legCache {
	return &legCache{entries: make(map[legKey]*list.Element), limit: limit, ttl: ttl, now: time.Now}
}
func (c *legCache) get(profile string, sources, targets []Point) (Matrix, bool) {
	if c == nil {
		return nil, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	// Check before allocating an output matrix, including expired and unreachable cells.
	for _, from := range sources {
		for _, to := range targets {
			key := legKey{profile, from, to}
			e := c.entries[key]
			if e == nil {
				return nil, false
			}
			if !now.Before(e.Value.(cachedLeg).expires) {
				delete(c.entries, key)
				c.lru.Remove(e)
				return nil, false
			}
		}
	}
	result := make(Matrix, len(sources))
	cells := make([]Leg, len(sources)*len(targets))
	for i, from := range sources {
		result[i] = cells[i*len(targets) : (i+1)*len(targets) : (i+1)*len(targets)]
		for j, to := range targets {
			e := c.entries[legKey{profile, from, to}]
			result[i][j] = e.Value.(cachedLeg).leg
			c.lru.MoveToFront(e)
		}
	}
	return result, true
}
func (c *legCache) put(profile string, sources, targets []Point, matrix Matrix) {
	if c == nil || c.limit <= 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	expires := c.now().Add(c.ttl)
	for i, from := range sources {
		for j, to := range targets {
			key := legKey{profile, from, to}
			value := cachedLeg{key, matrix[i][j], expires}
			if e := c.entries[key]; e != nil {
				e.Value = value
				c.lru.MoveToFront(e)
			} else {
				c.entries[key] = c.lru.PushFront(value)
				if len(c.entries) > c.limit {
					e := c.lru.Back()
					delete(c.entries, e.Value.(cachedLeg).key)
					c.lru.Remove(e)
				}
			}
		}
	}
}
