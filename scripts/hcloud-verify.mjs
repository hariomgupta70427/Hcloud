#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const node = process.execPath;
let completed = 0;

function run(label, command, args, options = {}) {
  console.log(`\n===== ${label} =====`);
  console.log(`> ${command} ${args.join(' ')}`.trim());
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'inherit',
    shell: false,
    ...options,
  });
  if (result.error) {
    console.error(`${label}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`${label}: FAIL (exit ${result.status ?? 'unknown'})`);
    process.exit(result.status ?? 1);
  }
  completed++;
  console.log(`${label}: PASS`);
}

function runNpm(label, args) {
  if (process.platform === 'win32') {
    run(label, process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args]);
  } else {
    run(label, 'npm', args);
  }
}

if (process.argv.includes('--probe-npm')) {
  runNpm('npm probe', ['--version']);
  process.exit(0);
}

runNpm('Root typecheck', ['run', 'typecheck']);
runNpm('Core typecheck', ['run', 'typecheck', '--workspace', '@hcloud/core']);
runNpm('ESLint', ['run', 'lint']);
runNpm('Vitest', ['test']);
runNpm('Production build and bundle-secret scan', ['run', 'build']);
runNpm('Licence gate', ['run', 'check:licenses']);
run('Generated-text encoding scan', node, ['scripts/check-generated-text.mjs']);

console.log('\n===== Golden comparison =====');
if (!fs.existsSync('golden')) {
  console.log('Golden comparison SKIP: golden/ does not exist in this checkout.');
} else if (fs.existsSync('scripts/golden_run.mjs')) {
  run('Golden comparison', node, ['scripts/golden_run.mjs']);
} else if (fs.existsSync('scripts/golden_run.sh') && process.platform !== 'win32') {
  run('Golden comparison', 'bash', ['scripts/golden_run.sh']);
} else {
  console.error('Golden comparison FAIL: golden/ exists but no supported runner exists.');
  process.exit(1);
}

run('Plan scope check', node, ['scripts/scope-check.mjs']);

console.log('\n===== Gitleaks =====');
const probe = spawnSync('gitleaks', ['version'], { stdio: 'ignore', shell: false });
if (probe.error?.code === 'ENOENT') {
  if (process.env.HCLOUD_REQUIRE_GITLEAKS === '1') {
    console.error('Gitleaks FAIL: HCLOUD_REQUIRE_GITLEAKS=1 but gitleaks is not installed.');
    process.exit(1);
  }
  console.log('Gitleaks SKIP: binary is not installed; the bundle-secret gate already ran.');
} else {
  run('Gitleaks', 'gitleaks', ['detect', '--no-git', '--verbose', '--redact', '--source', '.']);
}

console.log(`\nHCloud verification PASS: ${completed} executed steps; skips are listed above.`);
