# Private telemetry backend

This service runs on the HushGlow development VM using Python 3 and SQLite. It binds to `127.0.0.1:8080` only. It has no application authentication or TLS, so keep it private and use SSH through Identity-Aware Proxy (IAP). Do not open a firewall port or forward it to a public web server.

The service stores the latest accepted snapshot and hourly traffic totals on the VM's persistent disk, so stopping and restarting the VM does not erase them. The VM does not receive readings while stopped. The API window is the current UTC hour plus the previous 23, based on the clock when you request it: older buckets age out and downtime shows as missing coverage, not zero traffic. Closing the dashboard alone does not affect collection while the VM is running and the active MQTT or USB bridge is still sending. Send readings in device order.

## Start and stop after initial setup

No file uploads or redeployment are needed for each session. Run these commands in local PowerShell (not in Cloud Shell). Use two windows: one for the tunnel and one for the dashboard. This assumes the Google Cloud CLI and Node.js 22.18 or newer are already installed.

### Start a session

1. In the first PowerShell window, start the VM if it is stopped.

   ```powershell
   gcloud.cmd compute instances start hushglow-dev --project=project-519404 --zone=us-central1-a
   ```

   If `gcloud.cmd` asks you to sign in, run `gcloud.cmd auth login` with the Google account that has access to the VM, then retry. If the VM is already running, skip the start command. The backend starts automatically when the VM boots.

2. In that same window, open the IAP tunnel and leave it running. A silent terminal is expected. If SSH fails immediately after the VM boots, wait a minute and retry.

   ```powershell
   gcloud.cmd compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a --tunnel-through-iap -- -N -L 127.0.0.1:18080:127.0.0.1:8080
   ```

3. In a second PowerShell window, verify the tunnel.

   ```powershell
   curl.exe --fail --show-error http://127.0.0.1:18080/healthz
   ```

   Continue when you see `{"status": "ok"}`. If the tunnel is running but the health check fails, confirm that the backend service is running on the VM.

4. In the second window, open the repository root and start the dashboard.

   ```powershell
   cd Dashboard
   ```

   Run `npm.cmd ci` from this directory if dependencies are missing or the lockfile has changed. Then run:

   ```powershell
   $env:VITE_TELEMETRY_DEVICE_ID = 'vm-check'
   npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
   ```

5. Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/) and verify that the **Live overview** shows readings. Once the firmware is uploading, use its device ID in place of `vm-check` and restart Vite.

### Stop a session

1. Stop the local dashboard and tunnel. Press Ctrl+C in the Vite window, then Ctrl+C in the tunnel window. The VM and backend keep running.
2. Stop the VM if nobody needs it. Run this in either PowerShell window after the prompt returns.

   ```powershell
   gcloud.cmd compute instances stop hushglow-dev --project=project-519404 --zone=us-central1-a
   ```

### Manage the backend without stopping the VM

Open an SSH session from local PowerShell:

```powershell
gcloud.cmd compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a --tunnel-through-iap
```

Once logged in, run the command you need:

| Action                                                    | Command on the VM                                        |
| --------------------------------------------------------- | -------------------------------------------------------- |
| Check status                                              | `sudo systemctl status hushglow-telemetry --no-pager`    |
| Start the backend                                         | `sudo systemctl start hushglow-telemetry`                |
| Stop the backend until manually started or the VM reboots | `sudo systemctl stop hushglow-telemetry`                 |
| Restart the backend                                       | `sudo systemctl restart hushglow-telemetry`              |
| Read recent logs                                          | `sudo journalctl -u hushglow-telemetry -n 40 --no-pager` |

Run `exit` to leave the SSH session. Stopping only the backend does not stop VM compute usage.

## Deploy from Google Cloud Shell

Use the existing project **357-Project** and VM **hushglow-dev**. Run one step at a time and stop if a command fails.

