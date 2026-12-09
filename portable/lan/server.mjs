import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import site from './site-worker.mjs';
import { readFieldAccess } from './field-access.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const localV4 = address => isIPv4(address) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/.test(address);
const localPeer = address => address === '127.0.0.1' || localV4(address);
const interfaces = Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
  (entries ?? []).filter(item => !item.internal && item.family === 'IPv4' && localV4(item.address))
    .map(item => ({ name, address: item.address })));
const physical = interfaces.filter(item =>
  !/^(?:utun|tun|tap|wg|vpn|awdl|llw|docker|br-|bridge|veth|vmnet|vbox|tailscale|zerotier|wsl|vethernet)/i.test(item.name));
const wifi = physical.find(item => /^(?:en0$|wl|wi-?fi|wlan|无线)/i.test(item.name));
const host = process.env.HOST || wifi?.address || physical[0]?.address || '127.0.0.1';
if (host !== '127.0.0.1' && !interfaces.some(item => item.address === host)) {
  throw new Error('HOST 只接受本机的局域网 IPv4 地址或 127.0.0.1。');
}
const port = Number(process.env.PORT || 4328);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT 应为 1024 至 65535 的整数。');
const cert = process.env.FIELD_TLS_CERT, key = process.env.FIELD_TLS_KEY;
if (Boolean(cert) !== Boolean(key)) throw new Error('现场 HTTPS 需要同时设置 FIELD_TLS_CERT 和 FIELD_TLS_KEY。');
const tls = cert ? { cert: readFileSync(cert), key: readFileSync(key) } : null;
const origin = `${tls ? 'https' : 'http'}://${host}:${port}`;
const publicEntry = process.env.FIELD_PUBLIC_ORIGIN ? new URL(process.env.FIELD_PUBLIC_ORIGIN) : null;
if (publicEntry && (publicEntry.protocol !== 'https:' || publicEntry.username || publicEntry.password ||
    publicEntry.pathname !== '/' || publicEntry.search || publicEntry.hash)) {
  throw new Error('FIELD_PUBLIC_ORIGIN 需要填写现场 HTTPS 入口的源地址。');
}
const acceptedHosts = new Set([`${host}:${port}`, `127.0.0.1:${port}`, `localhost:${port}`]);
if (publicEntry) acceptedHosts.add(publicEntry.host);

// Mobile browsers restrict randomUUID() on plain HTTP but still provide cryptographic random bytes.
const uuidCompatibility = `<script>
if (window.crypto && !crypto.randomUUID && crypto.getRandomValues) {
  Object.defineProperty(crypto, 'randomUUID', {value: function () {
    var bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    var s = Array.from(bytes, function (n) { return n.toString(16).padStart(2, '0'); }).join('');
    return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
  }});
}
</script>`;

const dataDir = process.env.DEMO_DATA_DIR ? resolve(process.env.DEMO_DATA_DIR) : join(here, '.data');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(join(dataDir, 'crop-sessions.sqlite'));
db.exec('PRAGMA busy_timeout = 3000');
db.exec('BEGIN IMMEDIATE');
try {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'crop_sessions'").get()) {
    db.exec(readFileSync(join(here, 'schema.sql'), 'utf8'));
  }
  db.exec(readFileSync(join(here, 'field-schema.sql'), 'utf8'));
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  db.close();
  throw error;
}

