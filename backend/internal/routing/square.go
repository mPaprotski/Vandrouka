package routing

import "context"

// square handles matrices with more than 25 distinct coordinates.
func (c *MapboxClient) square(ctx context.Context, points []Point) (Matrix, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	profile := mapboxProfile(ctx)
	if full, ok := c.matrixCache.get(profile, points, points); ok {
		return full, nil
	}
	// The planner puts the user's position first. Reuse all directed legs
	// between places even if the start changes or places are reordered.
	if places, ok := c.matrixCache.get(profile, points[1:], points[1:]); ok {
		return c.withStart(ctx, points, places)
	}
	result := make(Matrix, len(points))
	for i := range result {
		result[i] = make([]Leg, len(points))
	}
	// Two groups must fit in a single request. Only the first may have
	// 13 points, saving a whole group for sizes such as 61 = 13 + 4*12.
	offsets := []int{0}
	first := 12
	if len(points)%12 == 1 {
		first = 13
	}
	for pos := first; pos < len(points); pos += 12 {
		offsets = append(offsets, pos)
	}
	offsets = append(offsets, len(points))
	// Combine each adjacent pair's four directed blocks into one square.
	// Outside those squares fetch each direction separately, so no cells
	// are repeated and asymmetric travel times remain independent.
	for i, a := range offsets[:len(offsets)-1] {
		for j, b := range offsets[:len(offsets)-1] {
			from, to := points[a:offsets[i+1]], points[b:offsets[j+1]]
			if i/2 == j/2 {
				if i != j || i%2 != 0 {
					continue
				}
				end := offsets[min(i+2, len(offsets)-1)]
				from, to = points[a:end], points[a:end]
			}
			block, err := c.block(ctx, from, to)
			if err != nil {
				return nil, err
			}
			for k, row := range block {
				copy(result[a+k][b:], row)
			}
		}
	}
	return result, nil
}

// A single start leaves room for 24 places. Balance the batches so
// a final 1x1 request never needs an extra billable destination.
func (c *MapboxClient) withStart(ctx context.Context, points []Point, places Matrix) (Matrix, error) {
	start := points[:1]
	result := make(Matrix, len(points))
	result[0] = make([]Leg, len(points))
	result[0][0] = Leg{Reachable: true}
	for i, row := range places {
		result[i+1] = make([]Leg, len(points))
		copy(result[i+1][1:], row)
	}
	batches := (len(places) + 23) / 24
	for i := 0; i < batches; i++ {
		a, b := 1+i*len(places)/batches, 1+(i+1)*len(places)/batches
		out, err := c.block(ctx, start, points[a:b])
		if err != nil {
			return nil, err
		}
		copy(result[0][a:b], out[0])
		back, err := c.block(ctx, points[a:b], start)
		if err != nil {
			return nil, err
		}
		for k, row := range back {
			result[a+k][0] = row[0]
		}
	}
	c.matrixCache.put(mapboxProfile(ctx), start, start, Matrix{result[0][:1]})
	return result, nil
}
