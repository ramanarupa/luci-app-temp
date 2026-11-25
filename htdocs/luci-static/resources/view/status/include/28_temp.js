'use strict';
'require baseclass';
'require dom';
'require poll';
'require rpc';
'require ui';

var callTempData = rpc.declare({
	object: 'luci.temp',
	method: 'getData'
});

var callTempHistory = rpc.declare({
	object: 'luci.temp',
	method: 'getHistory',
	params: [ 'id' ]
});

var callUciGet = rpc.declare({
	object: 'uci',
	method: 'get',
	params: [ 'config', 'section' ],
	expect: { values: {} }
});

var callUciSet = rpc.declare({
	object: 'uci',
	method: 'set',
	params: [ 'config', 'section', 'values' ]
});

var callUciCommit = rpc.declare({
	object: 'uci',
	method: 'commit',
	params: [ 'config' ]
});

var SENSOR_LABELS = {
	'cpu-thermal': _('CPU'),
	'cpu_thermal': _('CPU'),
	'soc-thermal': _('SoC'),
	'mt7915_phy0': _('WiFi 2.4 GHz'),
	'mt7915_phy1': _('WiFi 5 GHz'),
	'mt7986_phy0': _('WiFi 2.4 GHz'),
	'mt7986_phy1': _('WiFi 5 GHz'),
	'pwmfan':      _('Fan'),
	'pwm-fan':     _('Fan')
};

var COLOR_OK   = '#5cb85c',
    COLOR_WARN = '#f0ad4e',
    COLOR_CRIT = '#d9534f',
    COLOR_TEMP = '#e67e22',
    COLOR_RH   = '#3498db';

var HISTORY_WINDOW = 86400;	/* sparkline span, seconds */

