# HushGlow

**Smart Urban Street Lighting System with Speed- and Direction-Aware Adaptive Illumination and Energy Monitoring**

HushGlow is an Internet of Things (IoT) prototype that adapts street lighting to vehicle movement. An ESP32 processes four infrared (IR) sensors to determine vehicle direction, estimate travelling speed, track road occupancy and activate three LED streetlights in advance of approaching vehicles.

The project aims to reduce unnecessary lighting energy consumption while maintaining illumination for vehicles within the monitored road section. It was developed as part of the CPC357 IoT project and supports **SDG 11: Sustainable Cities and Communities**.

## Features

- **Bidirectional vehicle detection:** Supports movement in both directions using sensor pairs at both ends of the road.
- **Speed-aware predictive lighting:** Calculates LED activation intervals using the estimated vehicle speed and direction.
- **Occupancy-based illumination:** Keeps activated streetlights on until all confirmed vehicles have exited and no pending entry remains.
- **Congestion-aware tracking:** Allows consecutive vehicle detection and extends the detection timeout while either sensor in a pair is occupied.
- **Clearance-confirmed counting:** Registers a vehicle only after a valid entry sequence and clearance of the inner sensor; exit counting requires clearance of the outer sensor.
- **Fault recovery:** Cancels incomplete, repeated or ambiguous sensor sequences without resetting existing vehicle counts.
- **Energy estimation:** Tracks estimated LED power consumption, cumulative energy and savings against continuous full-brightness operation.
- **Telemetry snapshots:** Prints periodic JSON readings to Serial. The ESP32 can also publish them over MQTT with TLS.

## System Architecture

```mermaid
flowchart LR
    IR["4 IR sensors"] --> ESP["ESP32<br/>Local detection and control"]
    ESP --> LED["3 LED streetlights"]
    ESP --> T["Telemetry snapshots"]
    T --> S["Serial Monitor"]
    T --> B["MQTT broker over TLS"]
    B --> M["VM subscriber"]
    M --> C["Private development ingestion endpoint"]
    C --> D["SQLite on the development VM"]
    D --> R["Private dashboard read endpoint"]
    R --> W["React monitoring dashboard"]
```

The ESP32 lighting controller operates independently of internet connectivity.

## Hardware Components

| Component | Quantity | Purpose |
| --- | ---: | --- |
| ESP32 development board | 1 | Sensor processing, lighting control and communication |
| IR obstacle detection sensor | 4 | Direction, speed and entry/exit detection |
| LED | 3 | Model streetlights |
| 220 Ω resistor | 3 | LED current limiting |
| Breadboard | 1 | Circuit assembly |
| Jumper wires | As required | Signal and power connections |
| USB power/data cable | 1 | Power, firmware upload and serial monitoring |

### Pin Configuration

| Component | ESP32 GPIO | Function |
| --- | ---: | --- |
| IR1 | 35 | Left outer sensor |
| IR2 | 14 | Left inner sensor |
| IR3 | 25 | Right inner sensor |
| IR4 | 33 | Right outer sensor |
| LED1 | 5 | Left streetlight |
| LED2 | 18 | Middle streetlight |
| LED3 | 19 | Right streetlight |

The four sensors use active-low digital outputs. Connect the circuit to a common ground and ensure sensor output voltages are compatible with the ESP32's GPIO inputs. Connect each LED through a current-limiting resistor.

### Prototype Layout

```text
Left                                                       Right

IR1 ── IR2 ───── LED1 ───── LED2 ───── LED3 ───── IR3 ── IR4
     Entry/exit       Monitored lighting zone        Entry/exit
       pair                                             pair
```

## How It Works

### Vehicle Detection and Counting

The ESP32 determines the movement direction from the order of IR activation. Both sides support entry and exit detection.

| Movement | Detection sequence | Vehicle count |
| --- | --- | --- |
| Left-to-right entry | IR1 → IR2, then IR2 clears | +1 |
| Right-to-left entry | IR4 → IR3, then IR3 clears | +1 |
| Left-to-right exit | IR3 → IR4, then IR4 clears | −1 |
| Right-to-left exit | IR2 → IR1, then IR1 clears | −1 |
| Repeated first sensor or incomplete pair | Invalid sequence | No change |

Lighting begins when a valid entry pair is detected, even if entry confirmation is still pending. A single sensor activation does not initiate lighting. In congestion, an additional vehicle can begin its entry sequence while the preceding vehicle still occupies the inner sensor, provided each vehicle generates distinct detection edges.

