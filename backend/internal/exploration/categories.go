package exploration

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

func readCategories(ctx context.Context, tx pgx.Tx, owner int64, city string) ([]Collection, error) {
	rows, err := tx.Query(ctx, `SELECT c.slug,c.name,p.id,p.slug,p.name,x.created_at
 FROM categories c JOIN place_categories pc ON pc.category_id=c.id
 JOIN places p ON p.id=pc.place_id JOIN cities city ON city.id=p.city_id
 LEFT JOIN xp_transactions x ON x.place_id=p.id AND x.user_id=$1
 WHERE city.slug=$2 AND p.is_active ORDER BY c.name,c.id,p.name,p.id`, owner, city)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var groups []Collection
	for rows.Next() {
		var slug, name string
		var item CollectionPlace
		var at *time.Time
		if err := rows.Scan(&slug, &name, &item.PlaceID, &item.Slug, &item.Name, &at); err != nil {
			return nil, err
		}
		code := city + "-category-" + slug
		if len(groups) == 0 || groups[len(groups)-1].Code != code {
			groups = append(groups, Collection{Code: code, Name: name, City: city})
		}
		group := &groups[len(groups)-1]
		item.Available = true
		item.Visited = at != nil
		item.visitedAt = at
		group.Places = append(group.Places, item)
		group.Total++
		if at != nil {
			group.Visited++
			if group.CompletedAt == nil || at.After(*group.CompletedAt) {
				group.CompletedAt = at
			}
		}
	}
	for i := range groups {
		if groups[i].Visited != groups[i].Total {
			groups[i].CompletedAt = nil
		}
	}
	return groups, rows.Err()
}

// Legacy clients reject the entire response above 10 collections or 50 places per collection.
func LegacyCollections(groups []Collection) []Collection {
	var out []Collection
	for _, g := range groups {
		if len(out) == 10 {
			break
		}
		if g.Total <= 50 {
			out = append(out, g)
			continue
		}
		for i := 0; i < len(g.Places) && len(out) < 10; i += 50 {
			part := g
			part.Code = fmt.Sprintf("%s-part-%d", g.Code, i/50+1)
			part.Name = fmt.Sprintf("%s · %d/%d", g.Name, i/50+1, (g.Total+49)/50)
			part.Places = g.Places[i:min(i+50, len(g.Places))]
			part.Total = len(part.Places)
			part.Visited = 0
			part.CompletedAt = nil
			for _, item := range part.Places {
				if item.Visited {
					part.Visited++
					if item.visitedAt != nil && (part.CompletedAt == nil || item.visitedAt.After(*part.CompletedAt)) {
						part.CompletedAt = item.visitedAt
					}
				}
			}
			if part.Visited != part.Total {
				part.CompletedAt = nil
			}
			out = append(out, part)
		}
	}
	return out
}
