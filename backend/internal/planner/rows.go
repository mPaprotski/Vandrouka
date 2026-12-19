package planner

import (
	"context"
	"fmt"

	"github.com/yourname/vandrouka/backend/internal/routing"
)

// PlanningRows lives for one generation. A missing row terminates the
// speculative path; only a pass with no missing reads may be published.
type PlanningRows struct {
	client interface {
		Between(context.Context, []routing.Point, []routing.Point) (routing.Matrix, error)
	}
	points    []routing.Point
	rows      SliceMatrix
	pending   []int
	requested []bool
}

func (b *RouterMatrixBuilder) PlanningRows(req Request, places []Place) *PlanningRows {
	c, ok := b.client.(*routing.MapboxClient)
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
	return &PlanningRows{client: c, points: points, rows: make(SliceMatrix, len(points)), requested: make([]bool, len(points))}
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
	for len(m.pending) > 0 {
		ids := m.pending[:min(12, len(m.pending))]
		sources := make([]routing.Point, len(ids))
		for i, id := range ids {
			sources[i] = m.points[id]
			m.rows[id] = make([]routing.Leg, len(m.points))
		}
		// Leave room for every source. Each destination occurs once per row.
		width := 25 - len(ids)
		// Avoid a final 1x1 call, which Mapbox pads to two billed cells.
		chunks := (len(m.points) + width - 1) / width
		for chunk := 0; chunk < chunks; chunk++ {
			start := chunk * len(m.points) / chunks
			targets := m.points[start : (chunk+1)*len(m.points)/chunks]
			block, err := m.client.Between(ctx, sources, targets)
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
				copy(m.rows[ids[i]][start:], row)
			}
		}
		m.pending = m.pending[len(ids):]
	}
	return nil
}

// Snapshot stops tracking reads after the final pass.
func (m *PlanningRows) Snapshot() SliceMatrix { return m.rows }