return baseclass.extend({
	title: _('Temperature'),

	cfg: { interval: 5, warn: 60, crit: 75 },
	peaks: {},
	hist: {},
	histBusy: {},
	lastData: null,
	rootNode: null,
	pollFn: null,
	loaded: false,

	load: function() {
		/* Data refresh is driven by our own poll (configurable interval),
		 * so only do real work on the very first invocation. */
		if (this.loaded)
			return Promise.resolve(null);

		this.loaded = true;

		return Promise.all([
			L.resolveDefault(callUciGet('luci_temp', 'settings'), {}),
			L.resolveDefault(callTempData(), null)
		]);
	},

	render: function(data) {
		if (data && !this.rootNode) {
			this.rootNode = E('div');
			this.applyConfig(L.isObject(data[0]) ? data[0] : {});
			this.updateView(data[1]);
			this.startPoll();
		}

		return this.rootNode;
	},

	applyConfig: function(values) {
		this.cfg.interval = Math.min(3600, Math.max(1, parseInt(values.poll_interval) || 5));
		this.cfg.warn = Math.min(150, Math.max(20, parseInt(values.warn_temp) || 60));
		this.cfg.crit = Math.min(150, Math.max(this.cfg.warn + 1, parseInt(values.crit_temp) || 75));
	},

	startPoll: function() {
		if (this.pollFn)
			poll.remove(this.pollFn);

		this.pollFn = L.bind(function() {
			return L.resolveDefault(callTempData(), null)
				.then(L.bind(this.updateView, this));
		}, this);

		poll.add(this.pollFn, this.cfg.interval);
	},

	colorFor: function(t) {
		if (t >= this.cfg.crit)
			return COLOR_CRIT;

		if (t >= this.cfg.warn)
			return COLOR_WARN;

		return COLOR_OK;
	},

	renderSensorRow: function(s) {
		var t = s.temp / 1000,
		    pct = Math.max(0, Math.min(100, t)),
		    color = this.colorFor(t);

		var peak = this.peaks[s.id] = Math.max(this.peaks[s.id] || 0, t),
		    peakPct = Math.max(0, Math.min(100, peak));

		return E('div', { 'style': 'display:flex; align-items:center; gap:10px; margin:7px 0' }, [
			E('span', {
				'style': 'flex:0 0 9em; overflow:hidden; text-overflow:ellipsis; white-space:nowrap',
				'title': s.name
			}, SENSOR_LABELS[s.name] || s.name),
			E('div', { 'style': 'position:relative; flex:1 1 auto; height:12px; background:rgba(128,128,128,.18); border-radius:6px' }, [
				E('div', { 'style': 'position:absolute; left:0; top:0; bottom:0; border-radius:6px; ' +
					'transition:width .4s ease; ' +
					'width:' + pct.toFixed(1) + '%; ' +
					'background:linear-gradient(90deg,' + COLOR_OK + ',' + color + ')' }),
				E('div', {
					'style': 'position:absolute; top:-2px; bottom:-2px; width:2px; background:rgba(128,128,128,.65); ' +
						'left:' + peakPct.toFixed(1) + '%',
					'title': _('Session peak') + ': ' + peak.toFixed(1) + ' °C'
				})
			]),
			E('span', { 'style': 'flex:0 0 5.5em; text-align:right; font-weight:bold; color:' + color },
				t.toFixed(1) + ' °C')
		]);
	},

	renderFanRow: function(f) {
		var txt;

		if (f.rpm != null)
			txt = '🌀 %d '.format(f.rpm) + _('rpm');
		else if (f.state != null && f.max_state)
			txt = (f.state == 0)
				? '🌀 ' + _('off')
				: '🌀 ' + _('level %d/%d').format(f.state, f.max_state) +
					(f.state == f.max_state ? ' (' + _('max') + ')' : '');
		else if (f.pwm != null)
			txt = '🌀 ' + _('PWM') + ' %d%%'.format(Math.round(f.pwm / 255 * 100));
		else
			return null;

		return E('div', { 'style': 'display:flex; align-items:center; gap:10px; margin:7px 0' }, [
			E('span', { 'style': 'flex:0 0 9em' }, SENSOR_LABELS[f.name] || f.name),
			E('span', { 'style': 'flex:1 1 auto; opacity:.8' }, txt)
		]);
	},

	fmtAge: function(s) {
		if (s < 60)
			return _('%d s').format(s);

		if (s < 3600)
			return _('%d min').format(Math.floor(s / 60));

		if (s < 86400)
			return _('%d h %d min').format(Math.floor(s / 3600), Math.floor(s % 3600 / 60));

		return _('%d d %d h').format(Math.floor(s / 86400), Math.floor(s % 86400 / 3600));
	},

	/* History is re-read only when the sensor reported something new (a
	 * report merged into the same wake-up keeps its ts, so compare values
	 * too). A failed read keeps what is shown and retries in a minute
	 * rather than on every (1 s) poll. */
	fetchHistory: function(e) {
		var h = this.hist[e.id],
		    key = [ e.ts, e.temp, e.rh ].join('|');

		if ((h && (h.key == key || h.retryAt > Date.now())) || this.histBusy[e.id])
			return;

		this.histBusy[e.id] = true;

		L.resolveDefault(callTempHistory(e.id), null).then(L.bind(function(res) {
			var old = this.hist[e.id] || {};

			this.histBusy[e.id] = false;

			if (L.isObject(res) && Array.isArray(res.temp) && Array.isArray(res.rh))
				this.hist[e.id] = { key: key, temp: res.temp, rh: res.rh };
			else
				this.hist[e.id] = { key: old.key, temp: old.temp || [], rh: old.rh || [],
				                    retryAt: Date.now() + 60000 };

			this.updateView(null);
		}, this));
	},

	/* Step line: a pushed sensor reports only on change, so each value
	 * holds until the next report. */
	renderSparkline: function(points, now, color, unit, minSpan) {
		var W = 1000, H = 100,
		    start = now - HISTORY_WINDOW,
		    box = E('div', { 'style': 'position:relative; flex:1 1 auto; height:28px; background:rgba(128,128,128,.10); border-radius:4px; overflow:hidden' }),
		    vis = [], before = null, count = 0;

		(points || []).filter(function(p) {
			return Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]);
		}).sort(function(a, b) {
			return a[0] - b[0];
		}).forEach(function(p) {
			if (p[0] < start)
				before = p;
			else if (p[0] <= now) {
				vis.push(p);
				count++;
			}
		});

		/* the last value before the window still holds at its left edge */
		if (before)
			vis.unshift([ start, before[1] ]);

		if (!vis.length) {
			box.setAttribute('title', _('No history yet'));
			return box;
		}

		var vals = vis.map(function(p) { return +p[1]; }),
		    min = Math.min.apply(null, vals),
		    max = Math.max.apply(null, vals),
		    lo = min, hi = max;

		if (hi - lo < minSpan) {
			lo = (min + max - minSpan) / 2;
			hi = lo + minSpan;
		}

		var pad = (hi - lo) * 0.15;
		lo -= pad;
		hi += pad;

		var x = function(ts) { return ((ts - start) / HISTORY_WINDOW * W).toFixed(1); },
		    y = function(v) { return (H - (v - lo) / (hi - lo) * H).toFixed(1); },
		    line = 'M' + x(vis[0][0]) + ',' + y(vis[0][1]);

		for (var i = 1; i < vis.length; i++)
			line += 'H' + x(vis[i][0]) + 'V' + y(vis[i][1]);

		line += 'H' + x(now);

		var area = line + 'V' + H + 'H' + x(vis[0][0]) + 'Z',
		    lbl = 'position:absolute; left:4px; font-size:10px; line-height:11px; opacity:.6; pointer-events:none';

		/* markup is built only from numbers and constants */
		box.innerHTML =
			'<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" width="100%" height="100%" style="display:block">' +
				'<path d="' + area + '" fill="' + color + '" fill-opacity=".15" stroke="none"/>' +
				'<path d="' + line + '" fill="none" stroke="' + color + '" stroke-width="2" vector-effect="non-scaling-stroke"/>' +
			'</svg>';

		box.appendChild(E('span', { 'style': lbl + '; top:1px' }, max.toFixed(1)));
		box.appendChild(E('span', { 'style': lbl + '; bottom:1px' }, min.toFixed(1)));
		box.setAttribute('title', _('Last 24 h: %s … %s %s, reports: %d')
			.format(min.toFixed(1), max.toFixed(1), unit, count));

		return box;
	},

	renderTrendRow: function(label, labelStyle, points, now, value, color, unit, minSpan) {
		return E('div', { 'style': 'display:flex; align-items:center; gap:10px; margin:4px 0' }, [
			E('span', {
				'style': 'flex:0 0 9em; overflow:hidden; text-overflow:ellipsis; white-space:nowrap' + labelStyle,
				'title': label
			}, [ label ]),	/* array child = text node: name comes from UCI */
			this.renderSparkline(points, now, color, unit, minSpan),
			E('span', { 'style': 'flex:0 0 5.5em; text-align:right; font-weight:bold; color:' + color },
				isNaN(value) ? '—' : value.toFixed(1) + ' ' + unit)
		]);
	},

	renderExtSensor: function(e, now, first) {
		var h = this.hist[e.id] || {},
		    t = parseFloat(e.temp),
		    rh = parseFloat(e.rh),
		    batt = parseFloat(e.battery),
		    age = (e.ts != null) ? Math.max(0, now - e.ts) : null,
		    stale = (age == null || age > (e.stale_after || 10800)),
		    rows = [], info = [];

		rows.push(this.renderTrendRow(e.name, '', h.temp, now, t, COLOR_TEMP, '°C', 1));

		if (!isNaN(rh))
			rows.push(this.renderTrendRow(_('Humidity'), '; padding-left:1em; opacity:.8', h.rh, now, rh, COLOR_RH, '%', 5));

		if (!isNaN(batt))
			info.push(E('span', {
				'style': (batt < 20) ? 'color:' + (batt < 10 ? COLOR_CRIT : COLOR_WARN) : ''
			}, '🔋 %d %%'.format(Math.round(batt))));

		info.push(E('span', {
			'style': stale ? 'color:' + COLOR_WARN : '',
			'title': (e.ts != null) ? new Date(e.ts * 1000).toLocaleString() : ''
		}, (age == null)
			? _('no reports yet')
			: _('updated %s ago').format(this.fmtAge(age)) + (stale ? ' ⚠' : '')));

		rows.push(E('div', { 'style': 'display:flex; flex-wrap:wrap; gap:14px; margin:2px 0 6px calc(9em + 10px); font-size:90%; opacity:.75' }, info));

		return E('div', {
			'style': first ? 'margin-top:10px; padding-top:6px; border-top:1px solid rgba(128,128,128,.2)' : 'margin-top:8px'
		}, rows);
	},

	updateView: function(data) {
		/* an RPC error resolves to a status number: keep the last good data */
		if (L.isObject(data))
			this.lastData = data;

		data = this.lastData;

		var sensors = (L.isObject(data) && Array.isArray(data.sensors)) ? data.sensors : [],
		    fans = (L.isObject(data) && Array.isArray(data.fans)) ? data.fans : [],
		    ext = (L.isObject(data) && Array.isArray(data.external)) ? data.external : [],
		    now = (L.isObject(data) && data.now) ? data.now : Math.floor(Date.now() / 1000),
		    nodes = [];

		if (!sensors.length && !fans.length && !ext.length)
			nodes.push(E('em', {}, _('No temperature sensors found')));

		sensors.forEach(L.bind(function(s) { nodes.push(this.renderSensorRow(s)); }, this));
		fans.forEach(L.bind(function(f) {
			var row = this.renderFanRow(f);
			if (row) nodes.push(row);
		}, this));
		ext.forEach(L.bind(function(e, i) {
			if (e.ts != null)
				this.fetchHistory(e);

			nodes.push(this.renderExtSensor(e, now, i == 0));
		}, this));

		nodes.push(E('div', { 'style': 'display:flex; justify-content:flex-end; align-items:center; gap:10px; margin-top:8px' }, [
			E('span', { 'style': 'font-size:90%; opacity:.55' },
				_('Refresh every %d s · warn %d °C · crit %d °C').format(this.cfg.interval, this.cfg.warn, this.cfg.crit)),
			E('button', {
				'class': 'cbi-button cbi-button-neutral',
				'style': 'padding:1px 8px',
				'title': _('Settings'),
				'click': ui.createHandlerFn(this, 'handleSettings')
			}, '⚙')
		]));

		dom.content(this.rootNode, nodes);
	},

	handleSettings: function(ev) {
		var intervalInput = E('input', { 'type': 'number', 'class': 'cbi-input-text', 'min': '1', 'max': '3600', 'value': this.cfg.interval }),
		    warnInput = E('input', { 'type': 'number', 'class': 'cbi-input-text', 'min': '20', 'max': '150', 'value': this.cfg.warn }),
		    critInput = E('input', { 'type': 'number', 'class': 'cbi-input-text', 'min': '20', 'max': '150', 'value': this.cfg.crit });

		ui.showModal(_('Temperature: settings'), [
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Refresh interval, s')),
				E('div', { 'class': 'cbi-value-field' }, intervalInput)
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Warning threshold, °C')),
				E('div', { 'class': 'cbi-value-field' }, warnInput)
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Critical threshold, °C')),
				E('div', { 'class': 'cbi-value-field' }, critInput)
			]),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')),
				' ',
				E('button', {
					'class': 'btn cbi-button-positive important',
					'click': ui.createHandlerFn(this, 'handleSettingsSave', intervalInput, warnInput, critInput)
				}, _('Save'))
			])
		]);
	},

	handleSettingsSave: function(intervalInput, warnInput, critInput, ev) {
		var values = {
			poll_interval: String(Math.min(3600, Math.max(1, parseInt(intervalInput.value) || 5))),
			warn_temp: String(Math.min(150, Math.max(20, parseInt(warnInput.value) || 60))),
			crit_temp: String(Math.min(150, Math.max(20, parseInt(critInput.value) || 75)))
		};

		return callUciSet('luci_temp', 'settings', values)
			.then(function() { return callUciCommit('luci_temp'); })
			.then(L.bind(function() {
				this.applyConfig(values);
				this.startPoll();
				this.updateView(null);
				ui.hideModal();
			}, this))
			.catch(function(e) {
				ui.hideModal();
				ui.addNotification(null, E('p', _('Failed to save settings: %s').format(e.message || e)), 'error');
			});
	}
});
