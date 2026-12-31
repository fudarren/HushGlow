"""Forward ESP32 USB telemetry to the private HushGlow VM through a local SSH tunnel."""

import argparse
from contextlib import closing
from http.client import HTTPConnection, HTTPException
import json
import logging

import serial
from serial.tools import list_ports

from telemetry_server import DEVICE_ID, MAX_BODY_BYTES


BAUD_RATE = 115200
TUNNEL_PORT = 18080
MAX_LINE_BYTES = MAX_BODY_BYTES + 2  # Allow the Serial println CRLF.
logger = logging.getLogger(__name__)


class UploadRejected(Exception):
    pass


def serial_snapshots(port):
    line = bytearray()
    discard = False
    while True:
        chunk = port.read_until(size=MAX_LINE_BYTES - len(line))
        if not chunk:
            continue
        if discard:
            discard = not chunk.endswith(b"\n")
            continue

        line.extend(chunk)
        if not line.endswith(b"\n"):
            if len(line) == MAX_LINE_BYTES:
                logger.warning("Skipped an oversized serial line.")
                line.clear()
                discard = True
            continue

        payload = bytes(line).strip()
        line.clear()
        if not payload.startswith(b"{"):
            continue  # The sketch also prints human-readable status messages.
        if len(payload) > MAX_BODY_BYTES:
            logger.warning("Skipped an oversized telemetry snapshot.")
            continue
        try:
            device_id = json.loads(payload).get("device_id")
        except (ValueError, RecursionError):
            logger.warning("Skipped malformed telemetry JSON.")
            continue
        if not isinstance(device_id, str) or not DEVICE_ID.fullmatch(device_id):
            logger.warning("Skipped telemetry with a missing or invalid device_id.")
            continue
        yield device_id, payload


def post_snapshot(payload, tunnel_port=TUNNEL_PORT):
    with closing(HTTPConnection("127.0.0.1", tunnel_port, timeout=2)) as connection:
        connection.request(
            "POST", "/api/telemetry", body=payload,
            headers={"Content-Type": "application/json"},
        )
        response = connection.getresponse()
        if response.status != 204:
            detail = response.read(256).decode("utf-8", errors="replace").strip()
            message = f"VM rejected the reading (HTTP {response.status})"
            raise UploadRejected(f"{message}: {detail}" if detail else message)


def forward(port, send=post_snapshot):
    last_error = None
    last_device = None
    for device_id, payload in serial_snapshots(port):
        try:
            send(payload)
        except (OSError, HTTPException) as error:
            message = f"Cannot send readings; check the IAP tunnel and VM service ({error})."
        except UploadRejected as error:
            message = str(error)
        else:
            if last_error is not None or device_id != last_device:
                logger.info("VM accepted telemetry for device %s.", device_id)
            last_device = device_id
            last_error = None
            continue

        if message != last_error:
            logger.error("%s New readings will still be attempted.", message)
            last_error = message
        port.reset_input_buffer()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--port", help="ESP32 serial port (for example COM5)")
    mode.add_argument("--list-ports", action="store_true", help="List detected serial ports")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

    if args.list_ports:
        ports = sorted(list_ports.comports())
        if not ports:
            logger.warning("No serial ports detected. Connect the ESP32 with a USB data cable.")
            return 1
        for port in ports:
            print(f"{port.device}: {port.description}")
        return 0

    try:
        with serial.Serial(args.port, BAUD_RATE, timeout=1) as port:
            logger.info("Waiting for telemetry on %s at %s baud.", args.port, BAUD_RATE)
            forward(port)
    except serial.SerialException as error:
        logger.error("Serial port %s: %s. Check the cable and COM port, and close Serial Monitor.", args.port, error)
        return 1
    except KeyboardInterrupt:
        logger.info("USB bridge stopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
