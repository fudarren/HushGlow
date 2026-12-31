"""Private development endpoint for HushGlow firmware snapshots."""

import argparse
from contextlib import closing
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import re
import sqlite3


DEVICE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
MAX_BODY_BYTES = 8192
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
        if self.path == "/healthz":
            with closing(sqlite3.connect(self.server.database)) as db:
                db.execute("SELECT 1 FROM latest_telemetry LIMIT 1").fetchone()
            self.send_json(HTTPStatus.OK, {"status": "ok"})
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
            db.execute(
                """INSERT INTO latest_telemetry (device_id, payload) VALUES (?, ?)
                   ON CONFLICT(device_id) DO UPDATE SET payload = excluded.payload""",
                (snapshot["device_id"], json.dumps(snapshot, allow_nan=False)),
            )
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
        super().__init__(("127.0.0.1", port), TelemetryHandler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, help="Path to the SQLite database")
    args = parser.parse_args()
    with TelemetryServer(args.database) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
