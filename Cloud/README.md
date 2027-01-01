# MQTT telemetry on Google Cloud

The ESP32 publishes directly over Wi-Fi to the VM's authenticated Mosquitto listener on TCP `8883`. A separate subscriber delivers snapshots to the Python/SQLite API on `127.0.0.1:8080`. The dashboard reads the API through SSH via Identity-Aware Proxy (IAP). Never expose port `8080` or allow direct public SSH.

The service stores the latest snapshot and traffic history on the VM's persistent disk. Stopping the VM preserves saved data but stops collection. The 24-hour window keeps moving, so downtime shows as missing coverage, not zero traffic. Closing the dashboard does not affect collection while the board, broker, and subscriber are running.

## Start and stop after initial setup

No file uploads or redeployment are needed for each session. Run these commands in local PowerShell (not in Cloud Shell). Use two windows: one for the tunnel and one for the dashboard. This assumes the Google Cloud CLI and Node.js 22.18 or newer are already installed.

### Start a session

1. In the first PowerShell window, start the VM if it is stopped.

   ```powershell
   gcloud.cmd compute instances start hushglow-dev --project=project-519404 --zone=us-central1-a
   ```

   If `gcloud.cmd` asks you to sign in, run `gcloud.cmd auth login` with the Google account that has access to the VM, then retry. If the VM is already running, skip the start command. Mosquitto, the subscriber, and the API start automatically when the VM boots.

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
   $env:VITE_TELEMETRY_DEVICE_ID = 'hushglow-01'
   npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
   ```

5. Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/) and verify that the **Live overview** shows readings. Use `vm-check` only with the sample snapshot in the API setup below.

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
| Check the broker and MQTT subscriber                      | `sudo systemctl status mosquitto hushglow-mqtt --no-pager` |
| Read MQTT subscriber logs                                 | `sudo journalctl -u hushglow-mqtt -n 40 --no-pager` |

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

## Deploy the MQTT broker and subscriber

The [ESP32 sketch](../Firmware/HushGlow_With_WIFI/HushGlow_With_WIFI.ino) publishes one JSON snapshot per second using MQTT 3.1.1 over TLS, with QoS 0 and retain off. The board needs only Wi-Fi and power after flashing. Serial is available for diagnostics, not cloud transport. Readings may be missed during outages.

On a fresh Debian 13 telemetry VM, deploy the API first. Reserve and attach a static external IPv4; keep inbound MQTT closed during setup. The static address can incur charges and is embedded in the broker certificate, so keep it assigned. Run the following in local PowerShell. Skip the reserve and attach commands if the deployment already has its address.

```powershell
gcloud.cmd compute addresses create hushglow-mqtt-ip --project=project-519404 --region=us-central1
$ip = gcloud.cmd compute addresses describe hushglow-mqtt-ip --project=project-519404 --region=us-central1 --format='value(address)'
gcloud.cmd compute instances add-access-config hushglow-dev --project=project-519404 --zone=us-central1-a --network-interface=nic0 --address=$ip
```

From the repository root, upload the setup files over IAP and install the broker:

```powershell
$vm = @('--project=project-519404', '--zone=us-central1-a', '--tunnel-through-iap')
gcloud.cmd compute ssh hushglow-dev @vm --command 'mkdir -m 700 hushglow-mqtt-setup'
gcloud.cmd compute scp @vm .\Cloud\install_mqtt.sh .\Cloud\hushglow-mqtt.conf .\Cloud\hushglow-mqtt.acl .\Cloud\hushglow-mqtt.service .\Cloud\mqtt_bridge.py 'hushglow-dev:hushglow-mqtt-setup'
$install = "cd hushglow-mqtt-setup && sed -i 's/\r$//' install_mqtt.sh hushglow-mqtt.conf hushglow-mqtt.acl hushglow-mqtt.service && sudo apt-get update && sudo apt-get install -y mosquitto python3-paho-mqtt openssl && sudo bash install_mqtt.sh $ip"
gcloud.cmd compute ssh hushglow-dev @vm --command $install
gcloud.cmd compute ssh hushglow-dev @vm --command 'systemctl is-active mosquitto hushglow-mqtt hushglow-telemetry && sudo journalctl -u hushglow-mqtt -n 10 --no-pager'
```

Stop if any command fails. Look for `Subscribed to hushglow/hushglow-01/telemetry` before allowing ingress. Use the hotspot's public CIDR as `$source` if it is stable. Otherwise, allow changing hotspot IPs on the authenticated TLS listener only:

```powershell
$source = '0.0.0.0/0'
gcloud.cmd compute firewall-rules create hushglow-allow-mqtt-tls --project=project-519404 --network=hushglow-vpc --direction=INGRESS --allow=tcp:8883 --source-ranges=$source --target-tags=hushglow-mqtt-tls
gcloud.cmd compute instances add-tags hushglow-dev --project=project-519404 --zone=us-central1-a --tags=hushglow-mqtt-tls
```

The API stays on loopback and SSH stays restricted to IAP. The installer refuses to overwrite existing credentials. The broker certificate is valid for one year; renew it with the same CA and IP before expiry. Keep the CA signing key private.

## Enable traffic trends on an existing VM

The backend stores hourly trends and the 24-hour road-activity series on its SQLite disk. The line chart stores at most one occupancy/light reading per second per device. Occupancy history cannot be reconstructed from hourly entry totals. Restarting the API briefly interrupts reads and ingestion.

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

Run the backend tests from the repository root with `py -3 -B -m unittest discover -s Cloud -p test_telemetry_server.py`.
