import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, cpSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { checkFrontendBuild, saveReleaseInputs } from './release-inputs.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
checkFrontendBuild(root);
const html = readFileSync(resolve(root, 'web-build/index.html'), 'utf8');
const paths = new Set(['/index.html']);
for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)) paths.add(match[1]);
const assets = {};
for (const path of paths) {
  if (!/^\/(?:index\.html|assets\/[A-Za-z0-9._-]+\.(?:js|css))$/.test(path)) throw new Error(`Unexpected frontend asset ${path}`);
  assets[path] = { body: readFileSync(resolve(root, `web-build${path}`), 'utf8'), type: path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8' };
}
assets['/field.webmanifest'] = {body: readFileSync(resolve(root,'field-public/field.webmanifest'),'utf8'),type:'application/manifest+json'};
for (const size of [192,512]) {
  const path = `/field-icon-${size}.png`;
  assets[path] = {body:readFileSync(resolve(root,'field-public',path.slice(1))).toString('base64'),type:'image/png',base64:true};
}
const manifest = JSON.parse(readFileSync(resolve(root, '.openai/hosting.json'), 'utf8'));
if (manifest.static || manifest.d1 !== 'DB' || !manifest.project_id) throw new Error('Expected the existing Site identity and Worker D1 manifest');
const output = resolve(root, 'dist');
// Never delete an output tree: retain each previous build outside the archive.
if (existsSync(output)) {
  const history = resolve(root, `.sites-runtime/build-history/${Date.now()}-${process.pid}`);
  mkdirSync(dirname(history), { recursive: true });
  renameSync(output, history);
}
mkdirSync(resolve(output, 'server'), { recursive: true });
mkdirSync(resolve(output, '.openai'), { recursive: true });
const bundle = await rolldown({ input: resolve(root, 'worker/index.js'), platform: 'neutral', external: ['node:crypto'], plugins: [{
  name: 'inline-crop-ui', resolveId(id) { if (id === 'virtual:crop-assets') return '\0crop-assets'; },
  load(id) { if (id === '\0crop-assets') return `export const assets = ${JSON.stringify(assets)};`; },
}] });
await bundle.write({ file: resolve(output, 'server/index.js'), format: 'esm', minify: true, codeSplitting: false });
await bundle.close();
writeFileSync(resolve(output, '.openai/hosting.json'), JSON.stringify(manifest, null, 2) + '\n');
cpSync(resolve(root, 'drizzle'), resolve(output, 'drizzle'), {recursive: true});
writeFileSync(resolve(output, 'server/wrangler.json'), JSON.stringify({ name: 'qinghe-crop-monitor', main: 'index.js', compatibility_date: '2026-11-12', compatibility_flags: ['nodejs_compat'], d1_databases: [{ binding: 'DB', database_name: 'qinghe-crop-monitor' }] }, null, 2) + '\n');
saveReleaseInputs();
console.log(`Built Worker with original Harness modules, D1 adapter, and ${paths.size} embedded frontend assets.`);
