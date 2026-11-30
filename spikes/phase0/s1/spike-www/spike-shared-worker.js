/*
 * S1 spike — SharedWorker probe.
 *
 * Classic script. One shared worker, keyed on (script URL, name 's1-spike').
 * Each connecting page gets a port; the worker answers ping/pong and runs
 * the same IndexedDB round-trip as the dedicated worker, so a PASS here
 * means "SharedWorker exists AND is usable for mtcute-style work", not
 * merely "typeof SharedWorker !== 'undefined'".
 *
 * Expected outcome on most Android WebViews in Nov 2026: this file never
 * runs, because the constructor throws / typeof is 'undefined'. That is a
 * result, not a failure of the spike — it is what sends the app down the
 * dedicated-Worker path. Chrome 148 (May 2026) re-enabled SharedWorker on
 * Chrome for Android; whether the *WebView* got it is exactly what this
 * probe settles on the real device (MDN still lists WebView Android: No).
 */

self.onconnect = (event) => {
    const port = event.ports[0];
    port.onmessage = async (ev) => {
        const msg = ev.data || {};
        if (msg.type === 'ping') {
            port.postMessage({ type: 'pong', echo: msg.echo ?? null, at: Date.now() });
            return;
        }
        if (msg.type === 'idb-test') {
            try {
                const result = await idbRoundTrip();
                port.postMessage({ type: 'idb-result', ok: result.ok, detail: result.detail });
            } catch (err) {
                port.postMessage({ type: 'idb-result', ok: false, detail: String(err && err.message ? err.message : err) });
            }
            return;
        }
    };
    port.start();
};

function idbRoundTrip() {
    return new Promise((resolve) => {
        let db;
        let settled = false;
        const done = (ok, detail) => {
            if (settled) return;
            settled = true;
            try {
                if (db) db.close();
            } catch (_) { /* ignore */ }
            resolve({ ok, detail });
        };
        let req;
        try {
            req = indexedDB.open('s1-spike-shared', 1);
        } catch (err) {
            done(false, 'open threw: ' + String(err && err.message ? err.message : err));
            return;
        }
        req.onupgradeneeded = () => {
            try {
                req.result.createObjectStore('kv');
            } catch (err) {
                done(false, 'createObjectStore threw: ' + String(err && err.message ? err.message : err));
            }
        };
        req.onerror = () => done(false, 'open error: ' + String(req.error && req.error.message ? req.error.message : req.error));
        req.onsuccess = () => {
            db = req.result;
            let tx;
            try {
                tx = db.transaction('kv', 'readwrite');
            } catch (err) {
                done(false, 'transaction threw: ' + String(err && err.message ? err.message : err));
                return;
            }
            tx.oncomplete = () => {
                let tx2;
                try {
                    tx2 = db.transaction('kv', 'readonly');
                } catch (err) {
                    done(false, 'read transaction threw: ' + String(err && err.message ? err.message : err));
                    return;
                }
                let getReq;
                try {
                    getReq = tx2.objectStore('kv').get('probe');
                } catch (err) {
                    done(false, 'get threw: ' + String(err && err.message ? err.message : err));
                    return;
                }
                getReq.onsuccess = () => {
                    done(getReq.result === 's1-ok', 'read back: ' + JSON.stringify(getReq.result));
                };
                getReq.onerror = () => done(false, 'get error');
            };
            tx.onerror = () => done(false, 'write transaction error');
            try {
                tx.objectStore('kv').put('s1-ok', 'probe');
            } catch (err) {
                done(false, 'put threw: ' + String(err && err.message ? err.message : err));
            }
        };
    });
}
