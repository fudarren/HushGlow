from contextlib import contextmanager
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

from telemetry_server import TelemetryServer


FIXTURE = Path(__file__).with_name("telemetry-check.json")


@contextmanager
def running_server(database):
    with TelemetryServer(database, port=0) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield server.server_address
        finally:
            server.shutdown()
            thread.join()


def request(address, method, path, body=None, headers=None):
    connection = HTTPConnection(*address, timeout=5)
    try:
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        payload = response.read()
        return response.status, json.loads(payload) if payload else None
    finally:
        connection.close()


def post_snapshot(address, reading):
    return request(
        address, "POST", "/api/telemetry", json.dumps(reading),
        {"Content-Type": "application/json"},
    )


class TelemetryServerTest(unittest.TestCase):
    def test_road_activity_survives_restart_and_returns_only_requested_live_points(self):
        reading = json.loads(FIXTURE.read_bytes())
        path = "/api/activity/vm-check"
        with TemporaryDirectory() as directory:
            database = Path(directory) / "telemetry.sqlite3"
            with running_server(database) as address, patch("telemetry_server.time") as clock:
                for second, uptime, vehicles in [(100, 1500, 2), (101, 1500, 2), (103, 4500, 3), (110, 1000, 1)]:
                    clock.return_value = second
                    self.assertEqual(post_snapshot(address, {
                        **reading, "uptime_ms": uptime, "vehicles_on_road": vehicles, "active_lights": 2,
                    }), (204, None))
                self.assertEqual(post_snapshot(address, {**reading, "device_id": "other-device"}), (204, None))

            with running_server(database) as address, patch("telemetry_server.time") as clock:
                clock.return_value = 110
                self.assertEqual(request(address, "GET", path), (200, {
                    "device_id": "vm-check", "now_ms": 110_000,
                    "points": [[100_000, 1500, 2, 2], [103_000, 4500, 3, 2], [110_000, 1000, 1, 2]],
                }))
                self.assertEqual(request(address, "GET", path + "?after=103000")[1]["points"], [[110_000, 1000, 1, 2]])
                self.assertEqual(request(address, "GET", path + "?after=bad")[0], 400)
                self.assertEqual(request(address, "GET", path + "?after=110001")[0], 409)
                clock.return_value = 86_503
                self.assertEqual(request(address, "GET", path)[1]["points"], [[103_000, 4500, 3, 2], [110_000, 1000, 1, 2]])
                clock.return_value = 86_510.001
                self.assertEqual(request(address, "GET", path)[1]["points"], [])

    def test_hourly_history_counts_directional_deltas_without_filling_gaps_or_reboots(self):
        reading = json.loads(FIXTURE.read_bytes())
        with TemporaryDirectory() as directory:
            database = Path(directory) / "telemetry.sqlite3"
            with running_server(database) as address, patch("telemetry_server.time") as clock:
                def send(received, uptime, left, right):
                    clock.return_value = received
                    snapshot = {**reading, "uptime_ms": uptime, "entries_ltr": left, "entries_rtl": right}
                    self.assertEqual(post_snapshot(address, snapshot), (204, None))

                send(3596, 50_000, 10, 5)
                send(3598, 52_000, 12, 6)
                send(3599, 52_000, 12, 6)  # Duplicate.
                send(3601, 55_000, 13, 6)  # Crosses the hour.
                send(3620, 74_000, 20, 9)  # The delta across this gap is unknown.
                send(3622, 1000, 0, 0)    # Restart.
                send(3624, 3000, 0, 0)    # Observed zero traffic.
                send(7201, 5000, 0, 0)

            with running_server(database) as address, patch("telemetry_server.time", return_value=7201):
                self.assertEqual(request(address, "GET", "/api/traffic/vm-check"), (200, {
                    "device_id": "vm-check", "current_hour_ms": 7_200_000,
                    "hours": [
                        {"hour_ms": 0, "entries_ltr": 2, "entries_rtl": 1, "observed_ms": 2000},
                        {"hour_ms": 3_600_000, "entries_ltr": 0, "entries_rtl": 0, "observed_ms": 2000},
                    ],
                }))
                self.assertEqual(request(address, "GET", "/api/traffic/other-device")[1]["hours"], [])

            with running_server(database) as address, patch("telemetry_server.time", return_value=86_401):
                history = request(address, "GET", "/api/traffic/vm-check")[1]["hours"]
                self.assertEqual([hour["hour_ms"] for hour in history], [3_600_000])

    def test_latest_reading_is_isolated_by_device_and_survives_restart(self):
        reading = json.loads(FIXTURE.read_bytes())
        latest = {**reading, "uptime_ms": 2000}
        other = {**reading, "device_id": "other-device"}
        with TemporaryDirectory() as directory:
            database = Path(directory) / "telemetry.sqlite3"
            with running_server(database) as address:
                self.assertEqual(address[0], "127.0.0.1")
                self.assertEqual(request(address, "GET", "/healthz"), (200, {"status": "ok"}))
                self.assertEqual(request(address, "GET", "/api/telemetry/vm-check")[0], 404)
                self.assertEqual(post_snapshot(address, reading), (204, None))
                self.assertEqual(post_snapshot(address, latest), (204, None))
                self.assertEqual(post_snapshot(address, other), (204, None))

            with running_server(database) as address:
                self.assertEqual(request(address, "GET", "/api/telemetry/vm-check"), (200, latest))
                self.assertEqual(request(address, "GET", "/api/telemetry/other-device"), (200, other))

    def test_invalid_snapshots_cannot_replace_the_latest_reading(self):
        reading = json.loads(FIXTURE.read_bytes())
        with TemporaryDirectory() as directory:
            with running_server(Path(directory) / "telemetry.sqlite3") as address:
                self.assertEqual(post_snapshot(address, reading), (204, None))
                for fields in ({"led1": True}, {"power_w": float("inf")}, {"uptime_ms": -1}):
                    with self.subTest(fields=fields):
                        status, error = post_snapshot(address, {**reading, **fields})
                        self.assertEqual(status, 400)
                        self.assertIn(next(iter(fields)), error["error"])
                self.assertEqual(
                    request(address, "POST", "/api/telemetry", "{", {"Content-Type": "application/json"})[0],
                    400,
                )
                self.assertEqual(
                    request(address, "POST", "/api/telemetry", headers={
                        "Content-Type": "application/json", "Content-Length": "8193",
                    })[0],
                    413,
                )
                self.assertEqual(request(address, "GET", "/api/telemetry/vm-check"), (200, reading))


if __name__ == "__main__":
    unittest.main()