### Adaptive Illumination

The estimated travelling speed is calculated as:

```text
Speed (m/s) = IR sensor spacing (m) / detection interval (s)

LED activation interval (s) = LED spacing (m) / estimated speed (m/s)
```

The current firmware uses an IR sensor spacing of 0.015 m and an LED spacing of 0.06 m. The activation interval is limited to 250–2,000 ms.

- **Left to right:** LED1 → LED2 → LED3
- **Right to left:** LED3 → LED2 → LED1
- **Idle:** All LEDs off (0% brightness).
- **Active:** Required LEDs switch on at 100% brightness and remain on while occupancy or a pending entry exists.
- **Final exit:** All LEDs switch off once no confirmed or pending vehicles remain.

The current prototype uses digital ON/OFF control rather than PWM dimming.

### Energy Monitoring

Estimated energy consumption is calculated using each LED's ON duration and an assumed rated power of 0.020 W per LED.

```text
Energy (Wh) = Estimated power (W) × Operating time (h)
Savings (%) = 100 × (1 − Actual estimated energy / Baseline energy)
```

The baseline assumes all three LEDs remain on continuously for the same observation period. These values are estimates, not direct electrical measurements.

## Technology Stack

| Layer | Technology |
| --- | --- |
| Microcontroller | ESP32 |
| Firmware | Arduino C/C++ |
| Connectivity | Wi-Fi |
| Data format | JSON |
| Communication | Serial and MQTT over TLS |
| Cloud platform | Google Cloud Platform (GCP) |
| Monitoring dashboard | React, TypeScript and Tailwind CSS |

## Repository Structure

```text
HushGlow/
├── Firmware/                   # ESP32 sketch and configuration template
├── Dashboard/                  # React dashboard and telemetry interface
└── Cloud/                      # Private telemetry backend and VM deployment guide
```

## Run the Dashboard Locally

Use Node.js 22.18 or newer. From the repository root:

```powershell
cd Dashboard
npm.cmd ci
npm.cmd run dev
```

Open the local URL printed by Vite. On macOS or Linux, use `npm` instead of `npm.cmd`.

Run `npm.cmd test` to check telemetry handling and `npm.cmd run build` to type-check and build the production bundle in `Dashboard/dist`.

## Integrate the Dashboard with Telemetry

