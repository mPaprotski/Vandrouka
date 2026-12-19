package planner

import (
	"testing"
	"time"
)

func TestMayVisit(t *testing.T) {
	zero := int64(0)
	r := Request{StartAt: time.Date(2026, 10, 24, 23, 45, 0, 0, time.FixedZone("local", 10800)), BudgetMinutes: 30, MaxTicketCostMinor: &zero}
	p := Place{VisitMinutes: 10, TicketCostMinor: 1}
	check := func(label string, want bool) {
		t.Helper()
		if MayVisit(r, p) != want {
			t.Errorf("%s want %t", label, want)
		}
	}
	check("unknown price and hours", true)
	p.PriceKnown = true
	check("over budget", false)
	p.TicketCostMinor = 0
	p.Schedule.Exceptions = map[string][]Interval{"2026-10-24": nil, "2026-10-25": {{5, 15}}}
	check("next day exact deadline", true)
	r.BudgetMinutes--
	check("late opening", false)
	p.Schedule.Known = true
	p.Schedule.Weekly = map[time.Weekday][]Interval{time.Saturday: {{0, 1440}}}
	check("exception overrides weekly", false)
	delete(p.Schedule.Exceptions, "2026-10-24")
	check("weekly", true)
	p.VisitMinutes = 30
	check("too long", false)
}
