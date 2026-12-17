package quests

import (
	"math"
	"testing"
)

func TestCustomPointValidation(t *testing.T) {
	for _, tc := range []struct {
		name  string
		point *CustomPoint
		place int64
		valid bool
	}{
		{"custom", &CustomPoint{" Арка ", 53.9, 27.56}, 0, true},
		{"catalog", nil, 1, true},
		{"both", &CustomPoint{"Арка", 53.9, 27.56}, 1, false},
		{"neither", nil, 0, false},
		{"latitude", &CustomPoint{"Арка", 91, 0}, 0, false},
		{"longitude", &CustomPoint{"Арка", 0, -181}, 0, false},
		{"nan", &CustomPoint{"Арка", math.NaN(), 0}, 0, false},
		{"infinite", &CustomPoint{"Арка", 0, math.Inf(1)}, 0, false},
		{"empty", &CustomPoint{" ", 0, 0}, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			steps := []Step{{PlaceID: tc.place, CustomPoint: tc.point}}
			got, err := validateDraft(SaveInput{Steps: &steps})
			if (err == nil) != tc.valid {
				t.Fatalf("valid=%v, error=%v", tc.valid, err)
			}
			if tc.name == "custom" && got.Steps[0].CustomPoint.Name != "Арка" {
				t.Fatal("name was not normalized")
			}
		})
	}
	steps := []Step{{CustomPoint: &CustomPoint{"Первая", 0, 0}}, {CustomPoint: &CustomPoint{"Вторая", 1, 1}}}
	if _, err := validateDraft(SaveInput{Steps: &steps}); err != nil {
		t.Fatal(err)
	}
}
