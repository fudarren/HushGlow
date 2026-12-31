import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from serial import serial_for_url

from test_telemetry_server import request, running_server
from usb_bridge import MAX_LINE_BYTES, UploadRejected, forward, post_snapshot, serial_snapshots


PAYLOAD = json.dumps(
    json.loads(Path(__file__).with_name("telemetry-check.json").read_bytes()),
    separators=(",", ":"),
).encode("utf-8")


class UsbBridgeTest(unittest.TestCase):
    def test_reads_usb_lines_and_posts_the_unchanged_snapshot(self):
        with serial_for_url("loop://", timeout=0.1) as port:
            port.write(b"HushGlow system ready\r\n{broken}\r\n" + PAYLOAD + b"\r\n")
            with self.assertLogs("usb_bridge", level="WARNING") as logs:
                device_id, payload = next(serial_snapshots(port))
            self.assertIn("malformed", logs.output[0])

        self.assertEqual((device_id, payload), ("vm-check", PAYLOAD))
        with TemporaryDirectory() as directory:
            with running_server(Path(directory) / "telemetry.sqlite3") as address:
                post_snapshot(payload, tunnel_port=address[1])
                self.assertEqual(request(address, "GET", "/api/telemetry/vm-check"), (200, json.loads(PAYLOAD)))
                with self.assertRaisesRegex(UploadRejected, r"HTTP 400.*device_id"):
                    post_snapshot(b"{}", tunnel_port=address[1])

    def test_resynchronizes_after_an_oversized_line_and_preserves_partial_reads(self):
        port = Mock()
        half = len(PAYLOAD) // 2
        port.read_until.side_effect = [
            b"x" * MAX_LINE_BYTES, b"remaining noise\n", PAYLOAD[:half],
            b"", PAYLOAD[half:] + b"\r\n",
        ]
        with self.assertLogs("usb_bridge", level="WARNING"):
            self.assertEqual(next(serial_snapshots(port)), ("vm-check", PAYLOAD))
        self.assertEqual(port.read_until.call_args.kwargs["size"], MAX_LINE_BYTES - half)

    def test_continues_with_new_readings_after_the_tunnel_fails(self):
        port = Mock()
        newer = PAYLOAD.replace(b'"uptime_ms":1000', b'"uptime_ms":2000')
        send = Mock(side_effect=[ConnectionRefusedError("disconnected"), None])
        samples = iter([("vm-check", PAYLOAD), ("vm-check", newer)])
        with patch("usb_bridge.serial_snapshots", return_value=samples):
            with self.assertLogs("usb_bridge", level="INFO") as logs:
                forward(port, send)
        self.assertIn("check the IAP tunnel", logs.output[0])
        self.assertIn("VM accepted telemetry for device vm-check", logs.output[1])
        port.reset_input_buffer.assert_called_once()
        self.assertEqual([call.args[0] for call in send.call_args_list], [PAYLOAD, newer])
