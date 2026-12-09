import { CropMemoryStore } from './crop-memory-store.js';
import { CropService, createCropRuntime, createCropState } from './crop-service.js';
import { AppError, invariant } from './errors.js';
import { digest } from './util.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_DOCUMENT_BYTES = 1_800_000;
const commonHeaders = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: commonHeaders });

/** Only the isolated simulation API is exposed. No original administrative,
 * model-control, business-data, filesystem, or device endpoints are routed. */
export async function handleCropRequest(request, env, { clock = () => new Date(), runtimeFactory = createCropRuntime } = {}) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/crops/')) return null;
  let runtime, store, initialState, initialHarnessHash, document, sessionKey, version, commitAttempted = false;
  const commit = async state => {
    commitAttempted = true;
    const now = clock().toISOString();
    const serialized = JSON.stringify({ state, harness: store.exportDocument() });
    invariant(new TextEncoder().encode(serialized).length <= MAX_DOCUMENT_BYTES, 'SESSION_LIMIT', '本次演示会话的运行记录已达到容量上限，请新建浏览器会话继续', 429);
    // A whole-session compare-and-swap keeps state, immutable input snapshots,
    // run events, and idempotent responses in the same committed revision.
    const write = version === 0
      ? await env.DB.prepare('INSERT INTO crop_sessions (id, version, body, updated_at) VALUES (?, 1, ?, ?) ON CONFLICT(id) DO NOTHING').bind(sessionKey, serialized, now).run()
      : await env.DB.prepare('UPDATE crop_sessions SET version = version + 1, body = ?, updated_at = ? WHERE id = ? AND version = ?').bind(serialized, now, sessionKey, version).run();
    invariant(write.meta?.changes === 1, 'SESSION_CONFLICT', '另一项操作已更新数据，请刷新后重试；本次操作未保存', 409);
  };
  try {
    invariant(request.method === 'GET' || request.method === 'POST', 'METHOD_NOT_ALLOWED', '不支持此请求方法', 405);
    const origin = request.headers.get('origin');
    invariant(!origin || origin === url.origin, 'ORIGIN_DENIED', '仅允许当前演示站点发起请求', 403);
    invariant(env.DB?.prepare, 'STORAGE_UNAVAILABLE', '后台存储暂不可用，请稍后重试', 503);
    if (url.pathname === '/api/crops/health' && request.method === 'GET') {
      await env.DB.prepare('SELECT version FROM crop_sessions LIMIT 1').first();
      return json({ ok: true, runtime: 'HarnessRuntime', capability: 'crop-monitor-v1', dataMode: 'demo', generatorMode: 'demo_rules', storage: 'D1' });
    }
    const session = request.headers.get('X-Crop-Session');
    invariant(typeof session === 'string' && UUID_V4.test(session), 'INVALID_SESSION', '请刷新页面以建立演示会话', 400);
    sessionKey = digest({ namespace: 'qinghe-crop-session-v1', token: session.toLowerCase() });
    const stored = await env.DB.prepare('SELECT version, body FROM crop_sessions WHERE id = ?').bind(sessionKey).first();
    version = stored?.version ?? 0;
    document = stored ? JSON.parse(stored.body) : { state: createCropState(), harness: {} };
    initialState = structuredClone(document.state);
    store = new CropMemoryStore(document.harness);
    initialHarnessHash = digest(store.exportDocument());
    runtime = runtimeFactory(store, clock);
    runtime.start();
    const service = new CropService({ store, runtime, state: document.state, sessionKey, clock });
    let body = {};
    if (request.method === 'POST') {
      invariant((request.headers.get('content-type') ?? '').includes('application/json'), 'CONTENT_TYPE', '请求必须使用 JSON', 415);
      invariant(Number(request.headers.get('content-length') ?? 0) <= 8192, 'BODY_TOO_LARGE', '请求内容过长', 413);
      const raw = await request.text();
      invariant(new TextEncoder().encode(raw).length <= 8192, 'BODY_TOO_LARGE', '请求内容过长', 413);
      try { body = JSON.parse(raw); } catch { throw new AppError('INVALID_JSON', '请求内容不是有效 JSON'); }
      invariant(body && typeof body === 'object' && !Array.isArray(body), 'INVALID_BODY', '请求必须为 JSON 对象');
    }
    const query = Object.fromEntries(url.searchParams);
    let response, changes = false;
    if (url.pathname === '/api/crops/snapshot' && request.method === 'GET') {
      response = await service.snapshot(query); changes = true;
    } else if (url.pathname === '/api/crops/care' && request.method === 'POST') {
      response = await service.care(body); changes = true;
    } else if (url.pathname === '/api/crops/reset' && request.method === 'POST') {
      response = await service.reset(body); changes = true;
    } else if (url.pathname === '/api/crops/assistant' && request.method === 'POST') {
      response = await service.assistant(body); changes = true;
    } else if (url.pathname === '/api/crops/tasks' && request.method === 'POST') {
      response = await service.createTask(body); changes = true;
    } else if (/^\/api\/crops\/tasks\/[^/]+\/(assign|start|submit|review)$/.test(url.pathname) && request.method === 'POST') {
      const parts = url.pathname.split('/');
      response = await service.taskAction(decodeURIComponent(parts[4]), parts[5], body); changes = true;
    } else if (url.pathname === '/api/crops/runs' && request.method === 'GET') {
      response = service.runs(query);
    } else if (url.pathname.startsWith('/api/crops/runs/') && request.method === 'GET') {
      const runId = decodeURIComponent(url.pathname.slice('/api/crops/runs/'.length));
      invariant(/^run-[0-9a-f-]{36}$/.test(runId), 'INVALID_RUN', '运行编号格式无效');
      response = service.run(runId);
    } else { throw new AppError('NOT_FOUND', '未找到演示接口', 404); }
    await runtime.idle();
    if (changes) await commit(document.state);
    return json(response);
  } catch (error) {
    // Validation failures and needs_data are real Harness outcomes too. Save
    // their audit trail while restoring the pre-operation business state.
    // A failed CAS is never retried with a stale document.
    if (!commitAttempted && store && initialState) {
      try {
        await runtime?.idle();
        if (digest(store.exportDocument()) !== initialHarnessHash) await commit(initialState);
      } catch (persistenceError) { error = persistenceError; }
    }
    const known = error instanceof AppError;
    if (!known) console.error('Crop Worker request failed:', error?.code ?? error?.name ?? 'unknown');
    return json({ error: { code: known ? error.code : 'INTERNAL_ERROR',
      message: known ? error.message : '后台暂时无法处理请求，请稍后重试',
      ...(known && error.details ? { details: error.details } : {}) } }, known ? error.status : 500);
  } finally {
    if (runtime) await runtime.stop();
  }
}
