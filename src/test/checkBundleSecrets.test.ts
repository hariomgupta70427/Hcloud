import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Bundle-secret gate (audit #9): scripts/check-bundle-secrets.mjs must
 *  - scan .wasm files too (mtcute ships WASM; a secret baked into a .wasm
 *    blob is still a leak, and the gate previously skipped non-text files);
 *  - fail when a VITE_-prefixed secret-shaped NAME appears in the bundle,
 *    not only when such a name exists in the build environment (a name in
 *    the bundle means code reads it, or Vite inlined it).
 *
 * The script is a CLI, so these tests build a throwaway dist/ in the OS temp
 * dir and run it as a subprocess — no repo fixtures that could trip other
 * scans, and no real secrets anywhere (every value below is fake).
 */
const SCRIPT = 'scripts/check-bundle-secrets.mjs';

const dirs: string[] = [];
afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fixture(files: Record<string, Buffer | string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'hcloud-gate-'));
    dirs.push(dir);
    for (const [name, content] of Object.entries(files)) {
        const full = join(dir, name);
        mkdirSync(join(dir, name.split('/').slice(0, -1).join('/') || '.'), { recursive: true });
        writeFileSync(full, content);
    }
    return dir;
}

function runGate(dir: string, env: Record<string, string> = {}): { code: number; output: string } {
    try {
        const output = execFileSync('node', [SCRIPT, dir], {
            encoding: 'utf8',
            env: { ...process.env, ...env },
        });
        return { code: 0, output };
    } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { code: e.status ?? 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
    }
}

describe('check-bundle-secrets', () => {
    it('passes a clean bundle', () => {
        const dir = fixture({ 'assets/app.js': 'console.log("hello");\n' });
        const res = runGate(dir);
        expect(res.code).toBe(0);
        expect(res.output).toMatch(/OK — scanned 1 files/);
    });

    it('fails when a forbidden value is baked into a .wasm file', () => {
        // The script matches forbidden VALUES from the environment against
        // bundle content. A value hidden in a .wasm blob is still a leak —
        // and the gate previously skipped .wasm entirely.
        const value = 'FAKEBOTTOKENVALUE1234567890';
        const dir = fixture({
            'assets/mt.wasm': Buffer.concat([
                Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
                Buffer.from(`prefix-${value}-suffix`),
            ]),
        });
        const res = runGate(dir, { TELEGRAM_BOT_TOKEN: value });
        expect(res.code).toBe(1);
        expect(res.output).toMatch(/TELEGRAM_BOT_TOKEN/);
    });

    it('fails on a PEM private key inside a .wasm file', () => {
        const dir = fixture({
            'assets/mt.wasm': Buffer.concat([
                Buffer.from([0x00, 0x61, 0x73, 0x6d]),
                Buffer.from('-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----'),
            ]),
        });
        const res = runGate(dir);
        expect(res.code).toBe(1);
        expect(res.output).toMatch(/PEM private key/);
    });

    it('fails when a VITE_-prefixed secret-shaped name appears in the bundle', () => {
        const dir = fixture({
            'assets/app.js': 'const x = import.meta.env.VITE_SOME_API_TOKEN;\n',
        });
        const res = runGate(dir);
        expect(res.code).toBe(1);
        expect(res.output).toMatch(/VITE_SOME_API_TOKEN/);
    });

    it('does not fail on a harmless VITE_ name', () => {
        const dir = fixture({
            'assets/app.js': 'const x = import.meta.env.VITE_APP_TITLE;\n',
        });
        const res = runGate(dir);
        expect(res.code).toBe(0);
    });
});
