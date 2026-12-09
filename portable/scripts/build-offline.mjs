import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cropConfigs } from '../../crop-monitor-site/harness/crop-model.js';

const portable = fileURLToPath(new URL('../', import.meta.url));
const site = resolve(portable, '../crop-monitor-site');
const web = resolve(site, 'web-build');
const output = resolve(process.argv[2] || resolve(portable, 'dist/青禾种植监测-手机离线演示.html'));
const resolveFromSite = createRequire(resolve(site, 'package.json'));
const { rolldown } = await import(pathToFileURL(resolveFromSite.resolve('rolldown')).href);
const bundle = await rolldown({
  input: resolve(portable, 'browser/install.mjs'), platform: 'browser',
  plugins: [{
    name: 'local-harness-crypto',
    resolveId(id) { if (id === 'node:crypto') return resolve(portable, 'browser/crypto.mjs'); },
  }],
});
let backend;
try {
  const { output: chunks } = await bundle.generate({ format: 'iife', minify: true, codeSplitting: false });
  if (chunks.length !== 1 || chunks[0].type !== 'chunk' || chunks[0].imports.length) throw Error('The offline Harness must be self-contained.');
  backend = chunks[0].code;
} finally { await bundle.close(); }

const index = await readFile(resolve(web, 'index.html'), 'utf8');
const assetTags = [...index.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="(\/assets\/[\w.-]+\.(?:js|css))"[^>]*>(?:<\/script>)?/g)];
if (assetTags.length !== 2 || new Set(assetTags.map(tag => tag[1].split('.').pop())).size !== 2) throw Error('Expected the current production JS and CSS bundles.');
const assets = {};
for (const tag of assetTags) assets[tag[1].split('.').pop()] = await readFile(resolve(web, '.' + tag[1]), 'utf8');
if (/\bimport\s*\(|\bimport\.meta\b/.test(assets.js) || /@import\b|url\(\s*['"]?(?!data:)[^)'"\s]/i.test(assets.css)) {
  throw Error('A new frontend asset requires explicit packaging for offline use.');
}
const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const preview = cropConfigs.map(base => `<details><summary>${escape(base.baseName)} · ${escape(base.area)} 亩</summary>
  <p>${escape(base.location)} · 基地总面积 ${escape(base.area)} 亩</p><dl>${base.plots.map(plot =>
    `<dt>${escape(plot.id)} · ${escape(plot.name)}</dt><dd>${escape(plot.location)} · 模拟海拔 ${escape(plot.elevation)} 米 · 本地块面积 ${escape(plot.area)} 亩</dd>`).join('')}</dl></details>`).join('');
const staticRoot = `<section class="offline-overview" aria-label="离线档案预览"><h1>青禾 · 种植监测</h1>
  <p>离线地块档案 · 全部为模拟数据</p>${preview}
  <p>点击基地名称展开档案。体验监测和养护任务，请用支持本地 HTML 的浏览器打开。也可以在演示电脑所在的 Wi-Fi 中，打开电脑显示的手机链接。</p></section>`;
const previewStyle = `<style>
  .offline-overview{max-width:42rem;margin:2rem auto;padding:0 1rem;color:#204638;font:16px/1.6 system-ui,sans-serif}.offline-overview h1{font-size:1.6rem;margin:0}.offline-overview p{margin:.5rem 0 1rem}.offline-overview details{background:#f3f6ee;border:1px solid #dbe4d6;border-radius:.7rem;margin:.5rem 0;padding:.8rem}.offline-overview summary,.offline-overview dt{font-weight:600}.offline-overview dd{margin:0 0 .5rem}.offline-storage-note{position:fixed;top:0;left:0;right:0;z-index:200;background:#fcf0ce;color:#4c3d16;text-align:center;padding:3px;font:12px/1.4 system-ui,sans-serif;pointer-events:none}
</style>`;
const licenses = await Promise.all([
  readFile(resolve(portable, 'browser/vendor/noble-hashes-2.0.1/LICENSE'), 'utf8'),
  readFile(resolve(site, 'src/vendor/hls.js-1.7.4/LICENSE'), 'utf8'),
  ...['react', 'react-dom', 'scheduler', 'lucide-react'].map(name => readFile(resolve(site, 'node_modules', name, 'LICENSE'), 'utf8')),
]);
const escapeScript = js => js.replace(/<\/script/gi, '<\\/script');
const script = `<script>/*\n${licenses.join('\n\n')}\n*/\n${escapeScript(backend)}\n;(()=>{'use strict';\n${escapeScript(assets.js)}\n})();</script>`;
// A classic inline script works on file:// without module CORS or a service worker.
const html = index.replace(assetTags[0][0], '').replace(assetTags[1][0], '')
  .replace(/<link[^>]*rel="(?:manifest|apple-touch-icon)"[^>]*>/g,'')
  .replace('<head>', '<head>\n<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; connect-src \'none\'; media-src data: blob:; base-uri \'none\'">')
  .replace('</head>', () => '<style>' + assets.css + '</style>' + previewStyle + '</head>')
  .replace('<div id="root"></div>', () => '<div id="root">' + staticRoot + '</div><aside hidden role="status" id="offline-storage-status" class="offline-storage-note">浏览器存储受限，本次操作记录仅保留在当前页面。</aside>')
  .replace('</body>', () => script + '\n</body>');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, html, 'utf8');
console.log(output);
