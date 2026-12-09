import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectionToken, initializeFieldAccess, readFieldAccess } from './field-access.mjs';

const directory = process.env.DEMO_DATA_DIR ? resolve(process.env.DEMO_DATA_DIR) : join(dirname(fileURLToPath(import.meta.url)), '.data');
const [action, path, ...rest] = process.argv.slice(2);

async function run() {
  if (action === 'init') {
    const filename = initializeFieldAccess(directory);
    console.log('现场访问配置已生成于', filename, '\n重启服务后生效。查看使用 FIELD_READ_TOKEN，后台使用 FIELD_WRITE_TOKEN，采集网关使用 FIELD_INGEST_TOKEN。');
    return;
  }
  const allowRetire = action === 'farm' && rest.includes('--allow-retire');
  const unknownFlags = rest.filter(arg => !(action === 'farm' && arg === '--allow-retire'));
  if (!['farm','sample'].includes(action) || !path || unknownFlags.length) {
    throw new Error('用法：node lan/field-admin.mjs init | farm 档案.json [--allow-retire] | sample 上报.json');
  }
  // Import directly into the local service through its real HTTP ingestion endpoint.
  // Refuse to forward administrative credentials outside loopback or a TLS connection.
  const endpoint = new URL(process.env.FIELD_SERVER_URL || 'http://127.0.0.1:4328');
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      !(endpoint.protocol === 'https:' || (endpoint.protocol === 'http:' && ['127.0.0.1','[::1]','localhost'].includes(endpoint.hostname)))) {
    throw new Error('FIELD_SERVER_URL 需要 HTTPS 服务地址或本机回环地址。');
  }
  const access = readFieldAccess(directory);
  const token = action === 'sample' ? collectionToken(access) : access.FIELD_WRITE_TOKEN;
  if (!token) throw new Error(action === 'sample' ? '请设置现场采集口令。' : '登记基地需要后台管理口令。');
  const raw = readFileSync(path, 'utf8');
  const parsed = JSON.parse(raw);
  const body = allowRetire ? JSON.stringify({ ...parsed, allowRetirePlots: true }) : raw;
  const route = action === 'farm' ? 'farms' : 'samples';
  const response = await fetch(new URL('/api/field/' + route, endpoint), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(`上报失败（HTTP ${response.status}） ${payload?.error?.message || ''}`);
  }
  console.log(action === 'farm' ? '基地档案已保存。' : '现场上报已接收。');
}

run().catch(error => {
  console.error(error.code === 'EEXIST' ? '已有现场访问配置，现有口令继续有效。' : error.message);
  process.exitCode = 1;
});
