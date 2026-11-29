package apihttp

import (
	"bytes"
	"encoding/json"
	"strings"

	"github.com/yourname/vandrouka/backend/internal/planner"
	"github.com/yourname/vandrouka/backend/internal/walks"
)

func prepareWalkCreation(body walks.Create) (walks.Create, string, []int64, error) {
	request, err := ParseGenerateRouteRequest(bytes.NewReader(body.Request))
	if err != nil {
		return body, "", nil, walks.ErrInvalid
	}
	var variant RouteVariant
	decoder := json.NewDecoder(bytes.NewReader(body.Variant))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&variant) != nil || !validWalkSnapshot(variant, request) {
		return body, "", nil, walks.ErrInvalid
	}
	// Use the existing route validator's defaults and typed numbers. Equivalent
	// offsets, numeric encodings and omitted defaults produce the same snapshot.
	canonical := map[string]any{
		"city": request.City, "start": request.Start, "start_at": request.StartAt.UTC(),
		"budget_minutes": request.BudgetMinutes, "pace": request.Pace,
		"categories": request.Categories, "seed": request.Seed,
		"travel_mode": request.TravelMode, "include_geometry": request.IncludeGeometry,
	}
	if request.MaxDistanceM != nil {
		canonical["max_distance_m"] = *request.MaxDistanceM
	}
	if request.MaxStops != nil {
		canonical["max_stops"] = *request.MaxStops
	}
	if request.TicketBudgetMinor != nil {
		canonical["ticket_budget_minor"] = *request.TicketBudgetMinor
	}
	ids := make([]int64, 0, len(variant.Stops))
	for i := range variant.Stops {
		stop := &variant.Stops[i]
		stop.Arrival = stop.Arrival.UTC()
		stop.Departure = stop.Departure.UTC()
		ids = append(ids, stop.PlaceID)
	}
	body.Request, err = json.Marshal(canonical)
	if err != nil {
		return body, "", nil, walks.ErrInvalid
	}
	body.Variant, err = json.Marshal(variant)
	if err != nil {
		return body, "", nil, walks.ErrInvalid
	}
	return body, request.City, ids, nil
}

func validWalkSnapshot(v RouteVariant, request ValidatedGenerateRouteRequest) bool {
	if strings.TrimSpace(v.VariantID) == "" || len(v.VariantID) > 200 || len(v.Stops) < 1 || len(v.Stops) > 100 {
		return false
	}
	switch planner.Profile(v.Profile) {
	case planner.ProfileBestMatch, planner.ProfileMorePlaces, planner.ProfileLessWalking, planner.ProfileBudget:
	default:
		return false
	}
	seenLabels := map[string]bool{}
	for _, label := range v.Labels {
		if seenLabels[label] {
			return false
		}
		seenLabels[label] = true
		switch planner.Label(label) {
		case planner.LabelBestMatch, planner.LabelMorePlaces, planner.LabelLessWalking, planner.LabelBudget:
		default:
			return false
		}
	}
	seen := map[int64]bool{}
	current := request.StartAt
	var distance, walking, visiting float64
	var hours, prices, unverified int
	for _, stop := range v.Stops {
		if stop.PlaceID < 1 || seen[stop.PlaceID] || strings.TrimSpace(stop.Name) == "" || len(stop.Name) > 500 ||
			stop.Arrival.IsZero() || stop.Departure.Before(stop.Arrival) || stop.VisitSeconds < 0 ||
			!responseNumber(stop.IncomingLeg.DistanceM) || !responseNumber(stop.IncomingLeg.WalkSeconds) ||
			!finiteCoordinate(stop.Location.Lat) || !finiteCoordinate(stop.Location.Lon) ||
			stop.Location.Lat < -90 || stop.Location.Lat > 90 || stop.Location.Lon < -180 || stop.Location.Lon > 180 {
			return false
		}
		if !responseNear(stop.Arrival.Sub(current).Seconds(), stop.IncomingLeg.WalkSeconds) ||
			!responseNear(stop.Departure.Sub(stop.Arrival).Seconds(), float64(stop.VisitSeconds)) {
			return false
		}
		seen[stop.PlaceID] = true
		distance += stop.IncomingLeg.DistanceM
		walking += stop.IncomingLeg.WalkSeconds
		visiting += float64(stop.VisitSeconds)
		current = stop.Departure
		if stop.HoursUnconfirmed {
			hours++
		}
		if stop.PriceUnconfirmed {
			prices++
		}
		if stop.HoursUnconfirmed || stop.PriceUnconfirmed {
			unverified++
		}
	}
	totals := v.Totals
	if totals.StopsCount != len(v.Stops) || totals.CostMinor < 0 || totals.CostMinor > MaxRouteSeed || totals.Currency != "BYN" ||
		!responseNear(totals.DistanceM, distance) || !responseNear(totals.WalkSeconds, walking) ||
		!responseNear(float64(totals.VisitSeconds), visiting) || !responseNear(totals.TotalSeconds, current.Sub(request.StartAt).Seconds()) ||
		totals.UnverifiedStopsCount != unverified || totals.CostComplete != (prices == 0) ||
		v.Explanation.HoursUnconfirmedCount != hours || v.Explanation.PricesUnconfirmedCount != prices {
		return false
	}
	if totals.TotalSeconds > float64(request.BudgetMinutes)*60 ||
		(request.MaxDistanceM != nil && distance > *request.MaxDistanceM) ||
		(request.MaxStops != nil && len(v.Stops) > *request.MaxStops) ||
		(request.TicketBudgetMinor != nil && totals.CostMinor > *request.TicketBudgetMinor) {
		return false
	}
	for category, count := range v.Explanation.CategoryCounts {
		if category == "" || count < 0 || count > len(v.Stops) {
			return false
		}
	}
	if v.Geometry != nil && (v.Geometry.Format != "polyline6" || len(v.Geometry.Segments) > 101) {
		return false
	}
	return true
}
