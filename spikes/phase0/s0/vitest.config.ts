import { defineConfig } from 'vitest/config';

/**
 * Standalone config for the S0 spike ONLY. The root vitest config
 * includes just files under src, so these tests never run in
 * `npm test` / `npm run verify` — run them explicitly:
 *
 *   npx vitest run --config spikes/phase0/s0/vitest.config.ts
 */
export default defineConfig({
    test: {
        environment: 'node',
        include: ['spikes/phase0/s0/**/*.test.ts'],
        // PBKDF2 at 600k iterations is deliberately slow; the suite does
        // ~15 derives. 30 s per test is generous, not a performance claim.
        testTimeout: 30_000,
    },
});
