package planner

import (
	"context"
	"fmt"

	"golang.org/x/sync/errgroup"

	"github.com/yourname/vandrouka/backend/internal/routing"
)

// PlanningRows lives for one generation. A missing row terminates the
// speculative path; only a pass with no missing reads may be published.
type rowProvider interface {
	Between(context.Context, []routing.Point, []routing.Point) (routing.Matrix, error)
}
type PlanningRows struct {
	client         rowProvider
	points         []routing.Point
	rows           SliceMatrix
	pending        []int
	requested      []bool
	fullPassesLeft int
}

func (b *RouterMatrixBuilder) PlanningRows(req Request, places []Place) *PlanningRows {
	c, ok := b.client.(rowProvider)
	switch b.client.(type) {
	case *routing.Local, *routing.MapboxClient:
	default:
		return nil
	}
	if !ok || req.MaxStops == nil || *req.MaxStops > 3 || len(places) < 48 {
		return nil
	}
	points := matrixPoints(req.Start, places)
	seen := map[routing.Point]bool{}
	for _, p := range points {
		if seen[p] {
			return nil
		}
		seen[p] = true
	}
	return &PlanningRows{client: c, fullPassesLeft: *req.MaxStops, points: points, rows: make(SliceMatrix, len(points)), requested: make([]bool, len(points))}
}

func (m *PlanningRows) Leg(from, to int) routing.Leg {
	if !m.requested[from] {
		m.requested[from] = true
		m.pending = append(m.pending, from)
	}
	return m.rows.Leg(from, to)
}

func (m *PlanningRows) Complete() bool { return len(m.pending) == 0 }

func (m *PlanningRows) Fetch(ctx context.Context) error {
	// Each complete pass advances every greedy profile by at least one
	// stop (or exhausts it). After MaxStops such passes, a new source
	// can only be the last stop of a route being reordered. Every other
	// stop in that route already has a row: it led to its successor.
	_, local := m.client.(*routing.Local)
	if local {
		defer startMatrixProfile(len(m.points) - 1)()
	}
	destinations := m.points
	var columns []int
	if m.fullPassesLeft == 0 {
		for id, row := range m.rows {
			if row != nil {
				columns = append(columns, id)
			}
		}
		// Include start to avoid a padded 1x1 request for two-stop walks.
		if len(columns) >= 2 {
			destinations = make([]routing.Point, len(columns))
			for i, id := range columns {
				destinations[i] = m.points[id]
			}
		} else {
			columns = nil
		}
	} else {
		m.fullPassesLeft--
	}
	// Full and reduced destination lists both begin with the start (row 0).
	// Local searches to this unindexed GPS point would repeat once per source.
	offset := 0
	if local {
		if columns == nil {
			destinations = destinations[1:]
			offset = 1
		} else if columns[0] == 0 {
			destinations = destinations[1:]
			columns = columns[1:]
		}
	}
	for len(m.pending) > 0 {
		ids := m.pending[:min(12, len(m.pending))]
		sources := make([]routing.Point, len(ids))
		for i, id := range ids {
			sources[i] = m.points[id]
			m.rows[id] = make([]routing.Leg, len(m.points))
		}
		// Leave room for every source. Each destination occurs once per row.
		width := 25 - len(ids)
		// A local shortest-path search finds every target in one traversal.
		if local {
			width = len(destinations)
		}
		// Avoid a final 1x1 call, which Mapbox pads to two billed cells.
		chunks := (len(destinations) + width - 1) / width
		// Each chunk owns disjoint destination columns. Keep the next
		// planning pass behind the barrier, even on cancellation.
		group, work := errgroup.WithContext(ctx)
		group.SetLimit(3)
		for chunk := 0; chunk < chunks; chunk++ {
			start := chunk * len(destinations) / chunks
			targets := destinations[start : (chunk+1)*len(destinations)/chunks]
			group.Go(func() (err error) {
				defer func() {
					if recover() != nil {
						err = fmt.Errorf("Matrix provider panic")
					}
				}()
				if err := work.Err(); err != nil {
					return err
				}
				block, err := m.client.Between(work, sources, targets)
				if err != nil {
					return err
				}
				if len(block) != len(ids) {
					return fmt.Errorf("invalid Matrix rows")
				}
				for i, row := range block {
					if len(row) != len(targets) {
						return fmt.Errorf("invalid Matrix columns")
					}
					if columns == nil {
						copy(m.rows[ids[i]][start+offset:], row)
					} else {
						for k, leg := range row {
							m.rows[ids[i]][columns[start+k]] = leg
						}
					}
				}
				return nil
			})
		}
		if err := group.Wait(); err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		m.pending = m.pending[len(ids):]
	}
	return nil
}

// Snapshot stops tracking reads after the final pass.
func (m *PlanningRows) Snapshot() SliceMatrix { return m.rows }
