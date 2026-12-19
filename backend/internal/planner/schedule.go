package planner

import "time"

// CanVisit checks that the entire visit fits inside one opening interval.
// arrival must use the city's timezone. Unknown hours permit a visit, but the
// caller must flag it as unconfirmed. A dated exception takes precedence even
// when regular hours are unknown.
func CanVisit(place Place, arrival time.Time) bool {
	if arrival.IsZero() || place.VisitMinutes <= 0 || place.VisitMinutes > 1440 {
		return false
	}
	return fits(place, arrival, arrival)
}

// MayVisit rejects only impossible visits. Ignore travel and other stops.
// Across timezone transitions keep candidates for the exact planner.
func MayVisit(req Request, p Place) bool {
	if req.StartAt.IsZero() || req.BudgetMinutes <= 0 || req.BudgetMinutes > 7*1440 || p.VisitMinutes <= 0 || p.VisitMinutes > 1440 {
		return true
	}
	if limit := req.MaxTicketCostMinor; limit != nil && *limit >= 0 && p.PriceKnown && p.TicketCostMinor > *limit {
		return false
	}
	latest := req.StartAt.Add(time.Duration(req.BudgetMinutes-p.VisitMinutes) * time.Minute)
	if latest.Before(req.StartAt) {
		return false
	}
	_, transition := req.StartAt.ZoneBounds()
	if !transition.IsZero() && !transition.After(latest) {
		return true
	}
	for day := req.StartAt; !day.After(latest); {
		if fits(p, day, latest) {
			return true
		}
		y, m, d := day.Date()
		next := time.Date(y, m, d+1, 0, 0, 0, 0, day.Location())
		if !next.After(day) {
			return true
		}
		day = next
	}
	return false
}

// fits checks possible arrivals on the local date of arrival.
func fits(place Place, arrival, latest time.Time) bool {
	var intervals []Interval
	exception := false
	if len(place.Schedule.Exceptions) > 0 {
		intervals, exception = place.Schedule.Exceptions[arrival.Format("2006-01-02")]
	}
	if !exception {
		if !place.Schedule.Known {
			return true
		}
		intervals = place.Schedule.Weekly[arrival.Weekday()]
	}
	year, month, day := arrival.Date()

	for _, interval := range intervals {
		if interval.OpenMinute < 0 || interval.CloseMinute > 1440 || interval.OpenMinute >= interval.CloseMinute {
			continue
		}
		opening := time.Date(year, month, day, interval.OpenMinute/60, interval.OpenMinute%60, 0, 0, arrival.Location())
		closing := time.Date(year, month, day, interval.CloseMinute/60, interval.CloseMinute%60, 0, 0, arrival.Location())
		start := arrival
		if opening.After(start) {
			start = opening
		}
		if !start.After(latest) && !start.Add(time.Duration(place.VisitMinutes)*time.Minute).After(closing) {
			return true
		}
	}
	return false
}
