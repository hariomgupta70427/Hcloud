import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { execSync } from "node:child_process";
import { nodePolyfills } from 'vite-plugin-node-polyfills';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load env file based on mode
  const env = loadEnv(mode, process.cwd(), '');

  /**
   * Build fingerprint, injected into the bundle.
   *
   * WHY: a browser tab holding a stale bundle produced a gate transcript that
   * looked valid but came from pre-fix code. It took a string-by-string diff of
   * dist/ to establish that. Stamping the build into the first line of every log
   * makes a transcript self-identifying, so this can never be ambiguous again.
   *
   * Do NOT rely on external signals (dcOptions counts, timings) to infer which
   * build ran — Telegram can change those whenever it likes.
   */
  let buildSha = 'unknown';
  try {
    buildSha = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    const dirty = execSync('git status --porcelain', { encoding: 'utf8' }).trim().length > 0;
    if (dirty) buildSha += '-dirty';
  } catch {
    // A build outside a git checkout still works; it just cannot self-identify.
  }
  const buildTime = new Date().toISOString();

  return {
    server: {
      port: 5173,
      strictPort: false,
      host: 'localhost',
      hmr: true,
    },
    plugins: [
      react(),
      // Minimal polyfills, and deliberately NO Buffer global.
      //
      // Injecting a fake `Buffer` is actively harmful, not merely dead weight.
      // Libraries feature-detect with `typeof Buffer !== 'undefined'` and then
      // take their Node code path — but the browser `buffer` package (6.0.3) does
      // not implement every encoding Node's does. @fuman/utils (used by mtcute)
      // does exactly this:
      //
      //     if (typeof Buffer !== 'undefined')
      //         return Buffer.from(bytes).toString(url ? 'base64url' : 'base64')
      //
      // With the polyfill present that throws `TypeError: Unknown encoding:
      // base64url`, which broke QR login. With no Buffer at all it uses its own
      // pure-JS base64, which handles base64url correctly. Removing the shim FIXED
      // the feature.
      //
      // gramjs, which is what originally needed crypto/stream/vm/zlib shims, no
      // longer runs in the browser at all.
      nodePolyfills({
        include: ['process', 'util', 'events'],
        globals: {
          Buffer: false,
          global: true,
          process: true,
        },
        protocolImports: true,
      }),
    ],
    resolve: {
      alias: [
        { find: "@", replacement: path.resolve(__dirname, "./src") },
        // Stage C: @hcloud/core/* resolves to the core package's TypeScript
        // source, so dev, test and build all share one copy of the pure layer
        // with the native apps. Regex form appends .ts explicitly — the string
        // alias left the extension off and vite did not try it in vitest.
        {
          find: /^@hcloud\/core\/(.+)$/,
          replacement: path.resolve(__dirname, "./packages/core/src") + "/$1.ts",
        },
      ],
    },
    optimizeDeps: {
      /*
       * 🔴 DO NOT PRE-BUNDLE @mtcute/wasm. This is load-bearing, not a tuning knob.
       *
       * `@mtcute/wasm` locates its binary with
       *
       *     new URL('./mtcute-simd.wasm', import.meta.url)
       *
       * The dep optimizer rewrites that module into `node_modules/.vite/deps/` and
       * copies the JS but NOT the .wasm sibling, so `import.meta.url` resolves to a
       * path that does not exist:
       *
       *     /node_modules/.vite/deps/mtcute-simd.wasm   -> 200 text/html (index.html)
       *     /node_modules/@mtcute/wasm/mtcute-simd.wasm -> 200 application/wasm
       *
       * Vite's SPA fallback answers the miss with index.html at status 200, and
       * mtcute's loader (@mtcute/web/wasm.js) does a plain `fetch` — which does not
       * throw on a miss — then feeds the body to `WebAssembly.instantiate`. The
       * result is the error
       *
       *     expected magic word 00 61 73 6d, found 3c 21 64 6f @+0
       *
       * where `3c 21 64 6f` is the ASCII `<!do` of `<!doctype html>`. Every MTProto
       * feature dies at construction, so the Task 2.0 gate failed on step 1 of 6 and
       * the streaming page died two seconds in.
       *
       * Excluding the package leaves it served from its real location, where the
       * .wasm sits next to the JS. It is pure ESM ("type": "module"), so there is no
       * CJS interop cost to excluding it. Production is unaffected either way: the
       * build statically analyses the `new URL(...)` and emits a hashed asset.
       */
      exclude: ['@mtcute/wasm'],
    },
    build: {
      // Source maps are NOT emitted for production: they would publish the
      // entire readable source of the app to anyone who opens devtools.
      sourcemap: mode !== 'production',
      chunkSizeWarningLimit: 1600,
      rollupOptions: {
        output: {
          /*
           * Split the heaviest vendor code so the initial page load doesn't have to
           * parse everything at once.
           *
           * `vendor-firebase` and `vendor-motion` were removed here, not forgotten. The
           * shipped app imports neither, so naming them still produced two empty stub
           * chunks that `index.html` dutifully `modulepreload`ed — two requests for
           * nothing on every first paint. The packages remain in package.json because
           * the not-yet-deleted old code still references them.
           */
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          },
        },
      },
    },
    // Define environment variables
    define: {
      // Polyfill global for libraries that expect it
      'global': 'globalThis',
      /*
       * The six FIREBASE_* defines were removed with the Firebase app. A `define`
       * entry is not inert when unread: it inlines a literal into any module that
       * references the name, which is exactly how the bot token leaked for six
       * months. Leaving them would have kept six values queued to reappear the
       * moment anything referenced one.
       */
      // Telegram app credentials for browser MTProto (account mode).
      // These ARE client-visible and that is BY DESIGN: browser MTProto cannot
      // work without them, and every third-party Telegram client ships its own.
      // They are app identifiers and grant access to no account. The mitigation
      // is multiple registered api_ids selected by remote config (R5), not
      // secrecy. See ARCHITECTURE-V3 section 14 — do NOT remove these.
      'import.meta.env.TELEGRAM_API_ID': JSON.stringify(env.TELEGRAM_API_ID),
      'import.meta.env.TELEGRAM_API_HASH': JSON.stringify(env.TELEGRAM_API_HASH),
      // Build fingerprint — see the note above. Never secret.
      '__BUILD_SHA__': JSON.stringify(buildSha),
      '__BUILD_TIME__': JSON.stringify(buildTime),
      /*
       * TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID / STREAM_TOKEN_SECRET are server-only and
       * are never injected here. `check-bundle-secrets.mjs` fails the build on their
       * values appearing in dist/.
       *
       * A stale comment used to sit here claiming "no Telegram credentials are exposed
       * to the client" and that API_ID/API_HASH "are now server-only" — written when an
       * earlier in-browser upload path was abandoned, and left in place when Stage 2
       * re-exposed them nine lines above. It is removed rather than edited because a
       * comment that contradicts the code directly above it is worse than none: the next
       * reader trusts it and concludes the bundle is clean when it is not.
       *
       * The accurate statement is the one at TELEGRAM_API_ID above: those two ARE
       * client-visible, by design, and grant access to no account.
       */
    },
  };
});
