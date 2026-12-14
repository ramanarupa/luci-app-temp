# luci-app-temp

Temperature widget for the LuCI **Status → Overview** page.

![Temperature widget on Status → Overview](screenshots/temperature-widget.png)

*BananaPi BPI-R3: CPU + mt7915 WiFi radios (5 GHz above the 60 °C warning
threshold — orange) + fan state; refresh interval set to 1 s via the ⚙ modal.*

Target platform: **OpenWrt 25.x** (modern JS-based LuCI, `apk`). Developed and
tested on OpenWrt 25.12 / LuCI 26.x on:

- **BananaPi BPI-R3** (MT7986) — CPU + mt7915 WiFi 2.4/5 GHz radios + fan PWM
- **BananaPi BPI-R4 Lite** (MT7987) — CPU only (no WiFi hwmon / no fan on board);
  the widget degrades gracefully to whatever sensors the board exposes

## Features

- CPU/SoC temperature from `/sys/class/thermal/thermal_zone*`
- Any hwmon `temp*_input` sensors (e.g. mt7915/mt7986 WiFi radios); hwmon
  devices that mirror a thermal zone are deduplicated automatically
- Fan: real RPM from hwmon `fan*_input` when a tachometer exists; otherwise the
  **thermal cooling-device level** (`off` / `level N/M`). Raw PWM duty is used
  only as a last resort — on some boards (BPI-R3) the PWM wiring is inverted
  (`cooling-levels = <255 40 0>`), so raw `pwm1` would read backwards
- Colored gradient bars (green → orange → red by thresholds) with a
  session-peak marker per sensor
- Own refresh poll, independent of the page-wide LuCI poll — **interval is
  configurable from the UI** (default 5 s)
- ⚙ settings modal: refresh interval + warning/critical thresholds, stored in
  UCI (`/etc/config/luci_temp`), applied on the fly without page reload