Use the [VM deployment guide](./Cloud/README.md) to start and verify the backend. Then follow [Connect the dashboard from Windows](./Cloud/README.md#connect-the-dashboard-from-windows) to select a device and read its latest snapshot through IAP.

For later sessions, use [Start and stop after initial setup](./Cloud/README.md#start-and-stop-after-initial-setup). You do not need to run the initial deployment again.

For the ESP32 handoff, see [Firmware handoff: ESP32 to VM to dashboard](./Cloud/README.md#firmware-handoff-esp32-to-vm-to-dashboard). It covers forwarding real Serial readings from the firmware teammate's computer and showing them on the dashboard through the private VM.

The [VM adapter](./Dashboard/src/vmTelemetry.ts) polls `GET /api/telemetry/<device_id>` and validates the response against [`Telemetry`](./Dashboard/src/telemetry.ts). Keep IR and LED flags as numeric `0` or `1`, and `wifi_connected` as a boolean. Send `uptime_ms` in milliseconds, power in watts, energy in watt-hours, and savings as a percentage (0–100). The dashboard converts units for display. Send readings in device order: a lower uptime resets the chart.

The **Live overview** shows the latest vehicle, lighting, and energy readings. **Road status** maps the four sensors and three streetlights onto a top-down diagram of the prototype. It shows sensor and light states, not individual vehicle positions. The **Road activity** line chart keeps updating from the VM, showing local time on a 24-hour clock and a trailing 5-second, time-weighted occupancy average. Live totals and light states are still raw. Drag right to see earlier readings or left to return to newer readings. Scroll over the plot or use the magnifiers to zoom from one minute to 24 hours. The reset icon returns to the latest two-minute window and follows new readings. Missing readings leave breaks in the lines. The VM starts saving line-chart readings after the backend update; earlier readings cannot be reconstructed from the hourly totals.

**Traffic trends** separately charts the VM's 24 hourly entry totals (including the current hour), 12 hours at a time. Each bar is labeled with its local start time. Grab and drag to browse without changing the zoom. Expand **Hourly counts** for exact directional entries and coverage, separated by local day.

[Enable traffic trends on an existing VM](./Cloud/README.md#enable-traffic-trends-on-an-existing-vm) to collect hourly entry counts, coverage, and the busiest completed hour. History starts at deployment; no earlier data is backfilled.

To use a different backend, implement `TelemetrySource` and pass it as `source` in [`main.tsx`](./Dashboard/src/main.tsx); the views do not need to change. Its `subscribe` method delivers complete readings or display-safe errors and returns a cleanup function to stop I/O and callbacks. Do not expose the private backend directly to the internet; a public deployment needs an authenticated HTTPS entry point.

## Run the ESP32 Prototype

### 1. Prerequisites

- Arduino IDE with the Espressif ESP32 board package installed
- ESP32 development board and the listed hardware components
- USB data cable
- Wi-Fi network if testing optional Wi-Fi connectivity

No additional third-party Arduino libraries are required by the supplied firmware.

### 2. Run the Prototype Locally

1. Clone or download the repository.
2. Assemble the circuit according to the pin configuration above.
3. Copy `Firmware/HushGlow_With_WIFI/config.example.h` to `Firmware/HushGlow_With_WIFI/config.h`. Open `Firmware/HushGlow_With_WIFI/HushGlow_With_WIFI.ino` in Arduino IDE and keep the configuration header with the sketch.
4. Select the appropriate ESP32 board and serial port.
5. Upload the firmware and open the Serial Monitor at **115200 baud**.
6. With the road initially empty, test the sensor sequences in both directions.

The firmware runs in standalone mode by default. No Wi-Fi credentials or cloud configuration are required to test its lighting behaviour and serial telemetry.

### 3. Test Wi-Fi Connectivity (Optional)

Set `WIFI_ENABLED`, `WIFI_SSID` and `WIFI_PASSWORD` in `Firmware/HushGlow_With_WIFI/config.h`. The sketch reports Wi-Fi connectivity in its Serial snapshots. For MQTT, follow the [broker and firmware setup](./Cloud/README.md#direct-mqtt-uploads).

**Never commit `config.h`, Wi-Fi credentials, device tokens or service-account private keys to GitHub.** Keep credentials out of the frontend as well.

## Telemetry and Analytics

The firmware captures a telemetry snapshot approximately once per second.

| Metric | Description |
| --- | --- |
| Sensor and LED states | Current IR occupancy and streetlight status |
| Vehicles on road | Confirmed road occupancy |
| Pending entries | Detected entries awaiting sensor clearance |
| Directional counts | Cumulative entries and exits by direction |
| Vehicle speed | Latest confirmed entry speed by direction |
| Returns and warnings | Possible U-turns and detection anomalies |
| Energy and savings | Estimated instantaneous power, cumulative energy and savings |
| Device status | Device ID, uptime and Wi-Fi status |

The dashboard uses these field names for traffic flow, occupancy, lighting activity and estimated energy efficiency. See `buildTelemetry` in the [ESP32 sketch](./Firmware/HushGlow_With_WIFI/HushGlow_With_WIFI.ino) for the firmware JSON format.

## Validation and Limitations

Physical ESP32 testing and live GCP endpoint validation are still required.

- Individual vehicles must generate distinct IR detection edges; continuously blocked sensors can make vehicle counts ambiguous.
- Speed is estimated at the entrance and is not continuously measured within the lighting zone. Stops or sudden acceleration may affect predicted activation timing.
- Missing an exit can leave the lights illuminated until the tracked occupancy is resolved.
- Energy figures exclude ESP32, sensor and communication power consumption and are not measured by a power meter.
- Offline telemetry is not durably buffered; intermediate snapshots may be replaced, and cumulative counters reset on reboot.
- The prototype is intended for controlled academic demonstrations, not deployment as a certified public-road lighting controller.

## Project Status

| Component | Status |
| --- | --- |
| Vehicle detection and occupancy tracking | Implemented in firmware |
| Adaptive LED sequence and energy estimation | Implemented in firmware |
| Wi-Fi and Serial JSON telemetry | Implemented; hardware verification pending |
| Monitoring dashboard and telemetry interface | Implemented |
| Private ingestion and latest-reading storage | Implemented |
| Dashboard access to the private VM | Implemented for local development through IAP |
| USB firmware telemetry forwarding | Implemented; physical ESP32 verification pending |
| Direct Wi-Fi MQTT uploads | Implemented; board-to-broker verification pending |

