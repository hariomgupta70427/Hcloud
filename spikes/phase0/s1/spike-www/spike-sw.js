/*
 * S1 spike Service Worker — a minimal, faithful clone of HCloud's real
 * streaming bridge (public/hcloud-sw.js, SW_VERSION 5), cut down to the
 * mechanism under test and nothing else.
 *
 * Same architecture as production, on purpose:
 *   - intercepts GET/HEAD under ./stream/ only, same-origin only;
 *   - forwards the request (URL + Range header) to the page over a
 *     MessageChannel; the PAGE decides status/headers and streams the body
 *     back over the port (chunk / end / error messages);
 *   - the worker never fetches from the network for a stream URL and never
 *     touches the MTProto client (it cannot: a Service Worker cannot
 *     construct or connect to a SharedWorker — the page holds the only port).
 *   - every failure is a Response with X-Spike-Stage / X-Spike-Error, never
 *     a rejected respondWith (production learned that lesson the hard way).
 *
 * Differences from production (deliberate, all documented):
 *   - scope is './' (relative) so the spike runs both at the root of a
 *     scratch Capacitor app AND under /s1-spike/ inside the real shell;
 *   - stream prefix is 'stream/' relative to the SW scope, not
 *     '/hcloud-stream/';
 *   - no stream-token auth (the spike serves a public test fixture);
 *   - no retired-cache eviction (there is no retired worker in the spike).
 *
 * If this worker serves correct 206s to a <video> in the Android WebView
 * while window.Capacitor stays alive, the production bridge — same shape,
 * same hops — has no structural reason to fail. If it does not, the failure
 * mode (stage header + status) says exactly where it broke.
 */

const SW_VERSION = '1';
const REQUEST_TIMEOUT_MS = 4000; // same value as production hcloud-sw.js

self.addEventListener('install', (event) => {
    event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

function trace(...args) {
    console.log('[s1-spike-sw]', ...args);
}

function failure(status, stage, message) {
    return new Response(`S1 spike stream failed at "${stage}": ${message}\n`, {
        status,
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'X-Spike-Error': String(message).replace(/[\r\n]+/g, ' ').slice(0, 300),
            'X-Spike-Stage': stage,
            'X-Spike-SW': SW_VERSION,
        },
    });
}

let nextRequestId = 1;

function createPortReader(port) {
    let headResolve;
    const head = new Promise((resolve) => {
        headResolve = resolve;
    });
    const pending = [];
    let controller = null;
    let ended = false;
    let failed = null;

    port.onmessage = (event) => {
        const msg = event.data;
        if (!msg) return;
        switch (msg.type) {
            case 'head':
                headResolve(msg);
                break;
            case 'chunk': {
                const view = new Uint8Array(msg.bytes);
                if (controller) {
                    try {
                        controller.enqueue(view);
                    } catch (_) { /* already closed by a cancel */ }
                } else {
                    pending.push(view);
                }
                break;
            }
            case 'end':
                ended = true;
                if (controller) {
                    try {
                        controller.close();
                    } catch (_) { /* already closed */ }
                }
                break;
            case 'error':
                failed = new Error(msg.message || 'the page reported a stream failure');
                if (controller) {
                    try {
                        controller.error(failed);
                    } catch (_) { /* already errored */ }
                }
                break;
        }
    };

    return {
        head,
        stream() {
            return new ReadableStream({
                start(c) {
                    controller = c;
                    for (const view of pending) c.enqueue(view);
                    pending.length = 0;
                    if (failed) c.error(failed);
                    else if (ended) c.close();
                },
                cancel(reason) {
                    try {
                        port.postMessage({ type: 'cancel', reason: String(reason ?? 'cancelled') });
                    } catch (_) { /* port already gone */ }
                },
            });
        },
    };
}

async function askPage(client, url, rangeHeader) {
    const id = nextRequestId++;
    const channel = new MessageChannel();
    const reader = createPortReader(channel.port1);

    let timer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(
            () =>
                resolve({
                    error: `the page did not answer within ${REQUEST_TIMEOUT_MS} ms`,
                    stage: 'page-timeout',
                    status: 504,
                }),
            REQUEST_TIMEOUT_MS
        );
    });

    try {
        client.postMessage(
            { type: 's1-range-request', id, url, range: rangeHeader ?? null, swVersion: SW_VERSION },
            [channel.port2]
        );
    } catch (err) {
        clearTimeout(timer);
        return {
            head: {
                error: `could not reach the page: ${err && err.message ? err.message : String(err)}`,
                stage: 'post-to-page',
                status: 503,
            },
            reader,
        };
    }

    const head = await Promise.race([reader.head, timeout]);
    clearTimeout(timer);
    return { head, reader };
}

async function pickClient(event) {
    try {
        if (event.clientId) {
            const direct = await self.clients.get(event.clientId);
            if (direct) return direct;
        }
        const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        return all.find((c) => c.visibilityState === 'visible') ?? all[0] ?? null;
    } catch (err) {
        trace('clients lookup failed', err);
        return null;
    }
}

self.addEventListener('fetch', (event) => {
    let url;
    try {
        url = new URL(event.request.url);
    } catch (_) {
        return;
    }
    if (url.origin !== self.location.origin) return;
    // Stream URLs live under this worker's own scope: <scope>stream/<name>.
    // Everything else (the page, the fixture, the harness) passes through.
    if (!url.pathname.includes('/stream/')) return;

    if (event.request.method !== 'GET' && event.request.method !== 'HEAD') {
        event.respondWith(failure(405, 'method', 'stream URLs accept GET and HEAD only'));
        return;
    }

    event.respondWith(
        (async () => {
            const rangeHeader = event.request.headers.get('range');
            trace('fetch', event.request.method, url.pathname, 'range:', rangeHeader ?? '(none)');
            try {
                const client = await pickClient(event);
                if (!client) {
                    return failure(
                        503,
                        'no-client',
                        'no spike page is open to serve bytes'
                    );
                }
                const { head, reader } = await askPage(client, url.pathname + url.search, rangeHeader);
                if (!head || head.error) {
                    const stage = (head && head.stage) || 'page-error';
                    const message = (head && head.error) || 'the page reported no status';
                    trace('failed', stage, message);
                    return failure((head && head.status) || 500, stage, message);
                }
                if (typeof head.status !== 'number') {
                    return failure(500, 'bad-head', 'the page replied without a status');
                }
                const headers = new Headers(head.headers || {});
                headers.set('X-Spike-Stage', 'served');
                headers.set('X-Spike-SW', SW_VERSION);
                if (event.request.method === 'HEAD') {
                    const body = reader.stream();
                    body.cancel().catch(() => {});
                    return new Response(null, { status: head.status, headers });
                }
                const bodyless = head.status === 416 || head.status === 204;
                return new Response(bodyless ? null : reader.stream(), { status: head.status, headers });
            } catch (err) {
                const message = err && err.message ? err.message : String(err);
                trace('handler threw', err);
                return failure(500, 'worker-exception', message);
            }
        })()
    );
});
