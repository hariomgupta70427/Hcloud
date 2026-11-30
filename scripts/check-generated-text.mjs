#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const ascii = args.includes('--ascii');
const targets = args.filter((arg) => arg !== '--ascii');
const roots = targets.length > 0
  ? targets
  : ['src', 'packages', 'docs', '.opencode', 'scripts', 'AGENTS.md', 'STATE.md', 'HANDOFF.md'];
const extensions = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.jsonc', '.md', '.css', '.html',
  '.sh', '.ps1', '.yml', '.yaml', '.xml', '.rs', '.toml', '.svg', '.txt',
]);
const mojibake = ['\u00c3', '\u00c2', '\u00e2\u20ac', '\u00f0\u0178', '\ufffd'];
const failures = [];
let scanned = 0;

function walk(target) {
  if (!fs.existsSync(target)) return;
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    check(target);
    return;
  }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    walk(path.join(target, entry.name));
  }
}

function check(file) {
  if (!extensions.has(path.extname(file).toLowerCase())) return;
  const buffer = fs.readFileSync(file);
  scanned++;
  if (buffer.includes(0)) failures.push(`${file}: NUL byte`);
  const text = buffer.toString('utf8');
  if (ascii && [...buffer].some((byte) => byte > 0x7f)) {
    failures.push(`${file}: non-ASCII byte`);
  }
  for (const sequence of mojibake) {
    if (text.includes(sequence)) {
      failures.push(`${file}: possible mojibake ${JSON.stringify(sequence)}`);
    }
  }
}

for (const root of roots) walk(root);
if (failures.length > 0) {
  console.error(failures.join('\n'));
  console.error(`Text scan FAIL: ${failures.length} issue(s) in ${scanned} scanned files.`);
  process.exit(1);
}
console.log(`Text scan OK: ${scanned} files; ${ascii ? 'ASCII' : 'NUL/mojibake'} checks passed.`);