1. In Google Cloud Console, select **357-Project** and open **Cloud Shell**. Open the Cloud Shell **More** menu, select **Upload**, and upload these three files from your local repository to your Cloud Shell home directory. Do not upload any credentials or firmware configuration.
   - [telemetry_server.py](./telemetry_server.py)
   - [hushglow-telemetry.service](./hushglow-telemetry.service)
   - [telemetry-check.json](./telemetry-check.json)

2. Verify the files and the VM's Python 3 and SQLite support:

   ```bash
   cd "$HOME"
   ls -l telemetry_server.py hushglow-telemetry.service telemetry-check.json
   ```

   ```bash
   gcloud compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a \
     --tunnel-through-iap \
     --command='/usr/bin/python3 -c "import sqlite3, sys; print(sys.version.split()[0], sqlite3.sqlite_version)"'
   ```

3. Copy the application and service unit to the VM over IAP:

   ```bash
   gcloud compute scp telemetry_server.py hushglow-telemetry.service hushglow-dev:~/ \
     --project=project-519404 --zone=us-central1-a --tunnel-through-iap
   ```

4. Install and start the service:

   ```bash
   gcloud compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a \
     --tunnel-through-iap \
     --command='sudo install -D -m 0644 "$HOME/telemetry_server.py" /opt/hushglow/telemetry_server.py &&
       sudo install -m 0644 "$HOME/hushglow-telemetry.service" /etc/systemd/system/hushglow-telemetry.service &&
       sudo systemctl daemon-reload &&
       sudo systemctl enable hushglow-telemetry &&
       sudo systemctl restart hushglow-telemetry &&
       sudo systemctl status hushglow-telemetry --no-pager'
   ```

   Look for `active (running)`. To diagnose a startup failure, use the same SSH command with `--command='sudo journalctl -u hushglow-telemetry -n 40 --no-pager'`.

5. In your first Cloud Shell tab, open a tunnel and leave the command running. A silent terminal is expected:

   ```bash
   gcloud compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a \
     --tunnel-through-iap -- -o ExitOnForwardFailure=yes -N -L 127.0.0.1:18080:127.0.0.1:8080
   ```

6. Open a second terminal tab with **+** in the same Cloud Shell session. Run:

   ```bash
   curl -fsS http://127.0.0.1:18080/healthz; echo
   ```

   Expect `{"status": "ok"}`. Then send the verification snapshot and read it back:

   ```bash
   curl -fsS -w '%{http_code}\n' -H 'Content-Type: application/json' \
     --data-binary @"$HOME/telemetry-check.json" http://127.0.0.1:18080/api/telemetry
   ```

   ```bash
   curl -fsS http://127.0.0.1:18080/api/telemetry/vm-check; echo
   ```

   Expect `204` from the write and JSON containing `"device_id": "vm-check"` and `"vehicles_on_road": 1` from the read. Close the tunnel with **Ctrl+C** in the first tab. The VM service remains running. The dashboard and ESP32 have not been connected by these steps.

## Connect the dashboard from Windows

The tunnel for the dashboard must run on the same computer as Vite, not in Cloud Shell. These steps do not add a public IP or firewall rule.

1. If needed, [install the Google Cloud CLI for Windows](https://cloud.google.com/sdk/docs/install-sdk#windows). In a new local PowerShell window, sign in with the same Google account that has IAP access to the VM:

   ```powershell
   gcloud.cmd auth login
   ```

2. In that window, open the SSH tunnel and leave it running. A silent terminal is expected after login. If SSH asks you to create a key, accept the prompt.

   ```powershell
   gcloud.cmd compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a --tunnel-through-iap -- -N -L 127.0.0.1:18080:127.0.0.1:8080
   ```

3. Open a second local PowerShell window at the repository root. Read the stored VM verification snapshot, then start the dashboard:

   ```powershell
   curl.exe --fail --show-error http://127.0.0.1:18080/api/telemetry/vm-check
   ```

   Continue only if the response contains `"device_id": "vm-check"`. Use Node.js 22.18 or newer. From the repository root, run `cd Dashboard`, then `npm.cmd ci` on first setup or when dependencies change. Start Vite from that directory:

   ```powershell
   $env:VITE_TELEMETRY_DEVICE_ID = 'vm-check'
   npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
   ```

4. Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/). Look for **1** vehicle on the road and **1 / 3** streetlights on in **Live overview**. Those values stay unchanged until a newer reading for that device arrives. When firmware uploads are ready, set `VITE_TELEMETRY_DEVICE_ID` to the firmware device ID and restart Vite.

