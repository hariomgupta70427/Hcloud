/*
 * S1 spike harness — runs in the page, inside the Capacitor WebView.
 *
 * Classic script, no imports, no build step. All URLs relative so the same
 * files run at the root of a scratch Capacitor app (Option A) and under
 * /s1-spike/ inside the real HCloud shell (Option B).
 *
 * What it proves, in order (each test records PASS / FAIL / SKIP + evidence):
 *   env        — user agent, WebView/Chrome version, secure context, origin
 *   bridge-pre — window.Capacitor injected? isNativePlatform? App.getInfo()
 *                (a REAL plugin call through the native bridge)
 *   sw-*       — Service Worker registration, controller identity, reload need
 *   range-*    — Range fetch interception through the SW bridge (206 / 200 /
 *                416 / HEAD), byte-exact against the fixture
 *   video      — a real <video> element loading + seeking through the SW
 *   shared     — SharedWorker existence, construct, ping/pong, IndexedDB in it
 *   dedicated  — dedicated Worker ping/pong, IndexedDB in it, 1 MiB chunked
 *                transfer back to the page, byte-exact
 *   mode       — which worker mode the real app would pick here (inline copy
 *                of packages/core/src/workerSupport.ts pickWorkerMode)
 *   bridge-post— the SAME plugin call again after the SW is controlling the
 *                page and after streams have run (bridge survival = the
 *                question), plus a plain asset fetch (normal loading intact)
 *
 * Results render on screen, land in window.__S1_RESULTS__, are logged to
 * console as '[s1-spike] ...' (visible in chrome://inspect and logcat),
 * and can be copied/downloaded as JSON. Nothing here declares a go/no-go:
 * it reports per-question results; S1-REPORT.md interprets them.
 */

