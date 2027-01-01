"""Private development endpoint for HushGlow firmware snapshots."""

import argparse
from contextlib import closing
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import re
import sqlite3
from time import time
from urllib.parse import parse_qs


DEVICE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
MAX_BODY_BYTES = 8192
HOUR_MS = 3_600_000
TRAFFIC_HOURS = 24
ACTIVITY_WINDOW_MS = 24 * HOUR_MS
MAX_SAMPLE_GAP_MS = 10_000
SIGNALS = ("ir1", "ir2", "ir3", "ir4", "led1", "led2", "led3")
COUNTERS = (
    "uptime_ms", "vehicles_on_road", "pending_entries", "vehicles_ltr",
    "vehicles_rtl", "entries_ltr", "entries_rtl", "exits_ltr", "exits_rtl",
    "total_entries", "total_exits", "returns", "warnings",
)
MEASUREMENTS = (
    "last_speed_ltr_mps", "last_speed_rtl_mps", "power_w", "energy_wh",
    "baseline_wh", "savings_percent",
)


def decode_snapshot(body):
    data = json.loads(body)
    if not isinstance(data, dict):
        raise ValueError("Expected a JSON object")

    device_id = data.get("device_id")
    if not isinstance(device_id, str) or not DEVICE_ID.fullmatch(device_id):
        raise ValueError("Invalid device_id")
    if type(data.get("wifi_connected")) is not bool:
        raise ValueError("wifi_connected must be a boolean")
    for field in SIGNALS:
        if type(data.get(field)) is not int or data[field] not in (0, 1):
            raise ValueError(f"{field} must be 0 or 1")
    for field in COUNTERS:
        if type(data.get(field)) is not int or not 0 <= data[field] <= 0xFFFFFFFF:
            raise ValueError(f"{field} must be an unsigned 32-bit integer")
    if type(data.get("active_lights")) is not int or not 0 <= data["active_lights"] <= 3:
        raise ValueError("active_lights must be an integer from 0 to 3")
    for field in MEASUREMENTS:
        value = data.get(field)
        if type(value) not in (int, float) or not 0 <= value < float("inf"):
            raise ValueError(f"{field} must be a finite nonnegative number")
    if data["savings_percent"] > 100:
        raise ValueError("savings_percent must not exceed 100")

    fields = ("device_id", "wifi_connected", "active_lights", *SIGNALS, *COUNTERS, *MEASUREMENTS)
    return {field: data[field] for field in fields}


def record_traffic(db, snapshot, received_ms):
    device = snapshot["device_id"]
    counters = (snapshot["uptime_ms"], snapshot["entries_ltr"], snapshot["entries_rtl"])
    previous = db.execute(
        "SELECT received_ms, uptime_ms, entries_ltr, entries_rtl FROM traffic_cursor WHERE device_id = ?",
        (device,),
    ).fetchone()
    if previous is not None and counters == previous[1:]:
        return

    hour = received_ms // HOUR_MS * HOUR_MS
    if previous is not None:
        elapsed = received_ms - previous[0]
        uptime_delta, left, right = (new - old for new, old in zip(counters, previous[1:]))
        # Do not allocate unknown counts across gaps, reboots, or hour boundaries.
        if (0 < elapsed <= MAX_SAMPLE_GAP_MS and 0 < uptime_delta <= MAX_SAMPLE_GAP_MS
                and previous[0] >= hour and left >= 0 and right >= 0):
            db.execute(
                """INSERT INTO traffic_hours VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(device_id, hour_ms) DO UPDATE SET
                       entries_ltr = traffic_hours.entries_ltr + excluded.entries_ltr,
                       entries_rtl = traffic_hours.entries_rtl + excluded.entries_rtl,
                       observed_ms = min(?, traffic_hours.observed_ms + excluded.observed_ms)""",
                (device, hour, left, right, elapsed, HOUR_MS),
            )
    if previous is None or previous[0] < hour:
        db.execute("DELETE FROM traffic_hours WHERE hour_ms < ?", (hour - (TRAFFIC_HOURS - 1) * HOUR_MS,))
    db.execute(
        """INSERT INTO traffic_cursor VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(device_id) DO UPDATE SET received_ms = excluded.received_ms,
               uptime_ms = excluded.uptime_ms, entries_ltr = excluded.entries_ltr,
               entries_rtl = excluded.entries_rtl""",
        (device, received_ms, *counters),
    )