Vite proxies the latest-reading and hourly-traffic URLs to the local SSH tunnel. The browser does not need Google credentials or a direct network connection to the VM. If the dashboard reports a connection error, check the tunnel window and rerun the `curl.exe` command. Use Ctrl+C in each window to stop Vite and the tunnel when finished. This does not stop the VM or backend.

## Firmware handoff: ESP32 to VM to dashboard

The [ESP32 sketch](../Firmware/HushGlow_With_WIFI.ino) already acquires readings and prints one JSON snapshot per line at 115200 baud. The [USB bridge](./usb_bridge.py) forwards those snapshots without changing the sketch. The ESP32 stays plugged into the firmware teammate's computer; your dashboard can run on a different computer and use the same VM.

### Firmware teammate: send readings over USB

1. Get the repository files, install [Python for Windows](https://www.python.org/downloads/windows/) and the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install-sdk#windows), and ask the VM owner for **Compute OS Login** and **IAP-Secured Tunnel User** access. Make sure `hushglow-dev` and its backend service are running.
2. Connect the ESP32 with a USB data cable. Flash the existing sketch if it is not already on the board. Leave `CLOUD_ENABLED` off: USB uploads do not need Wi-Fi, an endpoint, or credentials in the sketch. Close Arduino IDE's **Serial Monitor** and **Serial Plotter** so the bridge can open the COM port.
3. In the first local PowerShell window, sign in with your own Google account (`gcloud.cmd auth login`, first time or if access has expired), then open the tunnel. Keep this window running:

   ```powershell
   gcloud.cmd compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a --tunnel-through-iap -- -N -L 127.0.0.1:18080:127.0.0.1:8080
   ```

4. In a second local PowerShell window at the repository root, install the bridge dependency once and list the ports:

   ```powershell
   py -3 -m pip install -r .\Cloud\requirements-usb.txt
   py -3 .\Cloud\usb_bridge.py --list-ports
   ```

   If you are unsure which port is the board, unplug it, list the ports, plug it back in, and list again. Use the port that appeared.
5. Start the bridge, replacing **only** `COM5` with the board's port. Keep the bridge and tunnel running:

   ```powershell
   py -3 .\Cloud\usb_bridge.py --port COM5
   ```

   When you see `VM accepted telemetry for device hushglow-01.`, tell the dashboard operator the device ID printed in that message. If the bridge reports that the COM port is busy, close Serial Monitor or Serial Plotter and retry. If it reports a connection error, check the tunnel and VM service. The bridge attempts new readings after an outage; it does not queue or replay missed readings.
6. To stop sending, press **Ctrl+C** in the bridge window and then in the tunnel window. This does not stop the VM or the dashboard operator's tunnel.

### Dashboard operator: watch the ESP32 readings

1. On your computer, open your own local PowerShell tunnel and leave it running. Skip this if your tunnel is already open:

   ```powershell
   gcloud.cmd compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a --tunnel-through-iap -- -N -L 127.0.0.1:18080:127.0.0.1:8080
   ```

2. Stop Vite with **Ctrl+C** if it is running. From the repository root, change to `Dashboard`, install dependencies (`npm.cmd ci`) once if needed, then set the device ID your teammate reported and start Vite:

   ```powershell
   cd Dashboard
   $env:VITE_TELEMETRY_DEVICE_ID = 'hushglow-01'
   npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
   ```

3. Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/) and verify that the **Live overview** shows readings. Have your teammate trigger a vehicle pass and watch for a change in **Road status** or **Road activity**. If the dashboard says there is no reading for the device, check the device ID and confirm that the bridge logged a successful upload. Both computers can use their own loopback port `18080`; they do not have to be on the same Wi-Fi network.