- **External sensors that push their readings** (e.g. a battery Shelly H&T
  Wi-Fi thermometer/hygrometer, which sleeps between reports and cannot be
  polled): temperature + humidity rows with a **24 h trend sparkline**,
  battery level and report age — see [External sensors](#external-sensors-push)

## Project structure

| File | Purpose |
|---|---|
| `htdocs/luci-static/resources/view/status/include/28_temp.js` | Overview widget (frontend) |
| `root/usr/libexec/rpcd/luci.temp` | rpcd plugin: ubus object `luci.temp`, method `getData` |
| `root/usr/libexec/rpcd/luci.temp` | (also method `getHistory` — history of a pushed sensor) |
| `root/usr/share/rpcd/acl.d/luci-app-temp.json` | ACL: read `luci.temp`, read/write UCI `luci_temp` |
| `root/www/cgi-bin/luci-temp-push` | CGI receiver for pushed sensor readings (webhooks) |
| `root/etc/init.d/luci-temp-wake`, `root/usr/libexec/luci-temp-wake` | optional wake-up poll service (DHCPACK → Shelly.GetStatus) |
| `root/etc/config/luci_temp` | UCI config: `poll_interval`, `warn_temp`, `crit_temp`, `ext_sensor` sections |
| `Makefile` | luci.mk package Makefile (for OpenWrt SDK builds) |

## Installation

No compilation is needed — everything is interpreted (shell + JS). Copy the
files to the router (the last two only if you use the wake-up poll):

```sh
ROUTER=root@192.168.1.1

scp htdocs/luci-static/resources/view/status/include/28_temp.js \
    $ROUTER:/www/luci-static/resources/view/status/include/
scp root/usr/libexec/rpcd/luci.temp $ROUTER:/usr/libexec/rpcd/
scp root/usr/share/rpcd/acl.d/luci-app-temp.json $ROUTER:/usr/share/rpcd/acl.d/
scp root/www/cgi-bin/luci-temp-push $ROUTER:/www/cgi-bin/
scp root/etc/config/luci_temp $ROUTER:/etc/config/     # fresh install only
scp root/usr/libexec/luci-temp-wake $ROUTER:/usr/libexec/
scp root/etc/init.d/luci-temp-wake $ROUTER:/etc/init.d/

ssh $ROUTER 'chmod 755 /usr/libexec/rpcd/luci.temp /www/cgi-bin/luci-temp-push \
    /usr/libexec/luci-temp-wake /etc/init.d/luci-temp-wake && /etc/init.d/rpcd restart'
```

Verify the backend:

```sh
ssh $ROUTER 'ubus call luci.temp getData'
```

Expected output — a JSON object with `sensors` (millidegrees) and `fans`
(rpm and/or pwm) arrays.

Then open **Status → Overview** in LuCI and hard-reload the page
(Ctrl+Shift+R) to bypass the browser cache. A new **Temperature** section
appears between *Storage* and *Ports*.

### Surviving sysupgrade

Files outside `/etc/config/` are lost on sysupgrade — add them to
`/etc/sysupgrade.conf`:

```
/www/luci-static/resources/view/status/include/28_temp.js
/usr/libexec/rpcd/luci.temp
/usr/share/rpcd/acl.d/luci-app-temp.json
/www/cgi-bin/luci-temp-push
/usr/libexec/luci-temp-wake
/etc/init.d/luci-temp-wake
```

(`/etc/config/luci_temp` is preserved automatically. The `/etc/rc.d/S99luci-temp-wake`
symlink is not: run `/etc/init.d/luci-temp-wake enable` after a sysupgrade.)

### Uninstall

```sh
ssh $ROUTER 'rm -f /www/luci-static/resources/view/status/include/28_temp.js \
    /usr/libexec/rpcd/luci.temp /usr/share/rpcd/acl.d/luci-app-temp.json \
    /www/cgi-bin/luci-temp-push /etc/config/luci_temp && rm -rf /tmp/luci-temp && \
    /etc/init.d/rpcd restart'
ssh $ROUTER '/etc/init.d/luci-temp-wake disable; /etc/init.d/luci-temp-wake stop; \
    rm -f /etc/init.d/luci-temp-wake /usr/libexec/luci-temp-wake'
```

(and remove the lines from `/etc/sysupgrade.conf`).

## SDK build (optional)

Drop this directory into `feeds/luci/applications/` (or `package/`) of an
OpenWrt buildroot/SDK and build `luci-app-temp` as usual.

## Configuration

`/etc/config/luci_temp`:

```
config settings 'settings'
	option poll_interval '5'    # refresh interval, seconds (1..3600)
	option warn_temp '60'       # orange threshold, °C
	option crit_temp '75'       # red threshold, °C
```

Editable from the UI via the ⚙ button in the widget; manual `uci` edits are
picked up on the next page load.

## External sensors (push)

Some sensors can't be polled. A battery Shelly H&T (Gen3) sleeps in deep sleep
and wakes only every 2 h or when a reading changes past its threshold. They
can, however, **send** their readings to a URL on each report. The router
accepts them at `/cgi-bin/luci-temp-push` and the widget shows them.

1. Declare the sensor (its IP should be fixed, e.g. by a DHCP static lease):

   ```sh
   uci set luci_temp.shelly_ht=ext_sensor
   uci set luci_temp.shelly_ht.name='Shelly H&T'
   uci set luci_temp.shelly_ht.ip='192.168.1.50'
   uci set luci_temp.shelly_ht.stale_after='10800'   # optional; seconds; default 3 h
   uci commit luci_temp
   ```

   The section name (`shelly_ht`) is the sensor id; letters, digits and `_` only.

2. Make the sensor call
   `http://<router>/cgi-bin/luci-temp-push?t=<°C>&rh=<%RH>&batt=<%>`.
   All three parameters are optional. A parameter that is missing or isn't a
   plain decimal keeps its previous value. For Shelly Gen2+/Gen3, add a webhook
   per event. URL tokens (`${…}`) may reference the event and the whole device
   status. Run this while the device is awake (press its button, or catch a
   wake-up). Note that `enable` defaults to **false**.

   ```sh
   S=192.168.1.50; R=http://192.168.1.1/cgi-bin/luci-temp-push
   B='&batt=${status[\"devicepower:0\"].battery.percent}'
   curl -X POST http://$S/rpc -d '{"id":1,"method":"Webhook.Create","params":{"cid":0,"enable":true,
     "event":"temperature.change","name":"luci-temp t",
     "urls":["'$R'?t=${ev.tC}&rh=${status[\"humidity:0\"].rh}'$B'"]}}'
   curl -X POST http://$S/rpc -d '{"id":1,"method":"Webhook.Create","params":{"cid":0,"enable":true,
     "event":"humidity.change","name":"luci-temp rh",
     "urls":["'$R'?rh=${ev.rh}&t=${status[\"temperature:0\"].tC}'$B'"]}}'
   ```

3. **Optional but recommended for Shelly H&T: wake-up poll.** Webhooks fire only on
   a change ≥ 0.5 °C / 5 %RH. In a stable room that means hours without a report,
   and a dead battery would look the same as a steady temperature. Every wake-up
   (every ≤ 2 h, plus on changes and button presses) starts with a DHCP exchange,
   and dnsmasq logs it. The `luci-temp-wake` service follows `logread -f -e DHCPACK`.
   On an ACK for the sensor's MAC it reads `http://<ip>/rpc/Shelly.GetStatus` while
   the device is awake and records a point through the same receiver. If the sensor
   doesn't answer, that goes to syslog (`logread -e luci-temp-wake`).

   ```sh
   uci set luci_temp.shelly_ht.mac='aa:bb:cc:dd:ee:ff'
   uci set luci_temp.shelly_ht.poll='shelly'      # Shelly Gen2+/Gen3 RPC
   uci commit luci_temp
   /etc/init.d/luci-temp-wake enable
   /etc/init.d/luci-temp-wake start               # no-op if no sensor has mac+poll
   ```

   It needs dnsmasq to log DHCP (the default; `quietdhcp` must stay off). The
   service restarts by itself when `/etc/config/luci_temp` changes, so a new or
   edited sensor needs no manual restart.

Requirements: LuCI served by **uhttpd**, which runs `/cgi-bin/*` as CGI
(nginx-based LuCI does not). The webhook must also reach plain HTTP: with
`uhttpd.main.redirect_https=1` (common with luci-ssl) the sensor gets a
redirect, does not follow it, and nothing is recorded. Matching is by IPv4
`REMOTE_ADDR`; a sensor that pushes over IPv6 would get 403.

How it behaves:

- **Who may push.** Requests are accepted only from the `ip` of an
  `ext_sensor` section. Anything else gets 403, so the endpoint is inert
  until you declare a sensor. Rejected requests go to syslog
  (`logread -e luci-temp-push`): 403s at most once a minute, 400s every time.
- **What counts as a value.** A plain decimal in range: −60…125 °C,
  0…100 % for humidity and battery. Anything else is ignored.
- **Where history lives.** It is kept in RAM at
  `/tmp/luci-temp/<id>.hist`, one line per report
  (`<unix-time> <temp> <rh> <batt>`), trimmed to 48 h. A reboot clears it.
- **One wake-up, one point.** Reports less than 30 s after a point are
  merged into it, and the point keeps its original time. A Shelly fires its
  temperature and humidity webhooks separately on the same wake-up, and the
  wake-up poll arrives at the same moment.
- **What the widget shows.** Each sensor gets a temperature row and a
  humidity row. Each row has a 24 h **step-line** sparkline: a pushed value
  holds until the next report. Min/max labels sit inside the sparkline, and
  its tooltip gives the range and number of reports. Next to it are the
  current value, battery (orange < 20 %, red < 10 %) and "updated N ago".
  The age turns orange with ⚠ after `stale_after`.
- **What the backend returns.** `ubus call luci.temp getData` → `external[]`
  (+ `now`, the router clock). `ubus call luci.temp getHistory '{"id":"shelly_ht"}'`
  → `{ "temp": [[ts, °C]…], "rh": [[ts, %]…] }`.

## How it works

The Overview page (`view/status/index.js`) auto-discovers all
`view/status/include/NN_*.js` files and polls them at the global LuCI poll
interval. This widget instead registers its **own** poll
(`poll.add(fn, interval)`) with the interval from UCI, keeps a persistent DOM
node and mutates it in place — so its refresh rate is independent of the
page-wide poll. The `load()` hook does real work only once; subsequent global
ticks are no-ops.

The rpcd backend is a plain shell script (jshn) executed on demand — no
daemon, no polling on the router side. Pushed sensors are the only state:
the CGI receiver appends to a small file in `/tmp`, and the widget re-reads
that sensor's history only when its last-report time changes.

## License

[MIT](LICENSE). See [CHANGELOG.md](CHANGELOG.md) for release history.
