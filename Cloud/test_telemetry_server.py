from contextlib import contextmanager
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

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
                    request(address, "POST", "/api/telemetry", " " * 8193, {"Content-Type": "application/json"})[0],
                    413,
                )
                self.assertEqual(request(address, "GET", "/api/telemetry/vm-check"), (200, reading))


if __name__ == "__main__":
    unittest.main()