### Troubleshoot by sending one Serial reading manually

This checks a real device reading over USB using the existing private setup. It does not expose a public endpoint or test Wi-Fi uploads.

1. Make sure `hushglow-dev` is running and the backend is active. On the Windows computer connected to the ESP32, use a Google account that has SSH access to the VM through IAP. Do not share SSH keys or use someone else's Google credentials.
2. In your first local PowerShell window, open the tunnel and leave it running:

   ```powershell
   gcloud.cmd compute ssh hushglow-dev --project=project-519404 --zone=us-central1-a --tunnel-through-iap -- -N -L 127.0.0.1:18080:127.0.0.1:8080
   ```

3. Open Arduino IDE's **Serial Monitor** at **115200 baud** and copy one complete JSON line, starting with `{` and ending with `}`. Don't include diagnostic messages or timestamps printed by the monitor.
4. In a second local PowerShell window at the repository root, paste the line when prompted. The commands submit it to the VM and read it back by its `device_id`.

   ```powershell
   $reading = Read-Host 'Paste one complete telemetry JSON line'
   $device = (ConvertFrom-Json -InputObject $reading -ErrorAction Stop).device_id
   if ($device -cnotmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$') { throw 'Invalid device_id' }
   $endpoint = 'http://127.0.0.1:18080/api/telemetry'
   $response = Invoke-WebRequest -UseBasicParsing -Method Post -Uri $endpoint `
     -ContentType 'application/json' -Body $reading -ErrorAction Stop
   $response.StatusCode
   Invoke-RestMethod -Uri "$endpoint/$device" -ErrorAction Stop
   ```

   Expect `204` from the write and the same device and reading values from the read. If the POST returns `400`, compare the fields and types against the [firmware payload](../Firmware/HushGlow_With_WIFI.ino) and the [verification payload](./telemetry-check.json). Copy the full line, not just the fields shown on the dashboard.
5. If Vite is already running with `vm-check`, stop it with **Ctrl+C**. In the second window, change to the dashboard directory and run `npm.cmd ci` if dependencies are not installed. Start the dashboard for the device you just read:

   ```powershell
   cd Dashboard
   $env:VITE_TELEMETRY_DEVICE_ID = $device
   npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
   ```

   Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/) and compare the vehicle and streetlight counts with the posted JSON. For a live update check, leave Vite running and repeat step 4 in another PowerShell window with a newer line from the same ESP32. The chart needs distinct readings with increasing `uptime_ms` to draw a trend.

### Direct MQTT uploads

The ESP32 sends one JSON snapshot per second over MQTT 3.1.1 with TLS, QoS 0 and retain off. The VM subscriber forwards each fresh snapshot to the telemetry API on loopback. Offline readings can be missed. Run one ingestion path per device to keep readings in order.

**GCP partner**

1. Provide a TLS MQTT broker reachable from the board's Wi-Fi and from the VM. A managed broker works with the private VM when the VM has outbound access to it. Keep the existing HTTP API bound to loopback.
2. Create a device account with publish access only to `hushglow/hushglow-01/telemetry` and a separate VM account with subscribe access to that topic. Give the board owner the broker DNS name, TLS port (default 8883), topic, issuing root CA in PEM format, and device credentials through a private channel.
3. After deploying the existing telemetry service, copy `mqtt_bridge.py` and `hushglow-mqtt.service` from this directory to the VM. From the directory containing the copies, run:

   ```bash
   sudo install -m 0644 mqtt_bridge.py /opt/hushglow/mqtt_bridge.py
   sudo install -m 0644 hushglow-mqtt.service /etc/systemd/system/
   sudo python3 -m venv /opt/hushglow/mqtt-venv
   sudo /opt/hushglow/mqtt-venv/bin/pip install paho-mqtt==2.1.0
   sudo install -m 0600 /dev/null /etc/hushglow-mqtt.env
   sudoedit /etc/hushglow-mqtt.env
   ```

   Install the distribution's Python venv package first if needed. Create the environment file once. Enter the subscriber account details:

   ```ini
   MQTT_HOST=your-broker-hostname
   MQTT_PORT=8883
   MQTT_USERNAME=your-vm-subscriber
   MQTT_PASSWORD="your-subscriber-password"
   DEVICE_ID=hushglow-01
   MQTT_TOPIC=hushglow/hushglow-01/telemetry
   ```

   For a private CA, also set `MQTT_CA_FILE` to the path of its service-readable PEM file. Otherwise the subscriber uses the VM's system trust store.

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now hushglow-mqtt
   sudo journalctl -u hushglow-mqtt -n 20 --no-pager
   ```

