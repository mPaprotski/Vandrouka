#!/bin/sh
set -eu
# Goose holds a PostgreSQL session lock; the API starts only after migrations succeed.
/migrate up
exec /api
