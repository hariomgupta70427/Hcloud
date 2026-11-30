/*
 * HCloud stream Service Worker.
 *
 * PLUMBING ONLY. There is deliberately no business logic here: no Range parsing, no
 * chunk planning, no MIME guessing. All of that lives in src/lib/rangeMath.ts and
 * src/lib/openMode.ts where it is unit-tested. This file cannot import them — a
 * Service Worker at the root scope has to be an unbundled, self-contained script —
 * and duplicating the fiddly parts here would mean maintaining two copies of the
 * rules, with the untested copy being the one that actually serves bytes.
 *
 * So: the worker forwards the request to the page that made it, and the page replies
 * with the status and headers to use, then streams the body back over a MessagePort.
 *
 * WHY THE PAGE AND NOT THE WORKER FETCHES THE BYTES: the MTProto client lives in a
 * SharedWorker, and a ServiceWorker cannot construct or connect to a SharedWorker.
 * The page holds the only MessagePort to it. Routing bytes through the page is not a
 * detour, it is the only path that keeps one MTProto client per browser (invariant 5).
 *
 * 🔴 EVERY FAILURE PATH RETURNS A RESPONSE THAT SAYS WHAT FAILED.
 *
 * The first version let exceptions escape the fetch handler, which rejects
 * `respondWith` and gives the page an opaque network error. A <video> reports that as
 * MediaError 4 and a `fetch` as "Failed to fetch" — both indistinguishable from a
 * codec problem, in about 20 ms, with no bytes and no explanation. Diagnosing a
 * broken bridge as an unsupported format is the worst outcome available here, because
 * it tells the user to accept a broken product as a format limitation. So: nothing
 * throws out of the handler, every failure carries a distinct status and an
 * X-HCloud-Error / X-HCloud-Stage header, and the stages are distinguishable —
 * a missing manifest is not a failed read is not a silent page.
 */

const STREAM_PREFIX = '/hcloud-stream/';

/**
 * How long to wait for the page to answer.
 *
 * Short on purpose. The page is in the same browser and answers in milliseconds; a
 * bridge fault is not something waiting helps. The old 20 s was longer than any media
 * element waits, so a broken bridge presented as a dead player rather than an error.
 */
const REQUEST_TIMEOUT_MS = 4000;

/** Bumped whenever this file changes, so a stale registration is identifiable. */
const SW_VERSION = '5';

/**
 * An absolute timestamp, comparable with the page's.
 *
 * 🔴 THE BUG THIS FIXES. `port transfer` was reported as −5877 ms for one chunk,
 * −11752 for two, −52898 for nine — a clean multiple, i.e. a constant offset per
 * measurement, not a latency. `performance.now()` is relative to each context's OWN
 * `timeOrigin`, and this worker started at a different moment from the page, so
 * subtracting one from the other measured the gap between two startups.
 *
 * `timeOrigin + now()` is milliseconds since the Unix epoch in both contexts, so the
 * difference is a real transfer time and keeps sub-millisecond resolution — which
 * `Date.now()` would have thrown away.
 */
function absNow() {
    const origin = typeof performance !== 'undefined' ? performance.timeOrigin : undefined;
    if (typeof origin !== 'number' || !Number.isFinite(origin)) return NaN;
    return origin + performance.now();
}

self.addEventListener('install', (event) => {
    // Take over immediately; there is no cached asset to warm.
    event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

/**
 * Header values are limited to ISO-8859-1 and `new Headers()` THROWS on anything
 * else. A single `…` in a diagnostic header turned every response into a 500 here,
 * after the bytes had already been read from Telegram. The page sanitises what it
 * sends; this sanitises again, because the worker is the place that throws and it
 * must not be killable by a filename with an em-dash.
 */
function safeHeaderValue(value) {
    let out = '';
    for (const ch of String(value)) {
        const code = ch.codePointAt(0) ?? 0;
        if (code < 0x20 || code === 0x7f) out += ' ';
        else if (code <= 0xff) out += ch;
        else out += '?';
    }
    return out;
}

/** Build Headers value by value, so one bad entry cannot lose the whole response. */
function safeHeaders(source) {
    const headers = new Headers();
    for (const [key, value] of Object.entries(source || {})) {
        try {
            headers.set(key, safeHeaderValue(value));
        } catch (err) {
            trace('dropped unusable header', key, err);
        }
    }
    return headers;
}

function trace(...args) {
    // Visible in the Service Worker's own console pane. The page keeps its own log of
    // the hops it can see; this covers the ones only the worker knows about.
    console.log('[hcloud-sw]', ...args);
}

let nextRequestId = 1;

/**
 * One message handler for the whole exchange, installed the moment the channel
 * exists.
 *
 * The first version installed a `head`-only handler and then REPLACED it when the
 * ReadableStream was constructed. Anything that arrived in between — and for a small
 * file that is every chunk plus `end`, all in the same task — hit the head handler,
 * failed its `type !== 'head'` check, and was silently dropped. The body then never
 * closed. Buffering from the start removes the race instead of narrowing it.
 */
function createPortReader(port) {
    let headResolve;
    const head = new Promise((resolve) => {
        headResolve = resolve;
    });
    const pending = [];
    let controller = null;
    let ended = false;
    let failed = null;
    let bytes = 0;
    let chunks = 0;
    // Per-chunk cost inside the worker, so the bridge can be attributed rather than
    // guessed at: transfer latency (page postMessage -> worker receipt) and the
    // ReadableStream enqueue itself are the two candidates that only live here.
    //
    // `transferMs` is null until a chunk carries a comparable timestamp. An unavailable
    // measurement is reported as unavailable; it is never reported as a number.
    let transferMs = null;
    let transferSamples = 0;
    let enqueueMs = 0;

    port.onmessage = (event) => {
        const msg = event.data;
        if (!msg) return;
        switch (msg.type) {
            case 'head':
                headResolve(msg);
                break;
            case 'chunk': {
                const receivedAt = absNow();
                if (typeof msg.postedAt === 'number' && Number.isFinite(msg.postedAt) && Number.isFinite(receivedAt)) {
                    const delta = receivedAt - msg.postedAt;
                    // A negative delta means the two clocks are not comparable after all.
                    // Reporting it would put a wrong number where "unknown" belongs.
                    if (delta >= 0) {
                        transferMs = (transferMs ?? 0) + delta;
                        transferSamples++;
                    }
                }
                const view = new Uint8Array(msg.bytes);
                bytes += view.byteLength;
                chunks++;
                {
                    const beforeEnqueue = performance.now();
                    if (controller) {
                        try {
                            controller.enqueue(view);
                        } catch (_) { /* already closed by a cancel */ }
                    } else {
                        pending.push(view);
                    }
                    enqueueMs += performance.now() - beforeEnqueue;
                }
                break;
            }
            case 'end':
                ended = true;
                // Hand the worker-side breakdown back so one log line can attribute
                // the whole bridge instead of half of it.
                try {
                    port.postMessage({
                        type: 'sw-stats',
                        chunks,
                        bytes,
                        transferMs: transferMs === null ? null : Math.round(transferMs * 100) / 100,
                        transferSamples,
                        enqueueMs: Math.round(enqueueMs * 100) / 100,
                    });
                } catch (_) { /* port already gone */ }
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
        stats: () => ({ bytes, chunks }),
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
                    // A seek cancels the body. Telling the page is what turns that
                    // into a real abort of the MTProto calls already in flight, rather
                    // than bytes that keep arriving for a position nobody is watching.
                    try {
                        port.postMessage({ type: 'cancel', reason: String(reason ?? 'cancelled') });
                    } catch (_) { /* port already gone */ }
                },
            });
        },
    };
}