**Board owner**

In `Firmware/HushGlow_With_WIFI/config.h`, set `WIFI_ENABLED` and `CLOUD_ENABLED` to true. Fill in Wi-Fi credentials and the device's MQTT settings from the partner. Put the full PEM certificate, including its boundary lines, inside a C++ raw string such as `R"PEM(...)PEM"` for `MQTT_ROOT_CA`. The board needs DNS and network time for TLS. Flash the sketch and look for `MQTT connected` on Serial.

**Acceptance check**

Stop the laptop USB bridge, power the ESP32 from a separate USB supply with Wi-Fi enabled, and trigger a sensor. On the VM, run `curl -fsS http://127.0.0.1:8080/api/telemetry/hushglow-01` twice a few seconds apart. Verify advancing `uptime_ms` and the expected change in traffic counts. Select `hushglow-01` in the dashboard configuration.

## Enable traffic trends on an existing VM

This backend update enables hourly trends and the 24-hour road-activity line chart. It uses the existing SQLite disk, preserves the latest readings and does not require changes to the firmware, USB bridge, firewall, or service unit. The line chart stores at most one occupancy/light reading per second per device and starts collecting after the update; the existing hourly totals cannot backfill it. Restarting the service briefly interrupts reads and uploads, so coordinate with the firmware teammate.

Run these steps in **local PowerShell** from the repository root, using the branch that contains the updated dashboard and [backend](./telemetry_server.py). Keep the same PowerShell window open so the staging and backup paths are available. Stop if a step fails.

1. If the VM is stopped, start it. If IAP SSH fails just after boot, wait a minute and retry.

   ```powershell
   gcloud.cmd compute instances start hushglow-dev --project=project-519404 --zone=us-central1-a
   ```

2. Upload directly over IAP and verify the checksum. The unique name avoids Cloud Shell's `_(1)` suffixes. Do not delete the previously installed file or the database.

   ```powershell
   $iap = @('--project=project-519404', '--zone=us-central1-a', '--tunnel-through-iap')
   $stage = "telemetry_server.update-$([guid]::NewGuid().ToString('N')).py"
   $local = '.\Cloud\telemetry_server.py'
   gcloud.cmd compute scp $local "hushglow-dev:$stage" @iap
   if ($LASTEXITCODE -ne 0) { throw 'Upload failed.' }

   $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $local).Hash
   $remoteHash = gcloud.cmd compute ssh hushglow-dev @iap --command "sha256sum $stage"
   if ($LASTEXITCODE -ne 0 -or $remoteHash -notmatch "^$hash\s") { throw 'Uploaded file checksum did not match.' }
   ```

