#!/usr/bin/env node
import { execFileSync } from 'node:child_process';

const required = process.argv.includes('--require');
const rawAllowList = process.env.HCLOUD_PLAN_ALLOW_LIST ?? '';
const patterns = rawAllowList
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));

if (patterns.length === 0) {
  const message = 'Scope check SKIP: HCLOUD_PLAN_ALLOW_LIST is not set.';
  if (required) {
    console.error(message);
    process.exit(1);
  }
  console.log(message);
  process.exit(0);
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

function paths(output) {
  return output.split('\0').filter(Boolean).map((file) => file.replaceAll('\\', '/'));
}

const changed = [...new Set([
  ...paths(git(['diff', '--name-only', '-z', 'HEAD', '--'])),
  ...paths(git(['ls-files', '--others', '--exclude-standard', '-z'])),
])].sort();

function regexFor(pattern) {
  let normalized = pattern.replaceAll('\\', '/').replace(/^\.\//, '');
  if (normalized.endsWith('/')) normalized += '**';
  let source = '';
  for (let index = 0; index < normalized.length; index++) {
    const char = normalized[index];
    if (char === '*' && normalized[index + 1] === '*') {
      source += '.*';
      index++;
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += /[\\^$.|+()[\]{}]/.test(char) ? `\\${char}` : char;
    }
  }
  return new RegExp(`^${source}$`, 'i');
}

const matchers = patterns.map(regexFor);
const denied = changed.filter((file) => !matchers.some((matcher) => matcher.test(file)));
if (denied.length > 0) {
  console.error(`Scope check FAIL: ${denied.length} changed path(s) outside the plan allow-list:`);
  console.error(denied.map((file) => `  ${file}`).join('\n'));
  process.exit(1);
}
console.log(`Scope check OK: ${changed.length} changed path(s), ${patterns.length} allow-list rule(s).`);
