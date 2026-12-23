import csv
import hashlib
import json
import unittest
from contextlib import chdir
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from seismic_bi_stream import igp_seismic_stream as feed


HEADER = (
    "objectid,code,event_ts_et,event_date_et,event_time_et,event_ts_utc,lat,lon,"
    "magnitud,prof,profundidad,intensidad,departamento,referencia,ultimo,reporte,ingested_at_utc"
).split(",")
STATE = Path("data/state.json")
META = Path("docs/data/dashboard_meta.json")
EVENT = {"objectid": 2534, "code": "2026-876", "fechaevento": 1797901508000,
         "magnitud": 3.6, "ref": "San Gabán, Carabaya"}


class FeedMetadataTest(unittest.TestCase):
    def setUp(self):
        # Exercise the real SQLite and CSV exporters away from checked-in files.
        self.enterContext(chdir(self.enterContext(TemporaryDirectory())))
        self.enterContext(patch.object(feed, "fetch_layer_metadata", return_value={"fields": []}))
        self.query = self.enterContext(patch.object(feed, "http_get_json"))
        self.query.return_value = {"features": [{"attributes": EVENT}]}
        self.now = self.enterContext(patch.object(feed, "utc_now_iso", return_value="2026-12-22T16:13:27Z"))

    def refresh(self, *, skip_live=False):
        return feed.run_once(
            db_path=Path("data/db"), state_path=STATE, output_dir=Path("exports"),
            batch_size=500, preview_rows=500, timeout_seconds=30, insecure_skip_verify=False,
            historical_source=None, historical_refresh_hours=24, force_historical_refresh=False,
            historical_start_year=None, historical_end_year=None, reportes_base_url=None,
            reportes_start_year=2020, reportes_end_year=None, reportes_refresh_hours=24,
            force_reportes_refresh=False, skip_reportes_fetch=False, skip_live_fetch=skip_live,
        )

    def test_published_mirrors_match_and_heartbeat_can_advance_without_new_event(self):
        run = self.refresh()
        data = run.site_csv_path.read_bytes()
        self.assertEqual(data, run.curated_csv_path.read_bytes())
        with run.site_csv_path.open(newline="", encoding="utf-8") as f:
            header, event = csv.reader(f)
        self.assertEqual(header, HEADER)
        self.assertEqual(len(event), 17)
        meta = json.loads(META.read_text())
        self.assertEqual(meta["csv_sha256"], hashlib.sha256(data).hexdigest())
        self.assertEqual(meta["last_run_utc"], self.now.return_value)
        self.assertEqual(meta["last_run_utc"], feed.load_state(STATE)["last_run_utc"])
        self.assertEqual(meta["degraded_sources"], [])
        self.query.return_value = {"features": []}
        self.now.return_value = "2026-12-22T16:23:27Z"
        self.refresh()
        later = json.loads(META.read_text())
        self.assertEqual(later["last_run_utc"], self.now.return_value)
        self.assertEqual(later["csv_sha256"], meta["csv_sha256"])
        self.assertEqual(later["latest_event"], meta["latest_event"])

    def test_offline_rebuild_cannot_create_or_advance_a_live_heartbeat(self):
        self.refresh(skip_live=True)
        self.assertIsNone(json.loads(META.read_text())["last_run_utc"])
        self.refresh()
        previous = feed.load_state(STATE)["last_run_utc"]
        self.now.return_value = "2026-12-22T18:00:00Z"
        self.refresh(skip_live=True)
        self.assertEqual(feed.load_state(STATE)["last_run_utc"], previous)
        self.assertEqual(json.loads(META.read_text())["last_run_utc"], previous)

    def test_bad_backfill_never_publishes_a_heartbeat(self):
        for response in ({}, {"features": []}, {"features": [{"attributes": {"objectid": 1}}]}):
            with self.subTest(response=response):
                self.query.return_value = response
                with self.assertRaises(RuntimeError):
                    self.refresh()
                self.assertFalse(STATE.exists())
                self.assertFalse(META.exists())

    def test_export_failure_preserves_previous_heartbeat(self):
        self.refresh()
        previous = (STATE.read_bytes(), META.read_bytes())
        self.now.return_value = "2026-12-22T18:00:00Z"
        self.query.return_value = {"features": []}
        with patch.object(feed, "export_geojson", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self.refresh()
        self.assertEqual((STATE.read_bytes(), META.read_bytes()), previous)

    def test_optional_source_errors_only_publish_source_names_in_dashboard_metadata(self):
        with patch.object(feed, "import_historical_source", side_effect=OSError("private source")), \
             patch.object(feed, "import_reportes_source", side_effect=OSError("private endpoint")):
            self.refresh()
        self.assertEqual(json.loads(META.read_text())["degraded_sources"], ["historical", "reportes"])
        self.assertNotIn("private", META.read_text())
