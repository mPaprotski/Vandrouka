// Package walks stores account-owned route snapshots and their visit evidence.
package walks

import (
	"encoding/json"
	"errors"
	"time"
)

var (
	ErrInvalid  = errors.New("invalid walk")
	ErrNotFound = errors.New("walk not found")
	ErrConflict = errors.New("walk changed on another device")
)

type Walk struct {
	ID         string          `json:"id"`
	Request    json.RawMessage `json:"request"`
	Variant    json.RawMessage `json:"variant"`
	Timezone   string          `json:"timezone"`
	Status     string          `json:"status"`
	StartedAt  time.Time       `json:"started_at"`
	PausedAt   *time.Time      `json:"paused_at"`
	PausedMS   int64           `json:"paused_ms"`
	FinishedAt *time.Time      `json:"finished_at"`
	Revision   int64           `json:"revision"`
	Stops      []Stop          `json:"stops"`
}
type Stop struct {
	PlaceID     int64      `json:"place_id"`
	Completed   bool       `json:"completed"`
	VisitID     *int64     `json:"visit_id"`
	CapturedAt  *time.Time `json:"captured_at,omitempty"`
	ConfirmedAt *time.Time `json:"confirmed_at"`
	PhotoID     *string    `json:"photo_id"`
}
type Create struct {
	ID        string          `json:"id"`
	Request   json.RawMessage `json:"request"`
	Variant   json.RawMessage `json:"variant"`
	StartedAt time.Time       `json:"started_at"`
	// Import is only supplied for the single pre-diary local record.
	Import *Legacy `json:"import,omitempty"`
}
type Legacy struct {
	Status     string           `json:"status"`
	PausedAt   *time.Time       `json:"paused_at"`
	PausedMS   int64            `json:"paused_ms"`
	FinishedAt *time.Time       `json:"finished_at"`
	Visits     map[string]int64 `json:"visits"`
}
type Action struct {
	ID         string    `json:"id"`
	Kind       string    `json:"kind"`
	ObservedAt time.Time `json:"observed_at"`
	Revision   int64     `json:"revision"`
}
type Summary struct {
	ID         string    `json:"id"`
	City       string    `json:"city"`
	Timezone   string    `json:"timezone"`
	Mode       string    `json:"travel_mode"`
	StartedAt  time.Time `json:"started_at"`
	FinishedAt time.Time `json:"finished_at"`
	ElapsedMS  int64     `json:"elapsed_ms"`
	Completed  int       `json:"completed"`
	Stops      int       `json:"stops_count"`
	Distance   float64   `json:"distance_m"`
}
type Page struct {
	Walks      []Summary `json:"walks"`
	NextCursor *string   `json:"next_cursor"`
}
