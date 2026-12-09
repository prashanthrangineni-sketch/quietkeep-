#!/usr/bin/env bash
# Privacy test (master plan 3.7): every private table must refuse other
# accounts' rows. Builds a throw-away local database from
#   tests/rls/supabase-shim.sql       (the bits of Supabase we need)
#   supabase/schema/live-baseline.sql (the live structure, no rows)
#   supabase/migrations/*.sql         (every migration in the repo, in order)
# then runs tests/rls/isolation-check.sql and compares the result with the
# short, reasoned list of shared tables in tests/rls/shared-tables.json.
#
# Usage:
#   bash scripts/rls/run-rls-test.sh                               # starts its own Postgres
#   DATABASE_URL=postgres://... bash scripts/rls/run-rls-test.sh   # an EMPTY throw-away database
#
# Never point DATABASE_URL at the live database: the script creates roles and
# writes test rows.
set -euo pipefail
cd "$(dirname "$0")/../.."

if [ -z "${DATABASE_URL:-}" ]; then
  PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
  [ -n "$PGBIN" ] || { echo "No local Postgres found and no DATABASE_URL given."; exit 1; }
  DIR="$(mktemp -d)"; chmod 777 "$DIR"
  RUN=""; if [ "$(id -u)" = "0" ]; then RUN="runuser -u postgres --"; fi
  $RUN "$PGBIN/initdb" -D "$DIR/data" -A trust -U postgres >/dev/null
  $RUN "$PGBIN/pg_ctl" -D "$DIR/data" -o "-p 55439 -k $DIR -c listen_addresses=''" -l "$DIR/log" -w start >/dev/null
  trap '$RUN "$PGBIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true' EXIT
  export DATABASE_URL="postgresql://postgres@/postgres?host=$DIR&port=55439"
fi

PSQL=(psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f tests/rls/supabase-shim.sql >/dev/null
"${PSQL[@]}" -f supabase/schema/live-baseline.sql >/dev/null

# The baseline is the live structure at the moment it was captured, so it
# already holds every migration that was live then. On top of it go the
# migration files dated after the capture (the changes waiting to be applied),
# oldest first. pg_cron and pg_net are Supabase add-ons a plain Postgres does
# not have; the shim provides stand-ins, so only their "create extension"
# lines are skipped. Nothing else in a migration is changed.
STAMP="$(sed -n 's/^-- baseline-captured-at: \([0-9]*\).*/\1/p' supabase/schema/live-baseline.sql | head -1)"
[ -n "$STAMP" ] || { echo "live-baseline.sql has no capture stamp"; exit 1; }
for m in $(ls supabase/migrations/*.sql | sort); do
  digits="$(basename "$m" | sed -E 's/^([0-9]+).*/\1/')"
  padded="$(printf '%-14s' "$digits" | tr ' ' 0)"
  if [ "$padded" \< "$STAMP" ] || [ "$padded" = "$STAMP" ]; then continue; fi
  echo "applying $m"
  if ! out=$(sed -E 's/^\s*create extension if not exists (pg_cron|pg_net)\b.*$/-- (skipped in the privacy test: platform extension)/I' "$m" | "${PSQL[@]}" -1 2>&1); then
    echo "MIGRATION FAILED: $m"; echo "$out" | tail -5; exit 1
  fi
done
"${PSQL[@]}" -c "grant all on all tables in schema public to service_role" >/dev/null

RESULT="$(mktemp)"
"${PSQL[@]}" -A -t -F '|' -f tests/rls/isolation-check.sql > "$RESULT"
node tests/rls/compare.mjs "$RESULT"

# Own-row writes and the Find & Connect look-up (4 Dec 2026). Fails the run on any broken rule.
"${PSQL[@]}" -A -t -f tests/rls/own-rows-and-lookup.sql
