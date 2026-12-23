import csv
import hashlib
import json
import sys
import unittest
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".github/scripts"))
import validate_feed as gate


class PublishValidationTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.stamp = "2026-12-22T16:13:27Z"
        self.when = datetime.fromisoformat(self.stamp).timestamp()
        for path in (gate.STATE, gate.META, gate.EXPORT):
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        self.state = self.root / gate.STATE
        self.meta = self.root / gate.META
        self.state.write_text(json.dumps({"last_run_utc": self.stamp}))
        self.data = self.root / gate.SITE_CSV
        self.event = "2026-12-22T01:05:08Z"
        self.row = ["2534", "2026-876", "", "", "", self.event, "-13", "-70.54",
                    "3.6", "12", "", "", "PUNO", "San Gabán, Carabaya", "1", "876", self.stamp]
        self.write_feed(gate.HEADER, self.row)

    def write_feed(self, header, row):
        with self.data.open("w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows([header, row])
        data = self.data.read_bytes()
        (self.root / gate.EXPORT).write_bytes(data)
        self.fields = dict(last_run_utc=self.stamp, generated_at_utc="2026-12-22T16:13:29Z",
                           degraded_sources=[], csv_sha256=hashlib.sha256(data).hexdigest(),
                           row_count=1, latest_event={"event_ts_utc": self.event})
        self.meta.write_text(json.dumps(self.fields))

    def test_quiet_day_with_fresh_heartbeat(self):
        result = gate.validate(self.root, self.when + 5, started=self.when, previous_count=1)
        self.assertEqual(result, (self.stamp, 1))
        self.assertEqual(gate.previous_age(self.root, self.when + 80), 80)
        self.assertTrue(gate.recently_published(self.root, self.when + 179))
        self.assertFalse(gate.recently_published(self.root, self.when + 180))
        self.assertFalse(gate.recently_published(self.root, self.when + 300))
        self.assertFalse(gate.recently_published(self.root, self.when - 10))

    def test_no_reuse_of_previous_or_damaged_heartbeat(self):
        with self.assertRaises(ValueError):
            gate.validate(self.root, self.when + 5, started=self.when + 1)
        for value in ("invalid", None, "2026-12-22T16:13:27", "2026-12-22T16:13:28Z"):
            self.state.write_text(json.dumps({"last_run_utc": value}))
            self.assertFalse(gate.recently_published(self.root, self.when + 5))
        self.state.unlink()
        self.assertIsNone(gate.previous_age(self.root, self.when + 5))
        self.assertFalse(gate.recently_published(self.root, self.when + 5))

    def test_rejects_degradation_hash_and_metadata_mismatches(self):
        for change in ({"degraded_sources": ["reportes"]}, {"csv_sha256": "wrong"},
                       {"row_count": 2}, {"latest_event": {"event_ts_utc": self.stamp}},
                       {"generated_at_utc": self.event}):
            with self.subTest(change=change):
                self.meta.write_text(json.dumps(self.fields | change))
                self.assertFalse(gate.recently_published(self.root, self.when + 5))

    def test_truncation_and_column_changes_block_publication(self):
        with self.assertRaisesRegex(ValueError, "10%"):
            gate.validate(self.root, self.when + 5, started=self.when, previous_count=10)
        (self.root / gate.EXPORT).write_bytes(b"partial")
        self.assertFalse(gate.recently_published(self.root, self.when + 5))
        self.write_feed(gate.HEADER[::-1], self.row)
        self.assertFalse(gate.recently_published(self.root, self.when + 5))
        self.write_feed(gate.HEADER, self.row[:-1])
        self.assertFalse(gate.recently_published(self.root, self.when + 5))
