import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,readFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {test} from 'node:test';

const portable = fileURLToPath(new URL('../',import.meta.url));
const fixture = mkdtempSync(join(tmpdir(),'qinghe-package-check-'));
const site = join(fixture,'crop-monitor-site');
const pack = join(fixture,'crop-monitor-portable');
const master = join(fixture,'phase2-fusion-main');
function put(path, content) { mkdirSync(dirname(path),{recursive:true}); writeFileSync(path,content); }
function copy(from,to) {mkdirSync(dirname(to),{recursive:true});copyFileSync(from,to);}
const schema = 'CREATE TABLE field_items (id INTEGER PRIMARY KEY, value TEXT);';
const built = join(site,'dist/server/index.js');
const worker = join(pack,'lan/site-worker.mjs');
const html = join(pack,'dist/青禾种植监测-手机离线演示.html');
const interpreters = process.platform === 'win32'
  ? [['py','-3'],['python3'],['python']] : [['python3'],['python']];
const interpreter = interpreters.find(([bin,...args]) =>
  spawnSync(bin,[...args,'-c','import sys; sys.exit(sys.version_info.major != 3)']).status === 0);
assert.ok(interpreter,'The release gate requires Python 3.');
function python(source,...args) {
  const [bin,...flags] = interpreter;
  return execFileSync(bin,[...flags,'-B','-X','utf8','-c',source,...args],{cwd:join(portable,'scripts'),encoding:'utf8',stdio:'pipe'});
}
function check() {
  python('from package_integrity import check_release; from pathlib import Path; import sys; check_release(Path(sys.argv[1]))',pack);
}
function rejectsChange(path, delta, matcher) {
  const original = readFileSync(path);
  try { writeFileSync(path,delta); assert.throws(check,matcher); }
  finally {writeFileSync(path,original);}
}
for (const name of ['field-monitor.js','crop-worker.js']) put(join(master,'backend/src',name),'export const value=1;');
put(join(master,'frontend/src/crop-monitor/App.tsx'),'export default 1;');
put(join(site,'src/App.tsx'),'export default 1;');
put(join(site,'src/vite-env.d.ts'),'// Vite');
put(join(master,'backend/src/field-schema.sql'),schema);
put(join(pack,'lan/field-schema.sql'),schema);
for (const base of [join(site,'drizzle'),join(site,'dist/drizzle')]) {
  put(join(base,'meta/_journal.json'),JSON.stringify({entries:[{idx:0,tag:'0000_field_items'}]}));
  put(join(base,'0000_field_items.sql'),schema);
}
for (const file of ['index.html','web-build/index.html','vite.config.ts','package-lock.json','package.json',
  '.openai/hosting.json','scripts/build-harness.mjs','worker/index.js','field-public/field.webmanifest']) put(join(site,file),'{}');
for (const name of ['sync-harness.mjs','release-inputs.mjs']) copy(join(portable,'../crop-monitor-site/scripts',name),join(site,'scripts',name));
execFileSync(process.execPath,[join(site,'scripts/sync-harness.mjs')]);
put(worker,'example Worker'); put(built,'example Worker');
const release = await import(pathToFileURL(join(site,'scripts/release-inputs.mjs')).href);
const vite = release.frontendReceiptPlugin();
vite.configResolved({root:site});
vite.buildStart();
vite.writeBundle();
release.saveReleaseInputs();
put(join(pack,'scripts/build-offline.mjs'),"import {writeFileSync} from 'node:fs';writeFileSync(process.argv[2],'latest offline');");
put(html,'latest offline');

test('release gate accepts an identical frontend, ordered migration, transitive Harness, Worker and rebuilt HTML',check);
test('release gate rejects divergent frontend and any unjournalled SQLite structure change',() => {
  rejectsChange(join(site,'src/App.tsx'),'other source',/前端文件清单不一致|文件内容不一致/);
  rejectsChange(join(pack,'lan/field-schema.sql'),schema+'-- stale',/文件内容不一致/);
  rejectsChange(join(site,'drizzle/0000_field_items.sql'),schema+'CREATE INDEX other ON field_items(value);',/结构不一致/);
  rejectsChange(join(site,'drizzle/meta/_journal.json'),'{"entries":[]}',/journal/);
});
test('release gate rejects corrupt Harness modules or manifest, stale Worker, and stale offline HTML',() => {
  rejectsChange(join(site,'harness/field-monitor.js'),'stale backend',/Harness 同步校验失败/);
  rejectsChange(join(site,'harness/SOURCE_MANIFEST.json'),'{}',/Harness 同步校验失败/);
  rejectsChange(worker,'old Worker',/文件内容不一致/);
  rejectsChange(html,'old offline',/文件内容不一致/);
});
test('equal frontend copies updated after build still require a new production build',() => {
  const source = join(master,'frontend/src/crop-monitor/App.tsx');
  const original = readFileSync(source);
  try {
    writeFileSync(source,'new frontend');
    const mirror = join(site,'src/App.tsx');
    writeFileSync(mirror,'new frontend');
    try {
      assert.throws(check,/重新构建/);
      assert.throws(() => release.saveReleaseInputs(),/Vite 构建记录不符/);
    } finally { writeFileSync(mirror,original); }
  } finally {writeFileSync(source,original);}
});

test('the built migration directory cannot contain an extra script outside the current journal',() => {
  const extra = join(site,'dist/drizzle/0006_old.sql');
  put(extra,'CREATE TABLE field_unused (id INTEGER);');
  try { assert.throws(check,/站点构建迁移文件清单不一致/); }
  finally { unlinkSync(extra); }
});

test('only approved QR modules and their license are selected for the ZIP',() => {
  const debug = 'lan/vendor/QRCode/debug.js';
  const credentials = 'lan/vendor/local/receiver.js';
  put(join(pack,debug),'local debugging');
  put(join(pack,credentials),'machine-specific configuration');
  const list = JSON.parse(python(
    "import runpy,json,sys; from pathlib import Path; print(json.dumps(list(runpy.run_path('package-mobile.py')['package_inputs'](Path(sys.argv[1])))))",pack));
  for (const required of ['lan/vendor/QRCode/index.js','lan/vendor/QRCode/QRUtil.js','lan/vendor/qrcode-terminal-LICENSE']) assert.ok(list.includes(required),required);
  assert.ok(!list.includes(debug) && !list.includes(credentials));
});

test('changed UI output and a source edit during Vite compilation both invalidate the frontend receipt',() => {
  rejectsChange(join(site,'web-build/index.html'),'changed output',/Vite 构建记录不符/);
  const src = join(site,'src/App.tsx'), before = readFileSync(src);
  vite.buildStart();
  try {
    writeFileSync(src,'changed while compiling');
    assert.throws(() => vite.writeBundle(),/Vite 构建期间发生变化/);
  } finally { writeFileSync(src,before); }
  check();
});
