import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const CUSTOM_SKILLS = [
    'hcloud-mtcute-patterns',
    'hcloud-play-store-release',
    'hcloud-tauri-msix',
    'hcloud-telegram-tos',
    'hcloud-core-contracts',
    'hcloud-golden-files',
    'hcloud-regression-gate',
    'hcloud-spec-freeze',
    'hcloud-verify-before-done',
    'hcloud-session-handoff',
];

const AGENTS = ['planner', 'plan-checker', 'red', 'green', 'verifier', 'reviewer'];
const COMMANDS = [
    ...Array.from({ length: 8 }, (_, index) => `phase-p${index}`),
    'hcloud-verify',
    'browser-qa',
];

function read(path: string): string {
    return readFileSync(path, 'utf8');
}

describe('OpenCode execution setup', () => {
    it('installs all ten advertised HCloud skills with frontmatter and ASCII text', () => {
        for (const id of CUSTOM_SKILLS) {
            const path = `.opencode/skills/${id}/SKILL.md`;
            expect(existsSync(path), path).toBe(true);
            const text = read(path);
            expect(text.startsWith('---\n'), path).toBe(true);
            expect(text, path).toContain(`name: ${id}`);
            expect(text, path).toMatch(/description: ".+"/);
            expect([...text].every((char) => (char.codePointAt(0) ?? 255) <= 0x7f), path).toBe(true);
        }
    });

    it('installs the six role agents and ten reusable commands', () => {
        for (const id of AGENTS) {
            const text = read(`.opencode/agents/${id}.md`);
            expect(text, id).toContain('model: hcnsec/');
            expect(text, id).toContain('permissions:');
        }
        for (const id of COMMANDS) {
            expect(existsSync(`.opencode/commands/${id}.md`), id).toBe(true);
        }
    });

    it('selects the strongest planner model and protects secrets and frozen files', () => {
        const config = JSON.parse(read('.opencode/opencode.jsonc')) as {
            model: string;
            instructions: string[];
            permissions: Array<{ action: string; resource: string; effect: string }>;
        };
        expect(config.model).toBe('hcnsec/kimi-k3#high');
        expect(config.instructions).toContain('AGENTS.md');
        expect(config.permissions).toEqual(expect.arrayContaining([
            { action: 'read', resource: '.env', effect: 'ask' },
            { action: 'edit', resource: 'golden/**', effect: 'ask' },
            { action: 'shell', resource: 'git push *', effect: 'deny' },
        ]));
    });

    it('exposes deterministic verification and encoding/scope guards', () => {
        const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
        expect(pkg.scripts.verify).toBe('node scripts/hcloud-verify.mjs');
        for (const path of [
            'scripts/hcloud-verify.mjs',
            'scripts/check-generated-text.mjs',
            'scripts/scope-check.mjs',
            'hcloud-verify.sh',
            'hcloud-verify.ps1',
        ]) {
            expect(existsSync(path), path).toBe(true);
        }
    });

    it('runs the npm probe without Windows spawn EINVAL', () => {
        const result = spawnSync(process.execPath, ['scripts/hcloud-verify.mjs', '--probe-npm'], {
            cwd: process.cwd(),
            encoding: 'utf8',
            shell: false,
        });
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stdout).toContain('npm probe: PASS');
    });
});
