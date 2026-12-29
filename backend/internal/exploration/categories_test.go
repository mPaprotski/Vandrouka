package exploration

import (
	"testing"
	"time"
)

func TestCategoryCompatibility(t *testing.T) {
	now := time.Now()
	g := Collection{Total: 54, Visited: 50, Places: make([]CollectionPlace, 54)}
	for i := 0; i < 50; i++ {
		g.Places[i] = CollectionPlace{Visited: true, visitedAt: &now}
	}
	parts := LegacyCollections([]Collection{g})
	if len(parts) != 2 || parts[0].Visited != 50 || parts[0].CompletedAt == nil || parts[1].Total != 4 || parts[1].CompletedAt != nil || parts[0].Code == parts[1].Code {
		t.Fatal("invalid split")
	}
	if len(LegacyCollections(make([]Collection, 11))) != 10 {
		t.Fatal("legacy limit")
	}
}
