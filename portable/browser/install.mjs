import { handleCropRequest } from '../../crop-monitor-site/harness/crop-worker.js';
import { createBrowserStore } from './store.mjs';
import { randomUUID } from './crypto.mjs';

if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', { value: randomUUID });
// The crop model stores only structured JSON values.
if (!globalThis.structuredClone) globalThis.structuredClone = value =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));

let storage;
try { storage = globalThis.localStorage; } catch { /* Some file previews disable storage. */ }
function markVolatile() {
  const notice = document.getElementById('offline-storage-status');
  if (notice) notice.hidden = false;
}
const env = { DB: createBrowserStore({ storage, onVolatile: markVolatile }) };
const origin = 'https://qinghe-offline.invalid';
let pending = Promise.resolve();
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input.href, origin);
  if (url.origin !== origin || !url.pathname.startsWith('/api/crops/')) {
    throw new TypeError('此离线文件仅处理本地种植监测请求。');
  }
  const request = new Request(url.href, options);
  const run = () => {
    if (request.signal.aborted) throw new DOMException('Request aborted', 'AbortError');
    return handleCropRequest(request, env);
  };
  const result = pending.then(run);
  pending = result.catch(() => {});
  return result;
};