3. Back up the installed backend, replace it, and restart the service. Keep the backup path in case you need to roll back.

   ```powershell
   $live = '/opt/hushglow/telemetry_server.py'
   $next = "/opt/hushglow/$stage"
   $backup = "${next}.bak"
   Write-Host "Rollback copy: $backup"
   gcloud.cmd compute ssh hushglow-dev @iap --command "sudo -n test ! -e $backup && sudo -n cp -p $live $backup && sudo -n install -m 0644 $stage $next && sudo -n mv -T $next $live && sudo -n systemctl restart hushglow-telemetry"
   ```

4. Verify from the VM without opening a tunnel for the dashboard. Replace `hushglow-01` if your device uses a different ID.

   ```powershell
   gcloud.cmd compute ssh hushglow-dev @iap --command 'systemctl is-active hushglow-telemetry && curl -fsS http://127.0.0.1:8080/healthz && echo && curl -fsS http://127.0.0.1:8080/api/traffic/hushglow-01'
   ```

   Expect `active`, `{"status": "ok"}`, and JSON with `device_id`, `current_hour_ms`, and `hours`. An empty `hours` array is normal until consecutive ESP32 snapshots arrive.

   Verify the line-chart endpoint too: `gcloud.cmd compute ssh hushglow-dev @iap --command 'curl -fsS http://127.0.0.1:8080/api/activity/hushglow-01'`. Expect `device_id`, `now_ms`, and `points`. The point list starts empty until the ESP32 sends new readings.

   After both checks pass, remove only the staging file: `gcloud.cmd compute ssh hushglow-dev @iap --command "rm -- $stage"`. Keep the rollback copy and start the updated dashboard for the same device.

   If the restart or verification fails after the new file is installed, restore the backup and check service health:

   ```powershell
   gcloud.cmd compute ssh hushglow-dev @iap --command "sudo -n cp -p $backup $next && sudo -n mv -T $next $live && sudo -n systemctl restart hushglow-telemetry"
   gcloud.cmd compute ssh hushglow-dev @iap --command 'systemctl is-active hushglow-telemetry && curl -fsS http://127.0.0.1:8080/healthz'
   ```

Hourly counts use increases in the firmware's directional entry counters, grouped by VM receipt time. Duplicate snapshots are ignored. An interval is counted only when both snapshots land in the same hour, neither the device uptime nor the receipt time advances by more than 10 seconds, and counters do not reset. The dashboard displays the time in the browser's timezone and ranks only completed hours with at least 45 minutes of observed coverage. No data and observed zero traffic are shown separately.

## HTTP interface

| Request                          | Successful response                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------------------- |
| `GET /healthz`                   | `200` with `{"status": "ok"}` when the database is readable                                         |
| `POST /api/telemetry`            | `204` after storing a complete firmware snapshot, sent as `application/json`                        |
| `GET /api/telemetry/<device_id>` | `200` with the latest firmware snapshot as a JSON object; `404` until the device has sent a reading |
| `GET /api/traffic/<device_id>`   | `200` with the last 24 hourly buckets that have observations, directional entry totals, and `observed_ms`; hours with no data are omitted |
| `GET /api/activity/<device_id>`  | `200` with `device_id`, server `now_ms`, and rolling 24-hour `points`: arrays of `[received_ms, uptime_ms, vehicles_on_road, active_lights]`. Optional `?after=<received_ms>` returns only newer points. |

Device IDs may contain ASCII letters, digits, underscores, and hyphens, must start with a letter or digit, and are limited to 64 characters. Requests larger than 8 KiB are rejected. The database lives at `/var/lib/hushglow/telemetry.sqlite3` on the boot disk.

Run the backend tests from the repository root with `py -3 -B -m unittest discover -s Cloud -p test_telemetry_server.py`. To run all backend and USB bridge tests, install `Cloud/requirements-usb.txt` first, then run `py -3 -B -m unittest discover -s Cloud`.
