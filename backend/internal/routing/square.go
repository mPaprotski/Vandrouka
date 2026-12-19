package routing

import "context"

// square handles matrices with more than 25 distinct coordinates.
func (c *MapboxClient) square(ctx context.Context, points []Point) (Matrix, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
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
