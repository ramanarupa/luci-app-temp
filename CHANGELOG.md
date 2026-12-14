# Changelog

All notable changes to **luci-app-temp** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.1] — 2026-12-14

### Fixed
- **`luci-temp-wake` left orphan processes on every stop/restart.** It ran
  `logread -f | while …` as a foreground pipeline. procd signals only the
  main shell, and procd gives the service no process group of its own. A shell
  that waits for a foreground pipeline runs its trap only after the pipeline
  ends, which `logread -f` never does. So both halves kept running with
  ppid 1 and polled the sensor in parallel with the new instance. Now
  `logread` and the reader loop are background jobs joined by a FIFO
  (`/var/run/luci-temp-wake.fifo`). The main shell only `wait`s, and its
  TERM trap kills both by PID. If either side ends by itself (e.g. logd
  restarted), the other is stopped too and procd respawns the service.
- **Sensor changes in `/etc/config/luci_temp` were not picked up.** The
  reload trigger was a no-op: procd restarts an instance only when its
  parameters change, and the command line never does. The instance now
  declares `file /etc/config/luci_temp`, so a config change restarts it.
  This includes the ⚙ settings, which is harmless now.

## [1.1.0] — 2026-11-25

### Added
- **External (pushed) sensors**, e.g. a battery-powered Shelly H&T that sleeps
  between reports and therefore cannot be polled:
  - `/www/cgi-bin/luci-temp-push` — CGI receiver,
    `GET ?t=<°C>&rh=<%RH>&batt=<%>`. Each parameter is optional; a missing
    one keeps its previous value. Values must contain only `[0-9.-]` (which
    also rejects newlines), be a plain decimal and be in range
    (−60…125 °C, 0…100 %). The sender is identified by **source IP**, which
    must match an `ext_sensor` section in `/etc/config/luci_temp`. Everything
    else gets 403, so the endpoint is inert on routers without such sections.
    Reports less than 30 s after a point (one wake-up: separate temperature
    and humidity webhooks plus the wake-up poll) merge into it, keeping its
    time. Writers are serialized with a blocking `flock` (busybox has no
    `-w`), each writes a per-process temp file, and only well-formed lines
    are kept. Rejected requests go to syslog (`logread -e luci-temp-push`)
    with control characters replaced; 403s are logged at most once a
    minute.
  - History is kept in RAM (`/tmp/luci-temp/<section>.hist`, 48 h; cleared
    on reboot).
  - Backend: `getData` gains `external[]` (last values, report time,
    `stale_after`) and `now` (router clock); new method
    **`getHistory {id}`** → `{ temp: [[ts, °C]…], rh: [[ts, %]…] }`.
    Both skip malformed lines, so one bad line cannot break the JSON.
    The method list changed, so restart rpcd after upgrading.
  - Widget: per sensor a temperature row and a humidity row, each with a
    **24 h step-line sparkline** (min/max labels, tooltip with report count),
    current value, battery level (orange < 20 %, red < 10 %) and
    "updated N ago" (orange ⚠ when older than `stale_after`, default 3 h).
    History is re-fetched only when a new report arrives. A failed fetch
    keeps the shown graph and retries after 60 s.
  - Requires uhttpd (LuCI on nginx does not run `/cgi-bin/*` as CGI) and
    a plain-HTTP listener without `redirect_https` (Shelly does not follow
    the redirect).
  - **Wake-up poll** (`/etc/init.d/luci-temp-wake` + `/usr/libexec/luci-temp-wake`,
    procd, respawn): Shelly webhooks fire only on a change ≥ 0.5 °C / 5 %RH, so
    a stable room would produce no reports for hours, and a dead battery would
    look the same as a steady temperature. But every wake-up starts with a DHCP
    exchange. The service follows `logread -f -e DHCPACK`, and on an ACK for a
    sensor's `mac` it reads `/rpc/Shelly.GetStatus` while the device is awake.
    The point goes through the same receiver. The result is at least one point
    per wake (≤ 2 h for a Shelly H&T) and an honest "stale" warning. It runs
    only if an `ext_sensor` has `mac` + `poll 'shelly'`.
- ACL: `luci.temp` → `getHistory`.

### Changed
- `luci.temp` and `luci-temp-push` are now tracked with mode 755.

### Fixed
- An RPC error (a status number) no longer replaces the last good data, so
  the widget no longer blanks to "No temperature sensors found".

## [1.0.1] — 2026-07-05

### Fixed
- **Misleading fan reading on boards with inverted PWM wiring** (e.g. BPI-R3:
  DTS `cooling-levels = <255 40 0>` — raw `pwm1 = 255` actually means the fan
  is *off*, not 100%). The backend now prefers, in order: real tachometer RPM
  (`fan*_input`) → **thermal cooling-device state** (`cooling_device*` of type
  `*fan*`, honest level that already accounts for the DTS level table) → raw
  PWM duty only as a last resort when no fan cooling device exists.
- Widget now renders the fan as `off` / `level N/M` / `level M/M (max)`
  instead of a raw PWM percentage; added `pwm-fan` to friendly labels.

## [1.0.0] — 2026-07-05

### Added
- Initial release, targeting OpenWrt 25.x (modern JS-based LuCI, apk).
- **Status → Overview widget** (`28_temp.js`): auto-discovered by
  `view/status/index.js`, renders a "Temperature" section.
- Temperature sources: all `/sys/class/thermal/thermal_zone*` zones plus all
  hwmon `temp*_input` sensors (hwmon devices mirroring a thermal zone are
  deduplicated). On BananaPi BPI-R3 this yields CPU + mt7915 WiFi 2.4/5 GHz.
- Fan reporting: RPM from hwmon `fan*_input`; if the fan has no tachometer
  (e.g. BPI-R3 `pwmfan`), PWM duty (`pwm*`, 0–255) is shown as a percentage.
- Colored gradient bars (green → orange → red by thresholds) with a
  session-peak marker per sensor.
- Own refresh poll, independent of the page-wide LuCI poll; interval
  configurable from the UI (default 5 s).
- Settings modal (⚙): refresh interval, warning/critical thresholds; values
  stored in UCI (`/etc/config/luci_temp`) via ubus, applied on the fly.
- rpcd backend `luci.temp` (`getData`) — shell + jshn, no daemon.
- ACL `luci-app-temp`: read `luci.temp`, read/write UCI `luci_temp`.
- luci.mk `Makefile` for optional OpenWrt SDK builds, MIT `LICENSE`, `README.md`.
