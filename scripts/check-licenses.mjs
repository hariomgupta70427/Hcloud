#!/usr/bin/env node
/**
 * Licence gate — enforces ARCHITECTURE-V3 §23: no GPL/AGPL may be linked into
 * any shipped build (web, Android or desktop), because copyleft would force
 * HCloud itself to be GPL. Permitted: MIT, BSD, Apache-2.0, ISC, Zlib, Unlicense,
 * and LGPL only at the outside (dynamic linking) — LGPL is reported as a
 * warning, never silently allowed into a shipped bundle without review.
 *
 * §23.1 process rule implemented here: a package with NO licence information
 * at all (no `license` field and no LICEN[CS]E file) is all-rights-reserved and
 * is a FAIL for direct dependencies, warning for transitive ones.
 *
 * A dual grant such as "MIT OR GPL-3.0" PASSES: we explicitly take the
 * permissive grant (JSZip is the known case, §23.1).
 *
 * Usage: `npm run check:licenses`  (exit 1 on any violation)
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const direct = new Set([
    ...Object.keys(rootPkg.dependencies ?? {}),
    ...Object.keys(rootPkg.devDependencies ?? {}),
]);

const PERMISSIVE = /\b(MIT|Apache-2\.0|Apache|BSD(?:-\d-Clause)?|ISC|Zlib|Unlicense|CC0-1\.0|0BSD|MIT-0)\b/i;
const AGPL = /AGPL/i;
// GPL not preceded by a letter, so "LGPL" does not match.
const GPL = /(^|[^A-Za-z])GPL/;
const LGPL = /LGPL|Lesser General Public License/i;

function licenceOf(pkgDir) {
    const pj = join(pkgDir, 'package.json');
    let field = null;
    try {
        const p = JSON.parse(readFileSync(pj, 'utf8'));
        field = typeof p.license === 'string' ? p.license
            : Array.isArray(p.license) ? p.license.map((l) => l.type).join(' OR ')
            : p.license?.type ?? null;
        if (p.licenses) field = (Array.isArray(p.licenses) ? p.licenses.map((l) => l.type ?? l) : []).join(' OR ') || field;
    } catch { /* unreadable package.json — handled below */ }

    let fileHit = null;
    try {
        for (const f of readdirSync(pkgDir)) {
            if (/^licen[cs]e/i.test(f)) {
                const text = readFileSync(join(pkgDir, f), 'utf8');
                if (/AFFERO GENERAL PUBLIC LICENSE/i.test(text)) fileHit = 'AGPL';
                else if (/GNU GENERAL PUBLIC LICENSE/i.test(text) && !/LESSER|LIBRARY/i.test(text)) fileHit = 'GPL';
                else if (/LESSER GENERAL PUBLIC LICENSE|LGPL/i.test(text)) fileHit = 'LGPL';
                else fileHit = 'permissive-file';
                break;
            }
        }
    } catch { /* no dir */ }

    if (field) return { source: 'package.json', value: field };
    if (fileHit) return { source: 'LICENCE file', value: fileHit };
    return null;
}

const failures = [];
const warnings = [];
let checked = 0;

for (const [path, meta] of Object.entries(lock.packages ?? {})) {
    if (!path.startsWith('node_modules/')) continue;
    const name = path.replace(/^.*node_modules\//, '');
    const pkgDir = join(root, path);
    if (!existsSync(pkgDir)) continue; // not installed in this environment
    checked++;
    const lic = licenceOf(pkgDir);
    const isDirect = direct.has(name);
    if (!lic) {
        const msg = `${name}: no licence field and no LICENCE file (all-rights-reserved)`;
        (isDirect ? failures : warnings).push(msg);
        continue;
    }
    const v = lic.value;
    if (AGPL.test(v)) failures.push(`${name}: ${v} — AGPL is forbidden in shipped builds (§23)`);
    else if (GPL.test(v) && !PERMISSIVE.test(v)) failures.push(`${name}: ${v} — GPL is forbidden in shipped builds (§23)`);
    else if (LGPL.test(v)) warnings.push(`${name}: ${v} — LGPL: allowed only as dynamic link with relinking honoured; review before shipping`);
}

console.log(`[check-licenses] scanned ${checked} installed packages`);
for (const w of warnings) console.log(`[check-licenses] WARN  ${w}`);
if (failures.length) {
    for (const f of failures) console.error(`[check-licenses] FAIL  ${f}`);
    console.error(`[check-licenses] ${failures.length} violation(s). Remove or replace the package, or record an owner decision in ARCHITECTURE-V3 §23.1.`);
    process.exit(1);
}
console.log('[check-licenses] OK — no GPL/AGPL without a permissive grant.');
