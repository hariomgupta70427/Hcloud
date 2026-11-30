/*
 * S1 spike — dedicated-Worker probe.
 *
 * Classic script (no imports, no modules): the question is whether a plain
 * dedicated Worker runs in the Android WebView and can do the three things
 * mtcute's worker needs of it — receive/respond over MessagePort, use
 * IndexedDB (IdbStorage lives here in production), and move chunked bytes
 * back to the page. No Telegram credentials, no mtcute import: this proves
 * the plumbing the dedicated-Worker fallback stands on. The real mtcute
 * client in a dedicated Worker is proven separately by the full app on the
 * same device (mtprotoPort.ts picks 'dedicated' when window.Capacitor is
 * present and SharedWorker is absent).
 */

let idbOk = false;

self.onmessage = async (event) => {
    const msg = event.data || {};
    if (msg.type === 'ping') {
        self.postMessage({ type: 'pong', echo: msg.echo ?? null, at: Date.now() });
        return;
    }
    if (msg.type === 'idb-test') {
        try {
            const result = await idbRoundTrip();
            idbOk = result.ok;
            self.postMessage({ type: 'idb-result', ok: result.ok, detail: result.detail });
        } catch (err) {
            self.postMessage({ type: 'idb-result', ok: false, detail: String(err && err.message ? err.message : err) });
        }
        return;
    }
    if (msg.type === 'chunked-transfer') {
        // Generate 1 MiB of deterministic bytes in 64 x 16 KiB chunks and
        // post them back, transferables where possible — the same shape as
        // the page -> Service Worker hop in the streaming bridge, minus the
        // Service Worker in the middle.
        const total = msg.totalBytes || 1024 * 1024;
        const chunkSize = msg.chunkBytes || 16 * 1024;
        let sent = 0;
        let checksum = 0x811c9dc5; // FNV-1a 32-bit, same as the page harness
        const chunks = Math.ceil(total / chunkSize);
        for (let i = 0; i < chunks; i++) {
            const n = Math.min(chunkSize, total - sent);
            const buf = new Uint8Array(n);
            for (let j = 0; j < n; j++) {
                const b = (sent + j) % 251;
                buf[j] = b;
                checksum ^= b;
                checksum = Math.imul(checksum, 0x01000193) >>> 0;
            }
            sent += n;
            self.postMessage({ type: 'transfer-chunk', index: i, bytes: buf.buffer }, [buf.buffer]);
        }
        self.postMessage({ type: 'transfer-done', chunks, bytes: sent, checksum: checksum >>> 0 });
        return;
    }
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
            req = indexedDB.open('s1-spike-dedicated', 1);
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
