// Release gate (npm run release:check, run first by release:win). Refuses to publish when the
// update channel is not set up safely. Whoever owns the release repository can push updates to
// every teacher's computer, so the owner must be set on purpose, never left as a placeholder.
'use strict';
const fs = require('fs');
const path = require('path');

const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
const problems = [];
const pub = (pkg.build && pkg.build.publish) || [];
if (pub.length !== 1) problems.push('build.publish must have exactly one entry (the GitHub releases repository).');
for (const p of pub) {
  if (p.provider !== 'github') problems.push('build.publish provider must be "github".');
  if (!p.owner || /REPLACE|example/i.test(p.owner)) problems.push('build.publish owner is still a placeholder: set it to the GitHub account that owns the releases repository.');
  if (!p.repo || /REPLACE|example/i.test(p.repo)) problems.push('build.publish repo is not set.');
  if (p.releaseType !== 'draft') problems.push('build.publish releaseType must be "draft": files upload to a hidden draft, and github-release.js finalize publishes it once all are there.');
}
if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) problems.push(`version "${pkg.version}" must be x.y.z.`);
if (!(pkg.dependencies && pkg.dependencies['electron-updater'])) problems.push('electron-updater must be a production dependency.');
if (!pkg.build.files.includes('electron/updater.js')) problems.push('electron/updater.js is not packaged.');
if (!process.env.GH_TOKEN) problems.push('GH_TOKEN is not set: electron-builder needs a GitHub token (repo scope) to upload the release.');

if (problems.length) {
  console.error('Release refused:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log(`Release check passed: ${pkg.productName} ${pkg.version} → github.com/${pub[0].owner}/${pub[0].repo}`);
