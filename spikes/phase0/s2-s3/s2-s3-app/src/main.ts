/**
 * S2 + S3 spike runner (runs in the Tauri WebView).
 *
 * S2: register a Service Worker and check (a) registration succeeds,
 *     (b) its fetch handler fires for a same-origin Range request,
 *     (c) the response is a real 206 with the exact bytes.
 * S3: prove the real mtcute client runs in the WebView — direct client +
 *     IndexedDB storage round-trip, the dedicated-Worker variant mirroring
 *     src/workers/mtprotoWorker.ts, and a Rust -> JS -> Rust round-trip
 *     over Tauri IPC/events.
 *
 * HARD RULES for this file: no sign-in, no real credentials (placeholder
 * apiId/apiHash only), no client.connect(), no tg.call(), no getMe().
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

// mtcute is imported dynamically inside runS3() so that a module-load
// failure becomes a recorded FAIL instead of killing the whole suite
// silently before the first report reaches Rust.
type MtcuteWeb = typeof import('@mtcute/web');

type Verdict = 'PASS' | 'FAIL' | 'UNPROVEN';

interface Check {
  id: string;
  verdict: Verdict;
  detail: string;
}

const checks: Check[] = [];
const logEl = document.getElementById('log')!;
const statusEl = document.getElementById('status')!;

function log(line: string) {
  logEl.textContent += line + '\n';
}

function record(id: string, verdict: Verdict, detail: string) {
  checks.push({ id, verdict, detail });
  const tag = verdict === 'PASS' ? 'PASS' : verdict === 'FAIL' ? 'FAIL' : 'UNPROVEN';
  log(`[${tag}] ${id}: ${detail}`);
  // Best-effort: also hand the result to the Rust side (writes JSONL + stdout).
  invoke('report_js_result', { id, verdict, detail }).catch(() => undefined);
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_res, rej) => setTimeout(() => rej(new Error(`timeout after ${ms}ms: ${what}`)), ms)),
  ]);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function expectedByte(i: number) {
  return i % 256;
}

async function runS2(swMessages: Array<Record<string, unknown>>) {
  log('--- S2: Service Worker in the Tauri WebView ---');
  log(`origin=${location.origin} href=${location.href} isSecureContext=${window.isSecureContext}`);
  log(`userAgent=${navigator.userAgent}`);

  if (!('serviceWorker' in navigator)) {
    record('s2.register', 'FAIL', 'navigator.serviceWorker is undefined in this WebView');
    return;
  }

  // S2.1 — registration
  let registration: ServiceWorkerRegistration | null = null;
  try {
    registration = await withTimeout(
      navigator.serviceWorker.register('/sw.js', { scope: '/' }),
      15000,
      'serviceWorker.register',
    );
    record(
      's2.register',
      'PASS',
      `register() resolved; scope=${registration.scope}; ` +
        `installing=${Boolean(registration.installing)} waiting=${Boolean(registration.waiting)} ` +
        `active=${Boolean(registration.active)}`,
    );
  } catch (err) {
    record('s2.register', 'FAIL', `register() rejected: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  // S2.2 — become controlled
  try {
    await withTimeout(navigator.serviceWorker.ready, 15000, 'serviceWorker.ready');
    const controller = navigator.serviceWorker.controller;
    if (controller) {
      record('s2.controlled', 'PASS', `page is controlled by a service worker (scriptURL=${controller.scriptURL})`);
    } else {
      record(
        's2.controlled',
        'FAIL',
        'serviceWorker.ready resolved but navigator.serviceWorker.controller is null — ' +
          'the worker is active but not controlling this page (fetch interception will not apply to it)',
      );
    }
  } catch (err) {
    record('s2.controlled', 'FAIL', `serviceWorker.ready failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // S2.3 — same-origin Range request through the worker
  swMessages.length = 0;
  try {
    const res = await withTimeout(
      fetch('/range-test.bin', { headers: { Range: 'bytes=100-199' } }),
      15000,
      'Range fetch /range-test.bin',
    );
    const buf = new Uint8Array(await res.arrayBuffer());
    const contentRange = res.headers.get('Content-Range');
    const swHandled = res.headers.get('X-SW-Handled');
    const bytesOk = buf.length === 100 && buf.every((b, i) => b === expectedByte(100 + i));
    // Give the worker's postMessage a moment to arrive.
    await sleep(1000);
    const sawFetchEvent = swMessages.some(
      (m) => m.url === `${location.origin}/range-test.bin` && m.range === 'bytes=100-199',
    );
    if (res.status === 206 && contentRange === 'bytes 100-199/1024' && bytesOk && sawFetchEvent) {
      record(
        's2.range-fetch',
        'PASS',
        `status=206 Content-Range=${contentRange} X-SW-Handled=${swHandled} ` +
          `100 bytes exact; worker postMessage confirmed the fetch event fired`,
      );
    } else {
      record(
        's2.range-fetch',
        'FAIL',
        `status=${res.status} Content-Range=${contentRange} X-SW-Handled=${swHandled} ` +
          `bytes=${buf.length} bytesOk=${bytesOk} swFetchEventSeen=${sawFetchEvent} ` +
          `(206 + exact bytes + fetch event required)`,
      );
    }
  } catch (err) {
    record('s2.range-fetch', 'FAIL', `Range fetch threw: ${err instanceof Error ? err.message : String(err)}`);
  }

  // S2.4 — control: same file WITHOUT Range (worker should still answer, 200 + X-SW-Handled)
  try {
    const res = await withTimeout(fetch('/range-test.bin'), 15000, 'plain fetch /range-test.bin');
    const buf = new Uint8Array(await res.arrayBuffer());
    const bytesOk = buf.length === 1024 && buf.every((b, i) => b === expectedByte(i));
    record(
      's2.plain-fetch',
      res.status === 200 && bytesOk ? 'PASS' : 'FAIL',
      `status=${res.status} X-SW-Handled=${res.headers.get('X-SW-Handled')} bytes=${buf.length} bytesOk=${bytesOk}`,
    );
  } catch (err) {
    record('s2.plain-fetch', 'FAIL', `plain fetch threw: ${err instanceof Error ? err.message : String(err)}`);
  }
  void registration;
}

async function runS3() {
  log('--- S3: mtcute inside the Tauri WebView ---');
  let mtcute: MtcuteWeb;
  try {
    mtcute = await import('@mtcute/web');
    record('s3.import', 'PASS', '@mtcute/web module imported in the WebView (incl. wasm crypto assets)');
  } catch (err) {
    record('s3.import', 'FAIL', `@mtcute/web import threw: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  const { BaseTelegramClient, IdbStorage, TelegramClient, TelegramWorkerPort } = mtcute;
  const inTauri = (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== undefined;
  record('s3.tauri-internals', inTauri ? 'PASS' : 'FAIL', `window.__TAURI_INTERNALS__ ${inTauri ? 'present' : 'absent'}`);

  // S3.0 — raw IndexedDB probe: isolates "IndexedDB works in this WebView"
  // from "mtcute's driver works". A failure here is a WebView finding.
  // (Every path settles the promise: an unsettled probe hung run 2.)
  try {
    const rawOk = await withTimeout(
      new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (v: boolean) => {
          if (!settled) {
            settled = true;
            resolve(v);
          }
        };
        try {
          const req = indexedDB.open('hcloud-spike-raw-probe', 1);
          req.onupgradeneeded = () => {
            req.result.createObjectStore('s', { keyPath: 'k' });
          };
          req.onerror = () => done(false);
          req.onblocked = () => done(false);
          req.onsuccess = () => {
            const db = req.result;
            const close = () => {
              try {
                db.close();
              } catch {
                /* already closed */
              }
            };
            try {
              const tx = db.transaction('s', 'readwrite');
              tx.objectStore('s').put({ k: 'p', v: 'ong' });
              tx.oncomplete = () => {
                try {
                  const tx2 = db.transaction('s', 'readonly');
                  const getReq = tx2.objectStore('s').get('p');
                  getReq.onsuccess = () => {
                    const ok = (getReq.result as { v?: string } | undefined)?.v === 'ong';
                    close();
                    done(ok);
                  };
                  getReq.onerror = () => {
                    close();
                    done(false);
                  };
                } catch {
                  close();
                  done(false);
                }
              };
              tx.onerror = () => {
                close();
                done(false);
              };
            } catch {
              close();
              done(false);
            }
          };
        } catch {
          done(false);
        }
      }),
      10000,
      'raw IndexedDB probe',
    );
    record('s3.indexeddb-raw', rawOk ? 'PASS' : 'FAIL', `raw indexedDB.open + put + get round-trip ${rawOk ? 'OK' : 'FAILED'}`);
  } catch (err) {
    record('s3.indexeddb-raw', 'FAIL', `raw IndexedDB probe threw: ${err instanceof Error ? err.message : String(err)}`);
  }

  // S3.1 — direct client + IdbStorage round-trip on the page.
  try {
    const storage = new IdbStorage('hcloud-spike-s2s3-page');
    // PLACEHOLDER — not real Telegram credentials; client is never connected.
    const client = new BaseTelegramClient({
      apiId: 123456,
      apiHash: 'spike-placeholder-not-a-real-hash',
      storage,
    });
    // REQUIRED by mtcute's storage lifecycle: the low-level driver opens
    // IndexedDB only on client.mt.storage.load(); kv.set is a deferred
    // write flushed by client.mt.storage.save(). (client.storage is the
    // high-level TelegramStorageManager — no load()/save() on it.)
    // Using the repos before load() throws (db undefined) and skipping
    // save() loses the write.
    await client.mt.storage.load();
    const probe = new Uint8Array([104, 99, 108, 111, 117, 100, 45, 115, 112, 105, 107, 101]);
    storage.kv.set('spike-key', probe);
    await client.mt.storage.save();
    const back = await storage.kv.get('spike-key');
    const kvOk = Boolean(back) && back.length === probe.length && back.every((b, i) => b === probe[i]);
    let selfCached: unknown = 'unread';
    try {
      selfCached = client.storage.self.getCached(true);
    } catch (err) {
      selfCached = `error: ${err instanceof Error ? err.message : String(err)}`;
    }
    record(
      's3.page-client',
      kvOk && client instanceof BaseTelegramClient ? 'PASS' : 'FAIL',
      `BaseTelegramClient constructed (storage db=${storage.dbName}); ` +
        `kv round-trip ${kvOk ? 'OK (12 bytes identical)' : `FAILED (read back: ${back ? `${back.length} bytes` : 'null'})`}; ` +
        `self.getCached(true)=${JSON.stringify(selfCached)} (null = no signed-in user, as expected); ` +
        `no connect()/call()/getMe() was invoked`,
    );
  } catch (err) {
    record('s3.page-client', 'FAIL', `page client failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // S3.2 — dedicated-Worker variant, mirroring src/workers/mtprotoWorker.ts.
  try {
    const worker = new Worker(new URL('./mtcute-worker.ts', import.meta.url), { type: 'module' });
    const port = new TelegramWorkerPort<{ spikeStatus: () => Promise<Record<string, unknown>> }>({ worker });
    const tg = new TelegramClient({ client: port });
    await withTimeout(port.connect(), 15000, 'TelegramWorkerPort.connect()');
    const status = await withTimeout(
      port.invokeCustom('spikeStatus'),
      15000,
      'invokeCustom(spikeStatus)',
    );
    const self = await port.storage.self.fetch();
    record(
      's3.worker-client',
      status.kvRoundTripOk === true ? 'PASS' : 'FAIL',
      `TelegramWorkerPort.connect() resolved; TelegramClient layered on the port; ` +
        `worker spikeStatus: clientConstructed=${String(status.clientConstructed)} ` +
        `dbName=${String(status.dbName)} kvRoundTripOk=${String(status.kvRoundTripOk)} ` +
        `(${String(status.kvRoundTripDetail)}); storage.self.fetch()=${JSON.stringify(self)} ` +
        `(null = no signed-in user, as expected); no Telegram network call was made`,
    );
    void tg;
    worker.terminate();
  } catch (err) {
    record('s3.worker-client', 'FAIL', `worker client failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // S3.3 — Rust -> JS -> Rust round-trip over Tauri IPC/events.
  try {
    const nonce = `pong-${Date.now()}`;
    const t0 = performance.now();
    let resolveEvent: (note: string) => void = () => undefined;
    const eventArrived = new Promise<string>((resolve) => {
      resolveEvent = resolve;
    });
    // The listener MUST be registered (awaited) before the emit, or the
    // event is lost: Tauri events are not queued for future listeners.
    const unlisten = await listen<{ nonce: string; sentAt: number }>('s2s3-rust-ping', (event) => {
      if (event.payload.nonce !== nonce) return;
      resolveEvent(`event received (sentAt=${(event.payload as { sent_at?: number }).sent_at})`);
      invoke('js_pong', {
        nonce,
        status: `js-alive; mtcute checks done=${checks.length}`,
      }).catch(() => undefined);
    });
    await invoke('rust_ping', { nonce });
    const eventNote = await withTimeout(eventArrived, 10000, 'rust-ping event');
    unlisten();
    let pong: { nonce: string; status: string; atMs: number } | null = null;
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      pong = await invoke<{ nonce: string; status: string; atMs: number } | null>('pong_status', { nonce });
      if (pong) break;
    }
    const ms = Math.round(performance.now() - t0);
    if (pong && pong.nonce === nonce) {
      record(
        's3.rust-js-rust',
        'PASS',
        `Rust emitted s2s3-rust-ping (${eventNote}); JS handler invoked js_pong; ` +
          `Rust recorded the pong with the exact nonce in ~${ms}ms; status echoed: "${pong.status}"`,
      );
    } else {
      record(
        's3.rust-js-rust',
        'FAIL',
        `eventNote=${eventNote}; pong_status after ~${ms}ms: ${pong ? JSON.stringify(pong) : 'null (no pong recorded by Rust)'}`,
      );
    }
  } catch (err) {
    record('s3.rust-js-rust', 'FAIL', `round-trip failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function runNativeSeam() {
  log('--- Native Range seam (design default, RESEARCH §2.2) ---');
  // (a) WebView fetch against the Rust custom scheme.
  try {
    const res = await withTimeout(
      fetch('hcloud-range://localhost/test.bin', { headers: { Range: 'bytes=100-199' } }),
      15000,
      'fetch hcloud-range://localhost/test.bin',
    );
    const buf = new Uint8Array(await res.arrayBuffer());
    const bytesOk = buf.length === 100 && buf.every((b, i) => b === expectedByte(100 + i));
    record(
      'seam.fetch',
      res.status === 206 && bytesOk ? 'PASS' : 'FAIL',
      `status=${res.status} Content-Range=${res.headers.get('Content-Range')} ` +
        `bytes=${buf.length} bytesOk=${bytesOk}`,
    );
  } catch (err) {
    record(
      'seam.fetch',
      'FAIL',
      `fetch to hcloud-range:// threw: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)} ` +
        `(WebView fetch of a custom scheme may be blocked; see seam.invoke for the Rust-side ground truth)`,
    );
  }

  // (a2) Same request via XMLHttpRequest — a different WebKit code path;
  // distinguishes "fetch API refuses custom schemes" from "scheme unreachable".
  try {
    const xhrResult = await new Promise<{ status: number; bytesOk: boolean; len: number }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', 'hcloud-range://localhost/test.bin');
      xhr.setRequestHeader('Range', 'bytes=100-199');
      xhr.responseType = 'arraybuffer';
      xhr.timeout = 15000;
      xhr.onload = () => {
        const buf = new Uint8Array(xhr.response as ArrayBuffer);
        resolve({
          status: xhr.status,
          len: buf.length,
          bytesOk: buf.length === 100 && buf.every((b, i) => b === expectedByte(100 + i)),
        });
      };
      xhr.onerror = () => reject(new Error('xhr error event'));
      xhr.ontimeout = () => reject(new Error('xhr timeout'));
      xhr.send();
    });
    record(
      'seam.xhr',
      xhrResult.status === 206 && xhrResult.bytesOk ? 'PASS' : 'FAIL',
      `status=${xhrResult.status} bytes=${xhrResult.len} bytesOk=${xhrResult.bytesOk}`,
    );
  } catch (err) {
    record('seam.xhr', 'FAIL', `XHR to hcloud-range:// threw: ${err instanceof Error ? err.message : String(err)}`);
  }

  // (b) Ground truth: the same range logic over a plain Tauri command.
  try {
    const bytes = await withTimeout(
      invoke<number[]>('native_range', { start: 100, end: 199 }),
      15000,
      'invoke native_range',
    );
    const bytesOk = bytes.length === 100 && bytes.every((b, i) => b === expectedByte(100 + i));
    const full = await invoke<number[]>('native_range', { start: 0, end: 1023 });
    const fullOk = full.length === 1024 && full.every((b, i) => b === expectedByte(i));
    record(
      'seam.invoke',
      bytesOk && fullOk ? 'PASS' : 'FAIL',
      `native_range(100,199)=${bytes.length} bytes bytesOk=${bytesOk}; ` +
        `native_range(0,1023)=${full.length} bytes fullOk=${fullOk}`,
    );
  } catch (err) {
    record('seam.invoke', 'FAIL', `invoke native_range threw: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function main() {
  // Any uncaught error (including a module-load failure) is reported to
  // Rust so a headless run never dies silently with zero results.
  window.addEventListener('error', (event) => {
    invoke('report_js_result', {
      id: 'js.onerror',
      verdict: 'FAIL',
      detail: `${event.message} @ ${event.filename}:${event.lineno}`,
    }).catch(() => undefined);
  });
  window.addEventListener('unhandledrejection', (event) => {
    invoke('report_js_result', {
      id: 'js.unhandledrejection',
      verdict: 'FAIL',
      detail: String((event as PromiseRejectionEvent).reason),
    }).catch(() => undefined);
  });
  record('boot', 'PASS', `suite started; origin=${location.origin} href=${location.href}`);

  const swMessages: Array<Record<string, unknown>> = [];
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      swMessages.push(event.data as Record<string, unknown>);
      log(`[sw-msg] ${JSON.stringify(event.data)}`);
    });
  }

  let autoquit = false;
  try {
    const cfg = await invoke<{ autoquit: boolean; resultsFile: string }>('spike_config');
    autoquit = cfg.autoquit;
    log(`spike_config: autoquit=${cfg.autoquit} resultsFile=${cfg.resultsFile}`);
  } catch (err) {
    log(`spike_config unavailable (not running under Tauri?): ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    await runS2(swMessages);
  } catch (err) {
    record('s2.uncaught', 'FAIL', `S2 runner threw: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    await runS3();
  } catch (err) {
    record('s3.uncaught', 'FAIL', `S3 runner threw: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    await runNativeSeam();
  } catch (err) {
    record('seam.uncaught', 'FAIL', `seam runner threw: ${err instanceof Error ? err.message : String(err)}`);
  }

  const fails = checks.filter((c) => c.verdict === 'FAIL').length;
  const passes = checks.filter((c) => c.verdict === 'PASS').length;
  const summary = `DONE: ${passes} PASS, ${fails} FAIL, ${checks.length - passes - fails} UNPROVEN (of ${checks.length})`;
  log(`--- ${summary} ---`);
  statusEl.textContent = summary;
  statusEl.className = fails === 0 ? 'pass' : 'fail';
  (window as unknown as { __S2S3__?: unknown }).__S2S3__ = { checks, summary };

  if (autoquit) {
    await sleep(500);
    invoke('tests_done').catch(() => undefined);
  }
}

main().catch((err) => {
  log(`FATAL: ${err instanceof Error ? err.message : String(err)}`);
  statusEl.textContent = 'FATAL — see log';
  statusEl.className = 'fail';
});