function query(sql, params = []) {
  return {
    bind: (...values) => query(sql, values),
    first: () => db.prepare(sql).get(...params) ?? null,
    all: () => ({ results: db.prepare(sql).all(...params) }),
    run: () => ({ meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
  };
}
const access = readFieldAccess(dataDir);
const env = { DB: { prepare: query }, FIELD_READ_TOKEN: access.FIELD_READ_TOKEN,
  FIELD_WRITE_TOKEN: access.FIELD_WRITE_TOKEN, FIELD_INGEST_TOKEN: access.FIELD_INGEST_TOKEN,
  FIELD_NOTIFICATION_WEBHOOK_URL:access.FIELD_NOTIFICATION_WEBHOOK_URL, FIELD_NOTIFICATION_WEBHOOKS_JSON:access.FIELD_NOTIFICATION_WEBHOOKS_JSON };
const notificationJobs = new Set();
const execution = {waitUntil(job){notificationJobs.add(job);job.finally(()=>notificationJobs.delete(job));}};

async function readSmallBody(request, maxBodyBytes) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function handleRequest(req, res) {
  const sendError = (code, message) => {
    req.resume();
    res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end(message);
  };
  try {
    if (!localPeer(req.socket.remoteAddress) || !acceptedHosts.has(req.headers.host)) {
      return sendError(403, '请使用启动窗口显示的本机地址。');
    }
    if (!req.url?.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) {
      return sendError(400, '请求路径无效。');
    }
    if (!['GET', 'POST', 'HEAD'].includes(req.method)) return sendError(405, '不支持此请求方法。');
    const isField = req.url.startsWith('/api/field/');
    const loopback = req.socket.remoteAddress === '127.0.0.1';
    if (isField && !req.socket.encrypted && !loopback && req.url !== '/api/field/status') {
      return sendError(403, '手机现场入口需要 HTTPS。');
    }
    const headers = new Headers();
    for (const key of ['origin', 'content-type', 'content-length', 'x-crop-session', ...(isField ? ['authorization'] : [])]) {
      if (typeof req.headers[key] === 'string') headers.set(key, req.headers[key]);
    }
    let body;
    if (req.method === 'POST') {
      const maxBodyBytes = isField ? 65536 : 8192;
      if (Number(req.headers['content-length']) > maxBodyBytes) return sendError(413, '请求内容过长。');
      body = await readSmallBody(req, maxBodyBytes);
      if (!body) return sendError(413, '请求内容过长。');
    }
    const viaProxy = loopback && publicEntry && (req.headers.host === publicEntry.host || req.headers.origin === publicEntry.origin);
    const requestOrigin = viaProxy ? publicEntry.origin : `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;
    const request = new Request(new URL(req.url, requestOrigin), { method: req.method, headers, body });
    const response = await site.fetch(request, env, execution);
    let content;
    if (req.method !== 'HEAD') {
      content = response.headers.get('content-type')?.startsWith('text/html')
        ? (await response.text()).replace('<head>', '<head>' + uuidCompatibility)
        : Buffer.from(await response.arrayBuffer());
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(content);
  } catch (error) {
    console.error('演示请求失败：', error.code ?? error.name);
    if (!res.headersSent) sendError(500, '暂时无法处理该请求。');
    else res.end();
  }
}

const server = tls ? createTlsServer(tls, handleRequest) : createServer(handleRequest);
// Keep the local importer reachable when the phone listener is bound to the Wi-Fi address.
const localServer = host === '127.0.0.1' ? null : createServer(handleRequest);
localServer?.on('error', error => console.error('本机导入入口启动失败：', error.message));

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已占用。可以设置 PORT 后再启动。` : `启动失败：${error.message}`);
  db.close();
  process.exitCode = 1;
});
server.listen(port, host, async () => {
  localServer?.listen(port, '127.0.0.1');
  if (host === '127.0.0.1') console.log('当前仅供本机浏览。需要手机访问时，请让电脑连接 Wi-Fi 后重新启动。');
  else console.log('手机和电脑连接同一 Wi-Fi，然后用手机浏览器打开以下地址：');
  const entry = publicEntry?.origin || origin;
  const phoneEntry = entry + (access.FIELD_READ_TOKEN && (publicEntry || tls) ? '/#field' : '/#demo');
  console.log(phoneEntry);
  if (access.FIELD_READ_TOKEN) {
    if (publicEntry || tls || host === '127.0.0.1') console.log('现场监测：' + entry + '/#field');
    if (!publicEntry && !tls) console.log('手机现场访问需使用可信 HTTPS 入口。电脑可使用 http://127.0.0.1:' + port + '/#field。');
  }
  if ((publicEntry || host !== '127.0.0.1') && process.stdout.isTTY) {
    try {
      const { showQr } = await import('./show-qr.cjs');
      showQr(phoneEntry);
    } catch { /* The printed URL also works without a QR renderer. */ }
  }
  console.log('请保持此窗口打开。按 Ctrl+C 停止。');
});
const stop = async () => {
  await Promise.all([server,localServer].filter(listener => listener?.listening).map(listener => new Promise(done => listener.close(done))));
  await Promise.allSettled([...notificationJobs]);
  db.close();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
