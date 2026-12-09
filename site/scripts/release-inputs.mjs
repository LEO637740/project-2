// Bind Vite output to its frontend inputs, then bind the Worker to that output and its backend inputs.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const site = fileURLToPath(new URL('../', import.meta.url));
function hashInputs(root, files, directories = []) {
  const paths = [...files];
  function collect(directory) {
    for (const entry of readdirSync(join(root,directory), {withFileTypes:true})) {
      const path = directory + '/' + entry.name;
      if (entry.isDirectory()) collect(path);
      else if (entry.isFile()) paths.push(path);
      else throw Error('发布输入包含非普通文件 ' + path);
    }
  }
  for (const directory of directories) collect(directory);
  const hash = createHash('sha256');
  for (const path of paths.sort()) {
    const contentHash = createHash('sha256').update(readFileSync(join(root,path))).digest('hex');
    hash.update(path + '\0' + contentHash + '\n');
  }
  return hash.digest('hex');
}
function frontendSources(root) {
  const files = ['index.html','vite.config.ts','package.json','scripts/release-inputs.mjs'];
  for (const name of ['tsconfig.json','package-lock.json','node_modules/.package-lock.json']) {
    if (existsSync(join(root,name))) files.push(name);
  }
  return hashInputs(root,files,['src','field-public']);
}
function frontendOutput(root) {
  const files = ['web-build/index.html'];
  const html = readFileSync(join(root,files[0]),'utf8');
  for (const [,asset] of html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+)"/g)) files.push('web-build' + asset);
  return hashInputs(root,files);
}
function save(root,name,contents) {
  const path = join(root,'.sites-runtime',name);
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,contents + '\n');
}

export function frontendReceiptPlugin() {
  let root, sources;
  return {
    name:'qinghe-frontend-release-receipt', apply:'build',
    configResolved(config) { root = config.root; },
    buildStart() { sources = frontendSources(root); },
    writeBundle() {
      if (sources !== frontendSources(root)) throw Error('前端源码在 Vite 构建期间发生变化，请重新构建。');
      save(root,'frontend-inputs.sha256',sources + '\n' + frontendOutput(root));
    },
  };
}

export function checkFrontendBuild(root = site) {
  const path = join(root,'.sites-runtime/frontend-inputs.sha256');
  if (!existsSync(path) || readFileSync(path,'utf8').trim() !== frontendSources(root) + '\n' + frontendOutput(root)) {
    throw Error('前端源码或静态资源与 Vite 构建记录不符，请重新构建站点前端。');
  }
}

export function releaseInputs(root) {
  const backend = hashInputs(root,['.openai/hosting.json','scripts/build-harness.mjs','dist/server/index.js'],
    ['harness','worker','drizzle']);
  return createHash('sha256').update(frontendSources(root) + '\n' + frontendOutput(root) + '\n' + backend).digest('hex');
}
export function saveReleaseInputs() {
  checkFrontendBuild();
  save(site,'release-inputs.sha256',releaseInputs(site));
}
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  checkFrontendBuild();
  if (readFileSync(join(site,'.sites-runtime/release-inputs.sha256'),'utf8').trim() !== releaseInputs(site)) {
    throw Error('站点源码或构建产物已变化，请重新构建。');
  }
}
