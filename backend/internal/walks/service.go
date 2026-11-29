package walks

import (
	"strings"
	"time"

	"github.com/google/uuid"
)

func validID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && len(id) == 36 && strings.EqualFold(parsed.String(), id)
}

// Normalize copies so the caller's import record remains unchanged on retries.
func normalizeCreation(in Create) (Create, error) {
	if !validID(in.ID) || in.StartedAt.IsZero() {
		return Create{}, ErrInvalid
	}
	in.ID = strings.ToLower(in.ID)
	in.StartedAt = in.StartedAt.UTC()
	if in.Import != nil {
		legacy := *in.Import
		if legacy.PausedAt != nil {
			value := legacy.PausedAt.UTC()
			legacy.PausedAt = &value
		}
		if legacy.FinishedAt != nil {
			value := legacy.FinishedAt.UTC()
			legacy.FinishedAt = &value
		}
		in.Import = &legacy
	}
	return in, nil
}

// Freshness checks follow the creation lookup, so a clock adjustment cannot
// invalidate a retry of an already committed creation.
func initialState(in Create, now time.Time) (Legacy, error) {
	state := Legacy{Status: "active"}
	if in.Import != nil {
		state = *in.Import
	}
	if in.StartedAt.After(now.Add(30*time.Second)) ||
		(state.Status != "active" && state.Status != "paused" && state.Status != "finished") ||
		(state.Status == "paused") != (state.PausedAt != nil) ||
		(state.Status == "finished") != (state.FinishedAt != nil) || state.PausedMS < 0 {
		return Legacy{}, ErrInvalid
	}
	end := now
	if state.PausedAt != nil {
		end = *state.PausedAt
	}
	if state.FinishedAt != nil {
		end = *state.FinishedAt
	}
	if end.Before(in.StartedAt) || end.After(now.Add(30*time.Second)) || state.PausedMS > elapsedMilliseconds(in.StartedAt, end) {
		return Legacy{}, ErrInvalid
	}
	return state, nil
}

func transition(walk Walk, action Action, latest, now time.Time) (Walk, error) {
	if walk.Revision != action.Revision || walk.Status == "finished" {
		return Walk{}, ErrConflict
	}
	if action.ObservedAt.Before(latest) || action.ObservedAt.After(now.Add(30*time.Second)) {
		return Walk{}, ErrInvalid
	}
	switch action.Kind {
	case "pause":
		if walk.Status != "active" {
			return Walk{}, ErrConflict
		}
		walk.Status = "paused"
		walk.PausedAt = &action.ObservedAt
	case "resume":
		if walk.Status != "paused" {
			return Walk{}, ErrConflict
		}
		walk.Status = "active"
		walk.PausedMS += elapsedMilliseconds(*walk.PausedAt, action.ObservedAt)
		walk.PausedAt = nil
	case "finish":
		walk.Status = "finished"
		walk.FinishedAt = &action.ObservedAt
		if walk.PausedAt != nil {
			walk.PausedMS += elapsedMilliseconds(*walk.PausedAt, action.ObservedAt)
			walk.PausedAt = nil
		}
	default:
		return Walk{}, ErrInvalid
	}
	return walk, nil
}

func elapsedMilliseconds(start, end time.Time) int64 {
	// Calendar timestamps may span more than time.Duration's approximately 290 years.
	return (end.UnixMicro() - start.UnixMicro()) / 1000
}
