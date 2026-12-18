// Package migrations exposes the versioned Minsk dataset to the offline importer.
package migrations

import (
	_ "embed"
	"fmt"
	"strings"
)

//go:embed 000031_minsk_catalog.sql
var minsk31 string

// MinskCatalog returns only the dollar-quoted JSON. Never execute migration SQL on import.
func MinskCatalog() (string, error) {
	_, tail, ok := strings.Cut(minsk31, "$catalog$")
	data, _, closed := strings.Cut(tail, "$catalog$")
	if !ok || !closed {
		return "", fmt.Errorf("missing catalog JSON in migration 31")
	}
	return data, nil
}
