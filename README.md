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
- **Cloud-ready telemetry:** Produces periodic JSON snapshots and supports authenticated HTTPS uploads to a configured cloud endpoint without blocking local lighting control.

## System Architecture

```mermaid
flowchart LR
    IR["4 IR sensors"] --> ESP["ESP32<br/>Local detection and control"]
    ESP --> LED["3 LED streetlights"]
    ESP --> T["Telemetry snapshots"]
    T --> S["Serial Monitor"]
    T --> N["Background Wi-Fi / HTTPS client"]
    N -.-> C["GCP ingestion API"]
    C -.-> D["Cloud data storage"]
    D -.-> W["React monitoring dashboard"]
```

Solid arrows represent firmware functionality included in the current package. Dashed arrows represent the planned end-to-end cloud and dashboard integration. The ESP32 lighting controller operates independently of internet connectivity.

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
| Network processing | FreeRTOS background task |
| Data format | JSON |
| Communication | HTTPS REST API |
| Cloud platform | Google Cloud Platform (GCP) — integration pending |
| Monitoring dashboard | React — planned integration |

## Repository Structure

```text
HushGlow/
├── firmware/
│   └── HushGlow/
│       ├── HushGlow.ino          # Sensor and lighting control
│       ├── Settings.h           # Pin mappings and configuration
│       ├── Network.cpp          # Wi-Fi and HTTPS communication
│       ├── Network.h
│       ├── Telemetry.cpp        # JSON serialization
│       ├── Telemetry.h
│       └── secrets.example.h    # Credential configuration template
├── dashboard/                  # React application (integration target)
├── cloud/                      # GCP backend (integration target)
├── docs/
│   ├── telemetry-contract.md
│   └── validation.md
├── .gitignore
├── README-firmware.md
└── README.md
```

The firmware package includes the firmware, documentation and Git ignore rules. The `dashboard/` and `cloud/` directories are integration targets and are not included in that package.

## Getting Started

### 1. Prerequisites

- Arduino IDE with the Espressif ESP32 board package installed
- ESP32 development board and the listed hardware components
- USB data cable
- Wi-Fi network and deployed HTTPS ingestion API for optional cloud operation

No additional third-party Arduino libraries are required by the supplied firmware.

### 2. Run the Prototype Locally

1. Clone or download the repository.
2. Assemble the circuit according to the pin configuration above.
3. Open `firmware/HushGlow/HushGlow.ino` in Arduino IDE. Keep the adjacent header and source files in the same folder.
4. Select the appropriate ESP32 board and serial port.
5. Upload the firmware and open the Serial Monitor at **115200 baud**.
6. With the road initially empty, test the sensor sequences in both directions.

The firmware runs in standalone mode by default. No Wi-Fi credentials or cloud configuration are required to test its lighting behaviour and serial telemetry.

### 3. Configure Wi-Fi and Cloud Integration

Copy `firmware/HushGlow/secrets.example.h` to `firmware/HushGlow/secrets.h` and configure:

| Setting | Description |
| --- | --- |
| `WIFI_ENABLED` | Enable Wi-Fi connectivity |
| `WIFI_SSID` | Wi-Fi network name |
| `WIFI_PASSWORD` | Wi-Fi password |
| `CLOUD_ENABLED` | Enable HTTPS telemetry uploads |
| `CLOUD_ENDPOINT` | Deployed HTTPS ingestion endpoint |
| `CLOUD_DEVICE_TOKEN` | Device-specific authentication token |
| `CLOUD_ROOT_CA` | Verified CA certificate for the endpoint |

Test Wi-Fi with cloud uploads disabled first. After deploying the ingestion API, enable cloud uploads and verify that telemetry is accepted by the backend.

The ESP32 uses certificate-validated HTTPS and sends JSON with a bearer token. The backend must independently validate the token, record UTC receipt time and deduplicate snapshots using `(device_id, boot_id, sequence)`.

**Never commit `secrets.h`, Wi-Fi credentials, device tokens or service-account private keys to GitHub.** Keep credentials out of the frontend as well.

For detailed integration instructions, see [Firmware Setup](README-firmware.md) and the [Telemetry Contract](docs/telemetry-contract.md).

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
| Device status | Device ID, boot ID, uptime, sequence and Wi-Fi status |

These metrics support planned dashboard visualisations of traffic flow, occupancy, lighting activity and estimated energy efficiency. Refer to the [Telemetry Contract](docs/telemetry-contract.md) for the exact JSON schema and field definitions.

## Validation and Limitations

The firmware's local logic has passed host-side simulated tests using mock Arduino/ESP32 interfaces, including bidirectional entry and exit, clearance confirmation, warning recovery and energy calculations. Physical ESP32 testing and live GCP endpoint validation are still required.

- Individual vehicles must generate distinct IR detection edges; continuously blocked sensors can make vehicle counts ambiguous.
- Speed is estimated at the entrance and is not continuously measured within the lighting zone. Stops or sudden acceleration may affect predicted activation timing.
- Missing an exit can leave the lights illuminated until the tracked occupancy is resolved.
- Energy figures exclude ESP32, sensor and communication power consumption and are not measured by a power meter.
- Offline telemetry is not durably buffered; intermediate snapshots may be replaced, and cumulative counters reset on reboot.
- The prototype is intended for controlled academic demonstrations, not deployment as a certified public-road lighting controller.

See [Validation Status](docs/validation.md) for the scope of firmware testing.

## Project Status

| Component | Status |
| --- | --- |
| Vehicle detection and occupancy tracking | Implemented in firmware |
| Adaptive LED sequence and energy estimation | Implemented in firmware |
| Wi-Fi and secure HTTPS telemetry client | Implemented; hardware and live network verification pending |
| GCP ingestion, storage and dashboard integration | In progress / planned |

## Documentation

- [Firmware setup and configuration](README-firmware.md)
- [Telemetry API contract](docs/telemetry-contract.md)
- [Validation status](docs/validation.md)

