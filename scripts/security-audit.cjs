'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const guard = require('./guard-braces.cjs');
const advisory = 'https://github.com/advisories/GHSA-vfj7-8cjw-p6xm';
function evaluate(report, verify = guard.verify) {
  if (report.error || !report.vulnerabilities || !report.metadata?.vulnerabilities) throw new Error('Audit report unavailable or invalid.');
  const findings = report.vulnerabilities;
  const names = Object.keys(findings);
  if (!names.length) {
    if (report.metadata.vulnerabilities.total !== 0) throw new Error('Inconsistent audit report.');
    return;
  }
  const braces = findings.braces;
  if (!braces || !braces.nodes?.length || braces.nodes.some(node => path.resolve(node) !== guard.directory)) throw new Error('Audit includes unguarded dependency copies.');
  verify();
  function allowed(name, parents = new Set()) {
    const finding = findings[name];
    if (!finding || parents.has(name) || !finding.via?.length) return false;
    const next = new Set(parents); next.add(name);
    return finding.via.every(via => typeof via === 'string' ? allowed(via, next) :
      name === 'braces' && via.name === 'braces' && via.url === advisory && via.range === '<=3.0.3');
  }
  if (!names.every(name => allowed(name))) throw new Error('Unexcepted vulnerability: dependency security gate failed.');
}
function main() {
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['audit', '--json'], { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 8 * 1024 * 1024 });
  if (result.error || ![0, 1].includes(result.status)) throw new Error('npm audit did not complete successfully.');
  const report = JSON.parse(result.stdout);
  try {
    evaluate(report);
  } catch (error) {
    for (const [name, finding] of Object.entries(report.vulnerabilities || {})) {
      console.error('Review dependency:', name, finding.range, 'update:', JSON.stringify(finding.fixAvailable));
    }
    if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_EVENT_NAME === 'pull_request') {
      // Prepare a lockfile-only update proposal outside the checkout. No package scripts run.
      const fs = require('node:fs');
      const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'fixnest-lock-'));
      for (const file of ['package.json', 'package-lock.json']) fs.copyFileSync(file, path.join(dir, file));
      const before = require(path.resolve('package-lock.json')).packages;
      const proposal = spawnSync('npm', ['audit', 'fix', '--package-lock-only', '--ignore-scripts', '--no-fund'], {cwd: dir, encoding: 'utf8', timeout: 110000});
      console.log('Lockfile proposal result', proposal.status);
      const after = require(path.join(dir, 'package-lock.json')).packages;
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
          console.log('Proposed change', JSON.stringify([key, after[key] || null]));
        }
      }
    }
    throw error;
  }
  console.log(report.metadata.vulnerabilities.total ? 'npm audit completed: only GHSA-vfj7-8cjw-p6xm and its transitive findings excepted; installed braces 3.0.3 guard verified. All other advisories remain blocking.' : 'npm audit completed: no vulnerabilities.');
}
module.exports = { evaluate };
if (require.main === module) { try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; } }