/** Ask a page to serve this range. Never throws; failures come back as `{ error }`. */
async function askPage(client, url, rangeHeader) {
    const id = nextRequestId++;
    const channel = new MessageChannel();
    const reader = createPortReader(channel.port1);

    let timer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(
            () => resolve({
                error: `the page did not answer within ${REQUEST_TIMEOUT_MS} ms`,
                stage: 'page-timeout',
                status: 504,
            }),
            REQUEST_TIMEOUT_MS
        );
    });

    try {
        client.postMessage(
            { type: 'hcloud-range-request', id, url, range: rangeHeader ?? null, swVersion: SW_VERSION },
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
        // Media element requests do not always carry a clientId. Fall back to any
        // window, preferring a visible one.
        const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        return all.find((c) => c.visibilityState === 'visible') ?? all[0] ?? null;
    } catch (err) {
        trace('clients lookup failed', err);
        return null;
    }
}

/**
 * A failure the page can read and a human can act on.
 *
 * The status is meaningful rather than a blanket 500: a missing manifest (404), a file
 * still uploading (409), a Telegram read that failed (502), no open tab (503) and a
 * silent page (504) are five different problems, and collapsing them into one number
 * is what made the first version undiagnosable.
 */
function failure(status, stage, message) {
    return new Response(`HCloud stream failed at "${stage}": ${message}\n`, {
        status,
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'X-HCloud-Error': message.replace(/[\r\n]+/g, ' ').slice(0, 300),
            'X-HCloud-Stage': stage,
            'X-HCloud-SW': SW_VERSION,
        },
    });
}

self.addEventListener('fetch', (event) => {
    let url;
    try {
        url = new URL(event.request.url);
    } catch (_) {
        return;
    }
    if (url.origin !== self.location.origin) return;
    if (!url.pathname.startsWith(STREAM_PREFIX)) return;

    if (event.request.method !== 'GET' && event.request.method !== 'HEAD') {
        event.respondWith(failure(405, 'method', 'stream URLs accept GET and HEAD only'));
        return;
    }

    event.respondWith(
        (async () => {
            const startedAt = Date.now();
            const rangeHeader = event.request.headers.get('range');
            trace('fetch', event.request.method, url.pathname, 'range:', rangeHeader ?? '(none)');

            // Nothing below may throw out of this function. An escaping exception
            // rejects respondWith, which the page sees as an unexplained network error.
            try {
                const client = await pickClient(event);
                if (!client) {
                    return failure(
                        503,
                        'no-client',
                        'no HCloud tab is open. The bytes come from Telegram through the page, so a tab must be open to serve them'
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
                    return failure(500, 'bad-head', `the page replied without a status: ${JSON.stringify(head).slice(0, 200)}`);
                }

                const headers = safeHeaders(head.headers);
                headers.set('X-HCloud-Stage', 'served');
                headers.set('X-HCloud-SW', SW_VERSION);
                headers.set('X-HCloud-Bridge-Ms', String(Date.now() - startedAt));

                if (event.request.method === 'HEAD') {
                    const body = reader.stream();
                    body.cancel().catch(() => {});
                    return new Response(null, { status: head.status, headers });
                }

                // 416 and 204 must not carry a body at all.
                const bodyless = head.status === 416 || head.status === 204;
                trace('head', head.status, headers.get('content-range') ?? '(no content-range)');
                return new Response(bodyless ? null : reader.stream(), { status: head.status, headers });
            } catch (err) {
                const message = err && err.message ? err.message : String(err);
                trace('handler threw', err);
                return failure(500, 'worker-exception', message);
            }
        })()
    );
});
