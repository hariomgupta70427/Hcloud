/**
 * S2 service worker: answers same-origin Range requests for /range-test.bin
 * with a synthesized 206 Partial Content, and reports every fetch it sees
 * back to the page via postMessage.
 *
 * The body is deterministic: byte[i] = i % 256, total 1024 bytes. The page
 * verifies status, Content-Range and exact bytes, so a 200 fallback or a
 * wrong slice is distinguishable from a real interception.
 */

const TOTAL = 1024;

function bodyBytes() {
  const buf = new Uint8Array(TOTAL);
  for (let i = 0; i < TOTAL; i++) buf[i] = i % 256;
  return buf;
}

function parseRange(header, total) {
  // Only the single-range form `bytes=start-end` is supported here.
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m) return null;
  let start = m[1] === '' ? null : Number(m[1]);
  let end = m[2] === '' ? null : Number(m[2]);
  if (start === null && end === null) return null;
  if (start === null) {
    // Suffix range: last `end` bytes.
    start = Math.max(0, total - end);
    end = total - 1;
  } else if (end === null) {
    end = total - 1;
  }
  if (start >= total || end < start) return { invalid: true, start, end };
  end = Math.min(end, total - 1);
  return { invalid: false, start, end };
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname !== '/range-test.bin') return; // let everything else pass through

  const rangeHeader = event.request.headers.get('Range');
  const notify = async () => {
    const clients = await self.clients.matchAll({ includeUncontrolled: true });
    for (const client of clients) {
      client.postMessage({
        type: 'sw-fetch',
        url: event.request.url,
        method: event.request.method,
        range: rangeHeader,
        at: new Date().toISOString(),
      });
    }
  };
  event.waitUntil(notify());

  if (!rangeHeader) {
    // No Range: serve the whole file as 200 so the page can tell
    // "SW saw it but no range" apart from "SW never saw it".
    event.respondWith(
      new Response(bodyBytes(), {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(TOTAL),
          'Accept-Ranges': 'bytes',
          'X-SW-Handled': 'yes',
        },
      }),
    );
    return;
  }

  const parsed = parseRange(rangeHeader, TOTAL);
  if (!parsed || parsed.invalid) {
    event.respondWith(
      new Response('Range Not Satisfiable', {
        status: 416,
        headers: { 'Content-Range': `bytes */${TOTAL}`, 'X-SW-Handled': 'yes' },
      }),
    );
    return;
  }
  const { start, end } = parsed;
  const slice = bodyBytes().slice(start, end + 1);
  event.respondWith(
    new Response(slice, {
      status: 206,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(slice.length),
        'Content-Range': `bytes ${start}-${end}/${TOTAL}`,
        'Accept-Ranges': 'bytes',
        'X-SW-Handled': 'yes',
      },
    }),
  );
});