(function () {
    'use strict';

    var results = [];
    var fixture = null; // { bytes: Uint8Array, size: number, fnv: number }
    var resumedAfterReload = false;
    try {
        resumedAfterReload = sessionStorage.getItem('s1-spike-reloaded') === '1';
        sessionStorage.removeItem('s1-spike-reloaded');
    } catch (_) { /* sessionStorage may be unavailable; non-fatal */ }

    function log(line) {
        try {
            console.log('[s1-spike] ' + line);
        } catch (_) { /* ignore */ }
    }

    function fnv1a(bytes) {
        var h = 0x811c9dc5;
        for (var i = 0; i < bytes.length; i++) {
            h ^= bytes[i];
            h = Math.imul(h, 0x01000193) >>> 0;
        }
        return h >>> 0;
    }

    function hex(n) {
        return '0x' + ('00000000' + n.toString(16)).slice(-8);
    }

    function record(group, name, status, detail, ms) {
        var r = { group: group, name: name, status: status, detail: detail || '', ms: ms == null ? null : Math.round(ms) };
        results.push(r);
        log(status + ' [' + group + '] ' + name + (detail ? ' — ' + detail : '') + (ms != null ? ' (' + Math.round(ms) + ' ms)' : ''));
        render();
        return r;
    }

    function timeout(ms, what) {
        return new Promise(function (_, reject) {
            setTimeout(function () { reject(new Error('timed out after ' + ms + ' ms: ' + what)); }, ms);
        });
    }

    function withTimeout(promise, ms, what) {
        return Promise.race([promise, timeout(ms, what)]);
    }

    /* ── Results UI ─────────────────────────────────────────────────────── */

    function render() {
        var tbody = document.getElementById('results-body');
        if (!tbody) return;
        var html = '';
        for (var i = 0; i < results.length; i++) {
            var r = results[i];
            var cls = r.status === 'PASS' ? 'pass' : r.status === 'FAIL' ? 'fail' : 'skip';
            html += '<tr><td>' + esc(r.group) + '</td><td>' + esc(r.name) + '</td>' +
                '<td class="' + cls + '">' + esc(r.status) + '</td>' +
                '<td>' + esc(r.detail) + '</td>' +
                '<td>' + (r.ms == null ? '—' : r.ms + ' ms') + '</td></tr>';
        }
        tbody.innerHTML = html;
        var pass = results.filter(function (r) { return r.status === 'PASS'; }).length;
        var fail = results.filter(function (r) { return r.status === 'FAIL'; }).length;
        var skip = results.filter(function (r) { return r.status === 'SKIP'; }).length;
        var summary = document.getElementById('summary');
        if (summary) summary.textContent = 'Ran ' + results.length + ': ' + pass + ' PASS, ' + fail + ' FAIL, ' + skip + ' SKIP.';
        var verdicts = document.getElementById('verdicts');
        if (verdicts) verdicts.innerHTML = verdictHtml();
        var json = document.getElementById('results-json');
        if (json) json.textContent = JSON.stringify(buildReport(), null, 2);
        try {
            window.__S1_RESULTS__ = buildReport();
        } catch (_) { /* ignore */ }
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function groupVerdict(group, names) {
        var subset = results.filter(function (r) { return names.indexOf(r.name) !== -1; });
        if (subset.length === 0) return 'NOT RUN';
        if (subset.some(function (r) { return r.status === 'FAIL'; })) return 'FAIL';
        if (subset.some(function (r) { return r.status === 'SKIP'; })) return 'PARTIAL';
        return 'PASS';
    }

    function verdictHtml() {
        var q = [
            ['Q1 — Service Worker + Range streaming', groupVerdict('sw', ['sw-support', 'sw-register', 'sw-controller']) + ' / ' + groupVerdict('range', ['range-0-15', 'range-100-199', 'range-open-ended', 'range-suffix', 'range-full', 'range-416', 'range-head']) + ' / ' + groupVerdict('video', ['video-metadata', 'video-seek', 'video-play'])],
            ['Q2 — SharedWorker available', groupVerdict('shared', ['shared-exists', 'shared-ping', 'shared-idb'])],
            ['Q3 — Dedicated-Worker fallback', groupVerdict('dedicated', ['dedicated-ping', 'dedicated-idb', 'dedicated-transfer'])],
            ['Q4 — Capacitor bridge survives the SW', groupVerdict('bridge', ['bridge-present', 'bridge-plugin-pre', 'bridge-plugin-post', 'bridge-asset-fetch'])],
        ];
        var html = '';
        for (var i = 0; i < q.length; i++) {
            html += '<tr><td>' + esc(q[i][0]) + '</td><td><strong>' + esc(q[i][1]) + '</strong></td></tr>';
        }
        return html;
    }

    function buildReport() {
        return {
            spike: 'hcloud-s1-android-streaming',
            swVersion: '1',
            runAt: new Date().toISOString(),
            resumedAfterReload: resumedAfterReload,
            userAgent: navigator.userAgent,
            origin: location.origin,
            href: location.href,
            secureContext: !!window.isSecureContext,
            results: results,
        };
    }

    /* ── Range parsing (page side — mirrors src/lib/rangeMath.ts shape) ── */

    function resolveRange(rangeHeader, size) {
        if (rangeHeader == null || rangeHeader === '') {
            return { status: 200, start: 0, end: size - 1, contentRange: null };
        }
        var m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
        if (!m) return { status: 416, start: 0, end: -1, contentRange: 'bytes */' + size };
        var startStr = m[1];
        var endStr = m[2];
        var start, end;
        if (startStr === '' && endStr !== '') {
            // Suffix: last N bytes.
            var n = parseInt(endStr, 10);
            if (n <= 0) return { status: 416, start: 0, end: -1, contentRange: 'bytes */' + size };
            start = Math.max(0, size - n);
            end = size - 1;
        } else if (startStr !== '' && endStr === '') {
            start = parseInt(startStr, 10);
            end = size - 1;
        } else if (startStr !== '' && endStr !== '') {
            start = parseInt(startStr, 10);
            end = parseInt(endStr, 10);
        } else {
            return { status: 416, start: 0, end: -1, contentRange: 'bytes */' + size };
        }
        if (isNaN(start) || isNaN(end) || start > end || start >= size) {
            return { status: 416, start: 0, end: -1, contentRange: 'bytes */' + size };
        }
        if (end >= size) end = size - 1;
        return { status: 206, start: start, end: end, contentRange: 'bytes ' + start + '-' + end + '/' + size };
    }

    /* Test hook: expose the two pure functions so the range parser and the
     * checksum can be verified in Node without a browser (see README §5).
     * Harmless on device; the harness never reads it back. */
    try {
        window.__S1_SPIKE_TEST__ = { resolveRange: resolveRange, fnv1a: fnv1a };
    } catch (_) { /* ignore */ }

    /* ── Page side of the SW bridge (mirrors src/lib/streamBridge.ts) ──── */

    var streamPortHandlerInstalled = false;

    function attachStreamHandler() {
        if (streamPortHandlerInstalled) return;
        if (!('serviceWorker' in navigator)) return;
        streamPortHandlerInstalled = true;
        navigator.serviceWorker.addEventListener('message', function (event) {
            var msg = event.data;
            if (!msg || msg.type !== 's1-range-request') return;
            var port = event.ports && event.ports[0];
            if (!port) {
                log('range request arrived with no MessagePort — cannot answer it');
                return;
            }
            serveRange(msg, port);
        });
        if (navigator.serviceWorker.startMessages) {
            try { navigator.serviceWorker.startMessages(); } catch (_) { /* ignore */ }
        }
        log('stream handler attached (before SW registration)');
    }

    function serveRange(msg, port) {
        if (!fixture) {
            port.postMessage({ type: 'head', status: 503, stage: 'no-fixture', error: 'fixture not loaded yet' });
            return;
        }
        var size = fixture.size;
        var resolved = resolveRange(msg.range, size);
        var headers = {
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes',
            'Content-Length': String(resolved.status === 416 ? 0 : resolved.end - resolved.start + 1),
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        };
        if (resolved.contentRange) headers['Content-Range'] = resolved.contentRange;
        port.postMessage({ type: 'head', status: resolved.status, headers: headers });
        if (resolved.status === 416) {
            port.postMessage({ type: 'end' });
            return;
        }
        // Stream in 16 KiB chunks over the port, exactly like production.
        var CHUNK = 16 * 1024;
        var pos = resolved.start;
        var aborted = false;
        port.onmessage = function (m) {
            if (m.data && m.data.type === 'cancel') aborted = true;
        };
        function pump() {
            if (aborted) {
                try { port.postMessage({ type: 'end' }); } catch (_) { /* ignore */ }
                return;
            }
            if (pos > resolved.end) {
                try { port.postMessage({ type: 'end' }); } catch (_) { /* ignore */ }
                return;
            }
            var n = Math.min(CHUNK, resolved.end - pos + 1);
            var slice = fixture.bytes.slice(pos, pos + n);
            pos += n;
            try {
                port.postMessage({ type: 'chunk', bytes: slice.buffer }, [slice.buffer]);
            } catch (err) {
                log('postMessage chunk failed: ' + err);
                return;
            }
            setTimeout(pump, 0);
        }
        pump();
    }

    /* ── Individual tests ───────────────────────────────────────────────── */

    function testEnv() {
        var ua = navigator.userAgent;
        var chrome = /Chrome\/([0-9.]+)/.exec(ua);
        var webview = /Version\/([0-9.]+)/.exec(ua);
        record('env', 'env', 'PASS',
            'UA=' + ua + ' | Chrome=' + (chrome ? chrome[1] : '?') +
            ' | secureContext=' + !!window.isSecureContext +
            ' | origin=' + location.origin +
            ' | resumedAfterReload=' + resumedAfterReload, 0);
    }

    function testBridgePre() {
        var t0 = performance.now();
        var cap = window.Capacitor;
        if (!cap) {
            record('bridge', 'bridge-present', 'FAIL', 'window.Capacitor is undefined — bridge JS was NOT injected (expected only outside the Capacitor APK, e.g. desktop browser)', performance.now() - t0);
            record('bridge', 'bridge-plugin-pre', 'SKIP', 'no bridge to call through', 0);
            return Promise.resolve(false);
        }
        var native = false;
        var platform = '?';
        try {
            native = typeof cap.isNativePlatform === 'function' ? cap.isNativePlatform() : false;
            platform = typeof cap.getPlatform === 'function' ? cap.getPlatform() : '?';
        } catch (err) {
            record('bridge', 'bridge-present', 'FAIL', 'window.Capacitor exists but isNativePlatform/getPlatform threw: ' + err, performance.now() - t0);
            return Promise.resolve(false);
        }
        record('bridge', 'bridge-present', native ? 'PASS' : 'FAIL',
            'window.Capacitor present; isNativePlatform=' + native + '; platform=' + platform, performance.now() - t0);
        if (!native) {
            record('bridge', 'bridge-plugin-pre', 'SKIP', 'not a native platform', 0);
            return Promise.resolve(false);
        }
        return withTimeout(
            Promise.resolve().then(function () {
                if (!cap.Plugins || !cap.Plugins.App || typeof cap.Plugins.App.getInfo !== 'function') {
                    throw new Error('Capacitor.Plugins.App.getInfo is not a function (plugins=' + Object.keys(cap.Plugins || {}).join(',') + ')');
                }
                return cap.Plugins.App.getInfo();
            }),
            5000, 'App.getInfo()'
        ).then(function (info) {
            record('bridge', 'bridge-plugin-pre', 'PASS',
                'App.getInfo() OK: name=' + info.name + ' id=' + info.id + ' version=' + info.version + ' build=' + info.build,
                performance.now() - t0);
            return true;
        }).catch(function (err) {
            record('bridge', 'bridge-plugin-pre', 'FAIL', 'App.getInfo() failed: ' + (err && err.message ? err.message : String(err)), performance.now() - t0);
            return false;
        });
    }

    function testBridgePost() {
        var t0 = performance.now();
        var cap = window.Capacitor;
        if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) {
            record('bridge', 'bridge-plugin-post', 'SKIP', 'no native bridge (see bridge-pre)', 0);
            record('bridge', 'bridge-asset-fetch', 'SKIP', 'no native bridge', 0);
            return Promise.resolve();
        }
        return withTimeout(
            Promise.resolve().then(function () { return cap.Plugins.App.getInfo(); }),
            5000, 'App.getInfo() post-SW'
        ).then(function (info) {
            record('bridge', 'bridge-plugin-post', 'PASS',
                'App.getInfo() STILL OK after SW controlling + streams: version=' + info.version + ' build=' + info.build,
                performance.now() - t0);
        }).catch(function (err) {
            record('bridge', 'bridge-plugin-post', 'FAIL',
                'App.getInfo() FAILED after SW active — bridge did NOT survive: ' + (err && err.message ? err.message : String(err)),
                performance.now() - t0);
        }).then(function () {
            var t1 = performance.now();
            return fetch('./fixture/test.mp4', { cache: 'no-store' })
                .then(function (res) { return res.arrayBuffer().then(function (buf) { return { res: res, buf: buf }; }); })
                .then(function (out) {
                    var ok = out.res.status === 200 && out.buf.byteLength === fixture.size;
                    record('bridge', 'bridge-asset-fetch', ok ? 'PASS' : 'FAIL',
                        'plain asset fetch while SW controls page: status=' + out.res.status + ' bytes=' + out.buf.byteLength + ' (fixture ' + fixture.size + ')',
                        performance.now() - t1);
                })
                .catch(function (err) {
                    record('bridge', 'bridge-asset-fetch', 'FAIL', 'plain asset fetch failed: ' + err, performance.now() - t1);
                });
        });
    }

    function loadFixture() {
        var t0 = performance.now();
        return fetch('./fixture/test.mp4', { cache: 'no-store' })
            .then(function (res) {
                if (!res.ok) throw new Error('fixture fetch status ' + res.status);
                return res.arrayBuffer();
            })
            .then(function (buf) {
                var bytes = new Uint8Array(buf);
                fixture = { bytes: bytes, size: bytes.length, fnv: fnv1a(bytes) };
                record('env', 'fixture', 'PASS', 'test.mp4 ' + bytes.length + ' bytes, fnv=' + hex(fixture.fnv), performance.now() - t0);
            })
            .catch(function (err) {
                record('env', 'fixture', 'FAIL', 'could not load ./fixture/test.mp4: ' + (err && err.message ? err.message : String(err)), performance.now() - t0);
                throw err;
            });
    }

    function testSwRegister() {
        var t0 = performance.now();
        if (!('serviceWorker' in navigator)) {
            record('sw', 'sw-support', 'FAIL', "'serviceWorker' not in navigator — no SW support in this WebView", 0);
            record('sw', 'sw-register', 'SKIP', 'no SW support', 0);
            record('sw', 'sw-controller', 'SKIP', 'no SW support', 0);
            return Promise.resolve(false);
        }
        record('sw', 'sw-support', 'PASS', "'serviceWorker' in navigator", 0);
        return withTimeout(
            navigator.serviceWorker.register('./spike-sw.js', { scope: './' }),
            10000, 'SW register'
        ).then(function (reg) {
            record('sw', 'sw-register', 'PASS', 'registered scope=' + reg.scope + ' script=' + (reg.active ? reg.active.scriptURL : (reg.installing ? reg.installing.scriptURL : (reg.waiting ? reg.waiting.scriptURL : '?'))), performance.now() - t0);
            return withTimeout(navigator.serviceWorker.ready, 10000, 'SW ready');
        }).then(function () {
            var c = navigator.serviceWorker.controller;
            var ours = !!c && c.scriptURL.indexOf('spike-sw.js') !== -1;
            if (ours) {
                record('sw', 'sw-controller', 'PASS', 'controller IS spike-sw.js, no reload needed: ' + c.scriptURL, performance.now() - t0);
                return true;
            }
            if (c) {
                record('sw', 'sw-controller', 'FAIL', 'controller is a DIFFERENT worker: ' + c.scriptURL, performance.now() - t0);
                return false;
            }
            // No controller yet: the SW is registered but not controlling this
            // load. Offer reload-and-resume; this is itself a finding.
            record('sw', 'sw-controller', 'FAIL', 'registered but NO controller on this load — a reload is required before streams can run (reload button below resumes the run automatically)', performance.now() - t0);
            var btn = document.getElementById('reload-btn');
            if (btn) {
                btn.style.display = 'inline-block';
                btn.onclick = function () {
                    try { sessionStorage.setItem('s1-spike-reloaded', '1'); } catch (_) { /* ignore */ }
                    location.reload();
                };
            }
            return false;
        }).catch(function (err) {
            record('sw', 'sw-register', 'FAIL', 'register/ready failed: ' + (err && err.message ? err.message : String(err)), performance.now() - t0);
            record('sw', 'sw-controller', 'SKIP', 'registration failed', 0);
            return false;
        });
    }

    function checkRange(name, rangeHeader, expectStatus, expectStart, expectEnd) {
        var t0 = performance.now();
        var headers = {};
        if (rangeHeader != null) headers.Range = rangeHeader;
        var opts = { headers: headers, cache: 'no-store' };
        if (rangeHeader == null) opts.method = 'GET';
        return fetch('./stream/test.mp4', opts)
            .then(function (res) { return res.arrayBuffer().then(function (buf) { return { res: res, buf: buf }; }); })
            .then(function (out) {
                var res = out.res;
                var got = new Uint8Array(out.buf);
                var stage = res.headers.get('x-spike-stage');
                var sw = res.headers.get('x-spike-sw');
                var contentRange = res.headers.get('content-range');
                var detail = 'status=' + res.status + ' (want ' + expectStatus + ')' +
                    ' content-range=' + (contentRange || '(none)') +
                    ' bytes=' + got.length +
                    ' stage=' + (stage || '(none)') + ' sw=' + (sw || '(none)');
                if (res.status !== expectStatus) {
                    record('range', name, 'FAIL', detail + ' — wrong status; error=' + (res.headers.get('x-spike-error') || '(none)'), performance.now() - t0);
                    return;
                }
                if (expectStatus === 416) {
                    record('range', name, 'PASS', detail, performance.now() - t0);
                    return;
                }
                var expected = fixture.bytes.slice(expectStart, expectEnd + 1);
                var match = got.length === expected.length;
                if (match) {
                    for (var i = 0; i < got.length; i++) {
                        if (got[i] !== expected[i]) { match = false; break; }
                    }
                }
                var checksumOk = fnv1a(got) === fnv1a(expected);
                record('range', name, match && checksumOk ? 'PASS' : 'FAIL',
                    detail + ' byte-exact=' + match + ' fnv=' + hex(fnv1a(got)) + ' (want ' + hex(fnv1a(expected)) + ')',
                    performance.now() - t0);
            })
            .catch(function (err) {
                record('range', name, 'FAIL', 'fetch threw (no response at all — SW not intercepting?): ' + (err && err.message ? err.message : String(err)), performance.now() - t0);
            });
    }

    function testRanges() {
        var size = fixture.size;
        return checkRange('range-0-15', 'bytes=0-15', 206, 0, 15)
            .then(function () { return checkRange('range-100-199', 'bytes=100-199', 206, 100, 199); })
            .then(function () { return checkRange('range-open-ended', 'bytes=' + (size - 100) + '-', 206, size - 100, size - 1); })
            .then(function () { return checkRange('range-suffix', 'bytes=-64', 206, size - 64, size - 1); })
            .then(function () { return checkRange('range-full', null, 200, 0, size - 1); })
            .then(function () { return checkRange('range-416', 'bytes=' + (size + 100) + '-' + (size + 200), 416, 0, -1); })
            .then(function () {
                var t0 = performance.now();
                return fetch('./stream/test.mp4', { method: 'HEAD', headers: { Range: 'bytes=0-15' }, cache: 'no-store' })
                    .then(function (res) {
                        var ok = res.status === 206 && res.headers.get('content-range') === 'bytes 0-15/' + size;
                        record('range', 'range-head', ok ? 'PASS' : 'FAIL',
                            'HEAD status=' + res.status + ' content-range=' + (res.headers.get('content-range') || '(none)') + ' content-length=' + (res.headers.get('content-length') || '(none)'),
                            performance.now() - t0);
                    })
                    .catch(function (err) {
                        record('range', 'range-head', 'FAIL', 'HEAD threw: ' + err, performance.now() - t0);
                    });
            });
    }

    function waitFor(el, event, ms, what) {
        return new Promise(function (resolve, reject) {
            var done = false;
            var timer = setTimeout(function () {
                if (!done) { done = true; reject(new Error('timed out after ' + ms + ' ms waiting for ' + what)); }
            }, ms);
            el.addEventListener(event, function onEv() {
                if (done) return;
                done = true;
                clearTimeout(timer);
                el.removeEventListener(event, onEv);
                resolve();
            });
            el.addEventListener('error', function onErr() {
                if (done) return;
                done = true;
                clearTimeout(timer);
                el.removeEventListener('error', onErr);
                var e = el.error;
                reject(new Error('media error code=' + (e ? e.code : '?') + ' message=' + (e ? e.message : '?')));
            });
        });
    }

    function testVideo() {
        var t0 = performance.now();
        var video = document.getElementById('spike-video');
        if (!video) {
            record('video', 'video-metadata', 'SKIP', 'no <video> element in page', 0);
            record('video', 'video-seek', 'SKIP', 'no <video> element', 0);
            record('video', 'video-play', 'SKIP', 'no <video> element', 0);
            return Promise.resolve();
        }
        video.src = './stream/test.mp4';
        return withTimeout(waitFor(video, 'loadedmetadata', 15000, 'loadedmetadata'), 16000, 'loadedmetadata')
            .then(function () {
                record('video', 'video-metadata', 'PASS',
                    'loadedmetadata: duration=' + video.duration + 's videoWidth=' + video.videoWidth + ' readyState=' + video.readyState,
                    performance.now() - t0);
                var target = video.duration / 2;
                video.currentTime = target;
                return withTimeout(waitFor(video, 'seeked', 15000, 'seeked'), 16000, 'seeked')
                    .then(function () {
                        var drift = Math.abs(video.currentTime - target);
                        record('video', 'video-seek', drift < 0.25 ? 'PASS' : 'FAIL',
                            'seek to ' + target.toFixed(3) + 's landed at ' + video.currentTime.toFixed(3) + 's (drift ' + drift.toFixed(3) + 's)',
                            performance.now() - t0);
                    });
            })
            .then(function () {
                var t1 = performance.now();
                video.muted = true;
                var playPromise = video.play();
                if (playPromise && typeof playPromise.catch === 'function') {
                    return playPromise.then(function () {
                        return new Promise(function (resolve) { setTimeout(resolve, 1000); });
                    }).then(function () {
                        record('video', 'video-play', video.currentTime > 0 && !video.error ? 'PASS' : 'FAIL',
                            'muted play 1s: currentTime=' + video.currentTime.toFixed(3) + 's paused=' + video.paused + ' ended=' + video.ended,
                            performance.now() - t1);
                        try { video.pause(); } catch (_) { /* ignore */ }
                    }).catch(function (err) {
                        record('video', 'video-play', 'FAIL', 'play() rejected: ' + (err && err.message ? err.message : String(err)), performance.now() - t1);
                    });
                }
                record('video', 'video-play', 'SKIP', 'play() returned no promise', 0);
            })
            .catch(function (err) {
                var stage = String(err && err.message ? err.message : err);
                if (results.filter(function (r) { return r.group === 'video'; }).length === 0) {
                    record('video', 'video-metadata', 'FAIL', 'video failed before metadata: ' + stage, performance.now() - t0);
                } else {
                    record('video', 'video-seek', 'FAIL', 'video failed: ' + stage, performance.now() - t0);
                }
                record('video', 'video-play', 'SKIP', 'earlier video step failed', 0);
            });
    }

    function testSharedWorker() {
        var t0 = performance.now();
        if (typeof SharedWorker === 'undefined') {
            record('shared', 'shared-exists', 'FAIL', 'typeof SharedWorker === "undefined" in this WebView (the expected Android result pre-148 / WebView)', 0);
            record('shared', 'shared-ping', 'SKIP', 'no SharedWorker constructor', 0);
            record('shared', 'shared-idb', 'SKIP', 'no SharedWorker constructor', 0);
            return Promise.resolve(false);
        }
        record('shared', 'shared-exists', 'PASS', 'typeof SharedWorker !== "undefined"', 0);
        var worker;
        try {
            worker = new SharedWorker('./spike-shared-worker.js', { type: 'classic', name: 's1-spike' });
        } catch (err) {
            record('shared', 'shared-ping', 'FAIL', 'constructor threw: ' + (err && err.message ? err.message : String(err)), performance.now() - t0);
            record('shared', 'shared-idb', 'SKIP', 'constructor threw', 0);
            return Promise.resolve(false);
        }
        var port = worker.port;
        var pingDone = new Promise(function (resolve, reject) {
            var timer = setTimeout(function () { reject(new Error('no pong in 3000 ms')); }, 3000);
            port.onmessage = function (ev) {
                var msg = ev.data || {};
                if (msg.type === 'pong') {
                    clearTimeout(timer);
                    resolve(msg);
                } else if (msg.type === 'idb-result') {
                    record('shared', 'shared-idb', msg.ok ? 'PASS' : 'FAIL', 'IndexedDB inside SharedWorker: ' + msg.detail, performance.now() - t0);
                }
            };
            port.onmessageerror = function () {
                clearTimeout(timer);
                reject(new Error('port messageerror'));
            };
            try { port.start(); } catch (_) { /* ignore */ }
            port.postMessage({ type: 'ping', echo: 's1' });
        });
        return pingDone.then(function () {
            record('shared', 'shared-ping', 'PASS', 'pong received from SharedWorker', performance.now() - t0);
            port.postMessage({ type: 'idb-test' });
            return new Promise(function (resolve) { setTimeout(resolve, 3000); });
        }).then(function () {
            if (!results.some(function (r) { return r.name === 'shared-idb'; })) {
                record('shared', 'shared-idb', 'FAIL', 'no idb-result arrived within 3 s', performance.now() - t0);
            }
            return true;
        }).catch(function (err) {
            record('shared', 'shared-ping', 'FAIL', 'ping/pong failed: ' + (err && err.message ? err.message : String(err)), performance.now() - t0);
            record('shared', 'shared-idb', 'SKIP', 'ping failed', 0);
            return false;
        });
    }

    function testDedicatedWorker() {
        var t0 = performance.now();
        if (typeof Worker === 'undefined') {
            record('dedicated', 'dedicated-ping', 'FAIL', 'typeof Worker === "undefined"', 0);
            record('dedicated', 'dedicated-idb', 'SKIP', 'no Worker', 0);
            record('dedicated', 'dedicated-transfer', 'SKIP', 'no Worker', 0);
            return Promise.resolve(false);
        }
        var worker;
        try {
            worker = new Worker('./spike-worker.js', { type: 'classic' });
        } catch (err) {
            record('dedicated', 'dedicated-ping', 'FAIL', 'constructor threw: ' + (err && err.message ? err.message : String(err)), performance.now() - t0);
            return Promise.resolve(false);
        }
        var state = { chunks: [], idbDone: false, transferDone: false, done: null };
        function maybeDone() {
            if (state.idbDone && state.transferDone && state.done) state.done();
        }
        var pingPromise = new Promise(function (resolve, reject) {
            var timer = setTimeout(function () { reject(new Error('no pong in 3000 ms')); }, 3000);
            worker.onmessage = function (ev) {
                var msg = ev.data || {};
                if (msg.type === 'pong') {
                    clearTimeout(timer);
                    resolve(msg);
                } else if (msg.type === 'idb-result') {
                    record('dedicated', 'dedicated-idb', msg.ok ? 'PASS' : 'FAIL', 'IndexedDB inside dedicated Worker: ' + msg.detail, performance.now() - t0);
                    state.idbDone = true;
                    maybeDone();
                } else if (msg.type === 'transfer-chunk') {
                    state.chunks[msg.index] = new Uint8Array(msg.bytes);
                } else if (msg.type === 'transfer-done') {
                    var total = 0;
                    for (var i = 0; i < state.chunks.length; i++) total += state.chunks[i] ? state.chunks[i].length : 0;
                    var all = new Uint8Array(total);
                    var pos = 0;
                    for (var j = 0; j < state.chunks.length; j++) {
                        all.set(state.chunks[j], pos);
                        pos += state.chunks[j].length;
                    }
                    var gotChecksum = fnv1a(all);
                    var ok = total === msg.bytes && state.chunks.length === msg.chunks && gotChecksum === msg.checksum;
                    record('dedicated', 'dedicated-transfer', ok ? 'PASS' : 'FAIL',
                        'worker -> page: ' + state.chunks.length + ' chunks, ' + total + ' bytes (want ' + msg.bytes + '), fnv=' + hex(gotChecksum) + ' (want ' + hex(msg.checksum) + ')',
                        performance.now() - t0);
                    state.transferDone = true;
                    maybeDone();
                }
            };
            worker.onerror = function (ev) {
                clearTimeout(timer);
                reject(new Error('worker error: ' + (ev && ev.message ? ev.message : 'unknown')));
            };
            worker.postMessage({ type: 'ping', echo: 's1' });
        });
        return pingPromise.then(function () {
            record('dedicated', 'dedicated-ping', 'PASS', 'pong received from dedicated Worker', performance.now() - t0);
            worker.postMessage({ type: 'idb-test' });
            worker.postMessage({ type: 'chunked-transfer', totalBytes: 1024 * 1024, chunkBytes: 16 * 1024 });
            return new Promise(function (resolve) {
                state.done = resolve;
                setTimeout(resolve, 8000); // both async probes report, or time out
            });
        }).catch(function (err) {
            record('dedicated', 'dedicated-ping', 'FAIL', 'ping/pong failed: ' + (err && err.message ? err.message : String(err)), performance.now() - t0);
            record('dedicated', 'dedicated-idb', 'SKIP', 'ping failed', 0);
            record('dedicated', 'dedicated-transfer', 'SKIP', 'ping failed', 0);
            return false;
        }).then(function () {
            // Fill any probe that never reported, so the table is explicit.
            if (!results.some(function (r) { return r.name === 'dedicated-idb'; })) {
                record('dedicated', 'dedicated-idb', 'FAIL', 'no idb-result arrived within 8 s', performance.now() - t0);
            }
            if (!results.some(function (r) { return r.name === 'dedicated-transfer'; })) {
                record('dedicated', 'dedicated-transfer', 'FAIL', 'no transfer-done arrived within 8 s', performance.now() - t0);
            }
            try { worker.terminate(); } catch (_) { /* ignore */ }
            return true;
        });
    }

    function testWorkerMode(sharedOk) {
        // Inline copy of the decision in packages/core/src/workerSupport.ts —
        // the spike is standalone, so it cannot import it. Kept verbatim:
        // shared when available; dedicated only in a single-window shell.
        var cap = window.Capacitor;
        var singleWindow = false;
        try {
            singleWindow = !!cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform();
        } catch (_) { singleWindow = false; }
        var hasShared = !!sharedOk;
        var hasWorker = typeof Worker !== 'undefined';
        var mode = hasShared ? 'shared' : (hasWorker && singleWindow ? 'dedicated' : 'unsupported');
        record('mode', 'worker-mode', mode === 'unsupported' ? 'FAIL' : 'PASS',
            'pickWorkerMode({hasSharedWorker=' + hasShared + ', hasWorker=' + hasWorker + ', singleWindow=' + singleWindow + '}) = "' + mode + '"' +
            (mode === 'dedicated' ? ' — the real app would run mtcute in a dedicated Worker here' :
             mode === 'shared' ? ' — the real app would run mtcute in a SharedWorker here' :
             ' — the real app would REFUSE account mode here'),
            0);
        return mode;
    }

    /* ── Main run ───────────────────────────────────────────────────────── */

    function run() {
        attachStreamHandler();
        testEnv();
        var sharedOk = false;
        loadFixture()
            .then(function () { return testBridgePre(); })
            .then(function () { return testSwRegister(); })
            .then(function (swOk) {
                if (!swOk || !fixture) {
                    ['range-0-15', 'range-100-199', 'range-open-ended', 'range-suffix', 'range-full', 'range-416', 'range-head'].forEach(function (n) {
                        record('range', n, 'SKIP', 'SW not controlling the page — range tests cannot run', 0);
                    });
                    record('video', 'video-metadata', 'SKIP', 'SW not controlling the page', 0);
                    record('video', 'video-seek', 'SKIP', 'SW not controlling the page', 0);
                    record('video', 'video-play', 'SKIP', 'SW not controlling the page', 0);
                    return;
                }
                return testRanges().then(function () { return testVideo(); });
            })
            .then(function () { return testSharedWorker().then(function (ok) { sharedOk = ok; }); })
            .then(function () { return testDedicatedWorker(); })
            .then(function () { testWorkerMode(sharedOk); })
            .then(function () { return testBridgePost(); })
            .then(function () {
                render();
                log('RUN COMPLETE — ' + results.filter(function (r) { return r.status === 'PASS'; }).length + ' PASS, ' +
                    results.filter(function (r) { return r.status === 'FAIL'; }).length + ' FAIL, ' +
                    results.filter(function (r) { return r.status === 'SKIP'; }).length + ' SKIP');
                var done = document.getElementById('run-state');
                if (done) done.textContent = 'Run complete.';
            })
            .catch(function (err) {
                log('RUN ABORTED: ' + (err && err.message ? err.message : String(err)));
                var done = document.getElementById('run-state');
                if (done) done.textContent = 'Run aborted: ' + err;
                render();
            });
    }

    document.addEventListener('DOMContentLoaded', function () {
        var copyBtn = document.getElementById('copy-btn');
        if (copyBtn) {
            copyBtn.onclick = function () {
                var text = JSON.stringify(buildReport(), null, 2);
                function done(ok) { copyBtn.textContent = ok ? 'Copied.' : 'Copy failed — select the JSON below.'; }
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
                } else {
                    var ta = document.createElement('textarea');
                    ta.value = text;
                    document.body.appendChild(ta);
                    ta.select();
                    try { done(document.execCommand('copy')); } catch (_) { done(false); }
                    document.body.removeChild(ta);
                }
            };
        }
        var dlBtn = document.getElementById('download-btn');
        if (dlBtn) {
            dlBtn.onclick = function () {
                var blob = new Blob([JSON.stringify(buildReport(), null, 2)], { type: 'application/json' });
                var a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 's1-spike-results.json';
                a.click();
                setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
            };
        }
        var rerunBtn = document.getElementById('rerun-btn');
        if (rerunBtn) {
            rerunBtn.onclick = function () {
                results.length = 0;
                testEnv();
                testBridgePost();
            };
        }
        run();
    });
})();