class TelemetryHandler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except sqlite3.Error as error:
            self.log_error("Telemetry database error: %s", error)
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Telemetry storage unavailable"})

    def send_json(self, status, data):
        body = json.dumps(data, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if self.path == "/healthz":
            with closing(sqlite3.connect(self.server.database)) as db:
                db.execute("SELECT 1 FROM latest_telemetry LIMIT 1").fetchone()
            self.send_json(HTTPStatus.OK, {"status": "ok"})
            return

        prefix = "/api/activity/"
        if path.startswith(prefix):
            device_id = path.removeprefix(prefix)
            if DEVICE_ID.fullmatch(device_id):
                self.send_activity(device_id, query)
                return

        prefix = "/api/traffic/"
        if self.path.startswith(prefix):
            device_id = self.path.removeprefix(prefix)
            if DEVICE_ID.fullmatch(device_id):
                self.send_traffic(device_id)
                return

        prefix = "/api/telemetry/"
        device_id = self.path.removeprefix(prefix)
        if not self.path.startswith(prefix) or not DEVICE_ID.fullmatch(device_id):
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})
            return

        with closing(sqlite3.connect(self.server.database)) as db:
            result = db.execute(
                "SELECT payload FROM latest_telemetry WHERE device_id = ?", (device_id,)
            ).fetchone()
        if result is None:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "No reading for this device"})
            return
        self.send_json(HTTPStatus.OK, json.loads(result[0]))

    def send_activity(self, device_id, query):
        params = parse_qs(query, keep_blank_values=True)
        after = 0
        if query:
            values = params.get("after", [])
            if set(params) != {"after"} or len(values) != 1 or not re.fullmatch(r"[0-9]{1,15}", values[0]):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Expected a single millisecond timestamp in after"})
                return
            after = int(values[0])
        now = int(time() * 1000)
        if after > now:
            self.send_json(HTTPStatus.CONFLICT, {"error": "Activity cursor is ahead of the server clock"})
            return
        with closing(sqlite3.connect(self.server.database)) as db:
            points = db.execute(
                """SELECT received_ms, uptime_ms, vehicles, lights FROM road_activity
                   WHERE device_id = ? AND received_ms >= ? AND received_ms <= ? ORDER BY received_ms""",
                (device_id, max(now - ACTIVITY_WINDOW_MS, after + 1), now),
            ).fetchall()
        self.send_json(HTTPStatus.OK, {"device_id": device_id, "now_ms": now, "points": points})

    def send_traffic(self, device_id):
        current_hour = int(time() * 1000) // HOUR_MS * HOUR_MS
        first_hour = current_hour - (TRAFFIC_HOURS - 1) * HOUR_MS
        with closing(sqlite3.connect(self.server.database)) as db:
            rows = db.execute(
                """SELECT hour_ms, entries_ltr, entries_rtl, observed_ms FROM traffic_hours
                   WHERE device_id = ? AND hour_ms BETWEEN ? AND ? ORDER BY hour_ms""",
                (device_id, first_hour, current_hour),
            ).fetchall()
        self.send_json(HTTPStatus.OK, {
            "device_id": device_id,
            "current_hour_ms": current_hour,
            "hours": [
                {"hour_ms": hour, "entries_ltr": left, "entries_rtl": right, "observed_ms": observed}
                for hour, left, right, observed in rows
            ],
        })

    def do_POST(self):
        if self.path != "/api/telemetry":
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "Expected application/json"})
            return
        length = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"[0-9]+", length):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length"})
            return
        length = length.lstrip("0") or "0"
        if len(length) > 4 or int(length) > MAX_BODY_BYTES:
            self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Snapshot exceeds 8 KiB"})
            return

        body = self.rfile.read(int(length))
        if len(body) != int(length):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Incomplete request body"})
            return
        try:
            snapshot = decode_snapshot(body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON"})
            return
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            return

        with closing(sqlite3.connect(self.server.database)) as db, db:
            received_ms = int(time() * 1000)
            db.execute(
                """INSERT INTO latest_telemetry (device_id, payload) VALUES (?, ?)
                   ON CONFLICT(device_id) DO UPDATE SET payload = excluded.payload""",
                (snapshot["device_id"], json.dumps(snapshot, allow_nan=False)),
            )
            db.execute(
                """INSERT OR IGNORE INTO road_activity
                   SELECT ?, ?, ?, ?, ?
                   WHERE NOT EXISTS (
                     SELECT 1 FROM traffic_cursor WHERE device_id = ? AND uptime_ms = ?
                   )""",
                (snapshot["device_id"], received_ms // 1000 * 1000, snapshot["uptime_ms"],
                 snapshot["vehicles_on_road"], snapshot["active_lights"], snapshot["device_id"], snapshot["uptime_ms"]),
            )
            db.execute("DELETE FROM road_activity WHERE received_ms < ?", (received_ms - ACTIVITY_WINDOW_MS,))
            record_traffic(db, snapshot, received_ms)
        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()


class TelemetryServer(HTTPServer):
    def __init__(self, database, port=8080):
        self.database = database
        with closing(sqlite3.connect(database)) as db, db:
            db.execute(
                """CREATE TABLE IF NOT EXISTS latest_telemetry (
                       device_id TEXT PRIMARY KEY, payload TEXT NOT NULL
                   )"""
            )
            db.executescript(
                """CREATE TABLE IF NOT EXISTS traffic_hours (
                       device_id TEXT NOT NULL, hour_ms INTEGER NOT NULL,
                       entries_ltr INTEGER NOT NULL, entries_rtl INTEGER NOT NULL,
                       observed_ms INTEGER NOT NULL, PRIMARY KEY (device_id, hour_ms)
                   );
                   CREATE INDEX IF NOT EXISTS traffic_hours_retention ON traffic_hours (hour_ms);
                   CREATE TABLE IF NOT EXISTS traffic_cursor (
                       device_id TEXT PRIMARY KEY, received_ms INTEGER NOT NULL, uptime_ms INTEGER NOT NULL,
                       entries_ltr INTEGER NOT NULL, entries_rtl INTEGER NOT NULL
                   );
                   CREATE TABLE IF NOT EXISTS road_activity (
                       device_id TEXT NOT NULL, received_ms INTEGER NOT NULL, uptime_ms INTEGER NOT NULL,
                       vehicles INTEGER NOT NULL, lights INTEGER NOT NULL, PRIMARY KEY (device_id, received_ms)
                   ) WITHOUT ROWID;
                   CREATE INDEX IF NOT EXISTS road_activity_retention ON road_activity (received_ms);"""
            )
        super().__init__(("127.0.0.1", port), TelemetryHandler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, help="Path to the SQLite database")
    args = parser.parse_args()
    with TelemetryServer(args.database) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
