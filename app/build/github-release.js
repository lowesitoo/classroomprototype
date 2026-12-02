// GitHub Releases helper for the update channel (needs GH_TOKEN: fine-grained, Contents read/write).
//
//   node build/github-release.js prepare    create the draft release v<version> (tag on the pushed commit)
//   node build/github-release.js finalize   check installer + blockmap + latest.yml are there and match,
//                                           then publish the draft (only now can teachers' apps see it)
//   node build/github-release.js upload <file>...   add files to the v<version> release (recovery)
//   node build/github-release.js latest-yml          write dist/latest.yml for the built installer (recovery)
//
// Why drafts: electron-builder uploads files one by one. Publishing only after all of them are
// present means a failed upload can never leave a half-finished release the updater would see.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const APP = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
const { owner, repo } = pkg.build.publish[0];
const version = pkg.version;
const tag = 'v' + version;
const exeName = `${pkg.build.productName || pkg.productName} Setup ${version}.exe`;
const assetName = exeName.replace(/ /g, '-'); // how electron-builder names the uploaded file
const dist = path.join(APP, 'dist');

function token() {
  const t = process.env.GH_TOKEN;
  if (!t) { console.error('GH_TOKEN is not set.'); process.exit(1); }
  return t;
}
async function gh(method, url, body, headers) {
  const res = await fetch(url.startsWith('http') ? url : `https://api.github.com/repos/${owner}/${repo}${url}`, {
    method, body: body && !(body instanceof Buffer) ? JSON.stringify(body) : body,
    headers: Object.assign({ Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'release-script' }, headers || {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
async function findRelease() {
  const list = await gh('GET', '/releases?per_page=30');
  return list.find((r) => r.tag_name === tag) || null;
}
const sha512 = (file) => crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');

function latestYml() {
  const exe = path.join(dist, exeName);
  if (!fs.existsSync(exe)) throw new Error('Not built: ' + exe);
  const sum = sha512(exe), size = fs.statSync(exe).size;
  const yml = `version: ${version}\nfiles:\n  - url: ${assetName}\n    sha512: ${sum}\n    size: ${size}\npath: ${assetName}\nsha512: ${sum}\nreleaseDate: '${new Date().toISOString()}'\n`;
  fs.writeFileSync(path.join(dist, 'latest.yml'), yml);
  return { sum, size };
}

async function upload(release, file, name) {
  const data = fs.readFileSync(file);
  const url = release.upload_url.replace(/\{.*\}$/, '') + '?name=' + encodeURIComponent(name);
  await gh('POST', url, data, { 'Content-Type': name.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream', 'Content-Length': String(data.length) });
  console.log('uploaded', name, data.length, 'bytes');
}

const commands = {
  async prepare() {
    const head = execSync('git rev-parse HEAD', { cwd: APP }).toString().trim();
    const remote = execSync('git ls-remote origin refs/heads/main', { cwd: APP }).toString().split(/\s/)[0];
    if (head !== remote) throw new Error(`Push main first: this commit (${head.slice(0, 7)}) is not origin/main (${(remote || 'none').slice(0, 7)}).`);
    const existing = await findRelease();
    if (existing && !existing.draft) throw new Error(`${tag} is already published. Bump the version for a new release.`);
    if (existing) { console.log(`Draft ${tag} already exists; electron-builder will upload into it.`); return; }
    await gh('POST', '/releases', { tag_name: tag, target_commitish: head, name: `Classroom Quest ${version}`, draft: true, prerelease: false });
    console.log(`Draft release ${tag} created on ${head.slice(0, 7)}.`);
  },
  async finalize() {
    const r = await findRelease();
    if (!r) throw new Error(`No release ${tag}.`);
    const names = new Map(r.assets.map((a) => [a.name, a]));
    const need = [assetName, assetName + '.blockmap', 'latest.yml'];
    const missing = need.filter((n) => !names.has(n));
    if (missing.length) throw new Error('Missing on the release: ' + missing.join(', '));
    const exe = path.join(dist, exeName);
    if (names.get(assetName).size !== fs.statSync(exe).size) throw new Error('The uploaded installer differs in size from dist/.');
    if (r.draft) {
      // Draft files are not public yet: check the local latest.yml that electron-builder uploaded.
      const local = fs.readFileSync(path.join(dist, 'latest.yml'), 'utf8');
      if (!local.includes(sha512(exe))) throw new Error('dist/latest.yml does not match the built installer.');
    } else {
      const yml = await (await fetch(names.get('latest.yml').browser_download_url)).text();
      if (!yml.includes(sha512(exe))) throw new Error('latest.yml on the release does not match the installer.');
    }
    if (r.draft) await gh('PATCH', `/releases/${r.id}`, { draft: false });
    console.log(`${tag} is published with ${need.join(', ')}. Teachers' apps will pick it up within 4 hours of being online.`);
  },
  async upload(...files) {
    const r = await findRelease();
    if (!r) throw new Error(`No release ${tag}.`);
    for (const f of files) {
      const name = path.basename(f) === exeName + '.blockmap' ? assetName + '.blockmap' : path.basename(f) === exeName ? assetName : path.basename(f);
      if (r.assets.some((a) => a.name === name)) { console.log('already there:', name); continue; }
      await upload(r, path.resolve(f), name);
    }
  },
  async 'latest-yml'() { const x = latestYml(); console.log('dist/latest.yml written:', x.size, 'bytes, sha512', x.sum.slice(0, 16) + '…'); },
};

const [cmd, ...rest] = process.argv.slice(2);
if (!commands[cmd]) { console.error('Usage: node build/github-release.js prepare | finalize | upload <files> | latest-yml'); process.exit(1); }
commands[cmd](...rest).catch((e) => { console.error('Release step failed: ' + e.message); process.exit(1); });
