"""Gate scheduled refreshes and verify the staged feed before publishing it."""

import argparse
import csv
import hashlib
import json
import time
from datetime import datetime, timedelta
from pathlib import Path


STATE = Path("seismic_bi_stream/data/state.json")
META = Path("docs/data/dashboard_meta.json")
SITE_CSV = Path("docs/data/earthquakes_live_curated.csv")
EXPORT = Path("seismic_bi_stream/exports/earthquakes_live_curated.csv")
# Suppress overlapping timers but allow for runner startup and ingestion within a 5m tick.
REUSE_SECONDS = 3 * 60
HEADER = (
    "objectid,code,event_ts_et,event_date_et,event_time_et,event_ts_utc,lat,lon,"
    "magnitud,prof,profundidad,intensidad,departamento,referencia,ultimo,reporte,ingested_at_utc"
).split(",")


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError("Missing UTC timestamp")
    parsed = datetime.fromisoformat(value)
    if parsed.utcoffset() != timedelta(0) or parsed.strftime("%Y-%m-%dT%H:%M:%SZ") != value:
        raise ValueError("Expected UTC timestamp")
    return parsed.timestamp()


def previous_age(root, now):
    try:
        state = json.loads((root / STATE).read_text(encoding="utf-8"))
        age = now - timestamp(state["last_run_utc"])
        return age if age >= 0 else None
    except (OSError, KeyError, TypeError, ValueError):
        return None


def validate(root, now, *, started, previous_count=0):
    state = json.loads((root / STATE).read_text(encoding="utf-8"))
    meta = json.loads((root / META).read_text(encoding="utf-8"))
    heartbeat = timestamp(state["last_run_utc"])
    generated = timestamp(meta["generated_at_utc"])
    if meta["last_run_utc"] != state["last_run_utc"] or not started <= heartbeat <= generated <= now:
        raise ValueError("Invalid or inconsistent heartbeat and generation times")
    if meta["degraded_sources"] != []:
        raise ValueError(f"Degraded source(s): {meta['degraded_sources']}")
    data = (root / SITE_CSV).read_bytes()
    if data != (root / EXPORT).read_bytes() or hashlib.sha256(data).hexdigest() != meta["csv_sha256"]:
        raise ValueError("CSV mirrors or metadata checksum disagree")
    with (root / SITE_CSV).open(encoding="utf-8", newline="") as f:
        rows = csv.reader(f, strict=True)
        if next(rows, None) != HEADER:
            raise ValueError("Unexpected curated CSV header")
        count = 0
        for count, row in enumerate(rows, start=1):
            if len(row) != len(HEADER):
                raise ValueError(f"Expected 17 columns on row {count}")
            if count == 1 and row[5] != meta["latest_event"]["event_ts_utc"]:
                raise ValueError("CSV and metadata latest events disagree")
    if not count or count != meta["row_count"]:
        raise ValueError("Empty CSV or metadata row count mismatch")
    if count < previous_count * 0.9:
        raise ValueError(f"Feed lost over 10% of its rows ({previous_count} to {count})")
    return state["last_run_utc"], count


def recently_published(root, now):
    # Inconsistent, legacy, missing or future-dated data must never suppress recovery.
    try:
        stamp, _ = validate(root, now, started=now - REUSE_SECONDS)
        return now - timestamp(stamp) < REUSE_SECONDS
    except (OSError, KeyError, TypeError, ValueError, csv.Error):
        return False


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--started", type=int)
    args = parser.parse_args()
    now = time.time()
    if args.candidate is None:
        age = previous_age(Path.cwd(), now)
        print(f"previous_minutes={age / 60:.1f}" if age is not None else "previous_minutes=unknown")
        print(f"recent={'true' if recently_published(Path.cwd(), now) else 'false'}")
    else:
        if args.started is None:
            parser.error("--candidate requires --started")
        # Compare with the untouched checkout, never with an earlier failed attempt.
        baseline = SITE_CSV if SITE_CSV.exists() else EXPORT
        with baseline.open(encoding="utf-8", newline="") as f:
            previous = sum(1 for _ in csv.reader(f)) - 1
        stamp, size = validate(args.candidate, now, started=max(args.started, now - 300),
                               previous_count=previous)
        print(f"heartbeat={stamp}")
        print(f"rows={size}")
