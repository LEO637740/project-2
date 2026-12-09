import { randomUUID } from 'node:crypto';
import { digest } from './util.js';
import { invariant } from './errors.js';

const copy = value => value == null ? value : structuredClone(value);

/**
 * Synchronous Harness Store adapter for one anonymous crop-demo session.
 * The Worker loads and commits this document using D1 optimistic concurrency.
 * Runtime orchestration, validation and generation remain in HarnessRuntime.
 */
export class CropMemoryStore {
  constructor(document = {}) {
    invariant(!document.schemaVersion || document.schemaVersion === 1, 'STORE_VERSION', '运行记录版本不兼容', 500);
    this.runs = new Map((document.runs ?? []).map(run => [run.runId, copy(run)]));
    this.contexts = new Map((document.contexts ?? []).map(row => [row.key, copy(row)]));
    this.targets = new Map((document.targets ?? []).map(row => [row.id, row.hash]));
    this.runContexts = new Map((document.runContexts ?? []).map(row => [row.runId, copy(row.context)]));
    this.strategies = new Map((document.strategies ?? []).map(row => [row.strategyId, copy(row)]));
    this.revisionCounters = new Map(document.revisionCounters ?? []);
    for (const strategy of this.strategies.values()) {
      const key = JSON.stringify([strategy.siteId, strategy.kind, strategy.targetSnapshotId]);
      this.revisionCounters.set(key, Math.max(this.revisionCounters.get(key) ?? 0, strategy.revision));
    }
    this.eventRows = copy(document.events ?? []);
    this.nextSequence = Math.max(0, ...this.eventRows.map(row => row.seq)) + 1;
  }

  exportDocument() {
    // D1 documents have a bounded size. The demo explicitly retains the most
    // recent 20 completed traces; business activities and used request IDs are
    // retained separately by CropService, so trimming traces cannot replay care.
    const allRuns = [...this.runs.values()];
    const terminal = allRuns.filter(run => !['queued', 'running'].includes(run.status)).slice(-20);
    const keepIds = new Set([...terminal, ...allRuns.filter(run => ['queued', 'running'].includes(run.status))].map(run => run.runId));
    const runs = allRuns.filter(run => keepIds.has(run.runId));
    const contexts = new Set(runs.map(run => JSON.stringify([run.request.inputSnapshot.snapshotId, run.request.inputSnapshot.version])));
    const targets = new Set(runs.map(run => run.request.targetSnapshotId));
    return copy({ schemaVersion: 1, runs, contexts: [...this.contexts.values()].filter(row => contexts.has(row.key)),
      targets: [...this.targets].filter(([id]) => targets.has(id)).map(([id, hash]) => ({ id, hash })),
      runContexts: [...this.runContexts].filter(([runId]) => keepIds.has(runId)).map(([runId, context]) => ({ runId, context })),
      strategies: [...this.strategies.values()].filter(row => keepIds.has(row.runId)), revisionCounters: [...this.revisionCounters],
      events: this.eventRows.filter(row => keepIds.has(row.runId)) });
  }

  saveContext(context) {
    const target = context.targetSnapshot;
    const targetHash = digest({ siteId: target.siteId, treeIds: [...target.treeIds].sort() });
    const bound = this.targets.get(target.targetSnapshotId);
    invariant(!bound || bound === targetHash, 'TARGET_SNAPSHOT_CONFLICT', '目标快照编号已绑定其他地块，必须创建新目标快照', 409);
    const key = JSON.stringify([context.snapshotId, context.version]);
    const hash = digest(context), previous = this.contexts.get(key);
    invariant(!previous || previous.hash === hash, 'IMMUTABLE_SNAPSHOT_CONFLICT', '同一快照版本的内容发生变化，必须创建新版本', 409);
    if (!previous) this.contexts.set(key, { key, hash, context: copy(context) });
    this.targets.set(target.targetSnapshotId, targetHash);
    return copy(context);
  }
  getContext(id, version) { return copy(this.contexts.get(JSON.stringify([id, version]))?.context ?? null); }
  saveRunContext(runId, context) { this.runContexts.set(runId, copy(context)); }
  getRunContext(runId) { return copy(this.runContexts.get(runId) ?? null); }

  getRunByRequestId(requestId) {
    const run = [...this.runs.values()].find(item => item.requestId === requestId);
    return run ? this.getRun(run.runId) : null;
  }
  submit(request, now, automatic) {
    invariant(!automatic, 'AUTOMATIC_DISABLED', '公开演示不启用自动模型调度', 403);
    const previous = this.getRunByRequestId(request.requestId);
    if (previous) {
      invariant(digest(previous.request) === digest(request), 'IDEMPOTENCY_CONFLICT', 'requestId 已用于不同请求；重试须保持内容一致', 409);
      return { run: previous, created: false };
    }
    invariant(this.pending().length < 100, 'QUEUE_FULL', '待处理队列已满，请稍后重试', 429);
    const run = { runId: `run-${randomUUID()}`, requestId: request.requestId, request: copy(request),
      status: 'queued', stage: 'queued', createdAt: now, updatedAt: now, attempt: 1, result: null };
    this.runs.set(run.runId, run);
    this.event(run.runId, 'queued', now, { kind: request.kind });
    return { run: this.getRun(run.runId), created: true };
  }
  getRun(id) {
    const run = copy(this.runs.get(id) ?? null);
    if (run?.result?.strategy) this.applyQualityReview(run.result.strategy);
    return run;
  }
  listRuns({ limit = 20, cursor, kind, dataMode, generatorMode, siteId } = {}) {
    let rows = [...this.runs.values()].map((run, index) => ({ run, index: index + 1 })).reverse();
    rows = rows.filter(({run, index}) => (!cursor || index < Number(cursor)) && (!kind || run.request.kind === kind)
      && (!siteId || run.request.siteId === siteId)
      && (!generatorMode || (run.request.generatorMode ?? 'configured') === generatorMode)
      && (!dataMode || (this.getRunContext(run.runId)?.dataPolicy?.mode ?? 'demo') === dataMode));
    const page = rows.slice(0, limit);
    return { items: page.map(({run}) => this.getRun(run.runId)), nextCursor: rows.length > limit ? String(page.at(-1).index) : null };
  }
  pending() { return [...this.runs.values()].filter(run => run.status === 'queued').map(run => run.runId); }
  recover(now) {
    for (const run of this.runs.values()) if (run.status === 'running') {
      Object.assign(run, { status: 'queued', stage: 'recovered', updatedAt: now, attempt: run.attempt + 1 });
      this.event(run.runId, 'recovered', now, { reason: '从已保存的输入重新运行；未调用设备' });
    }
  }
  start(id, now) {
    const run = this.runs.get(id);
    if (!run || run.status !== 'queued') return false;
    Object.assign(run, { status: 'running', stage: 'context', updatedAt: now });
    return true;
  }
  stage(id, stage, now, data = {}) {
    const run = this.runs.get(id);
    invariant(run, 'RUN_NOT_FOUND', '运行不存在', 404);
    Object.assign(run, { stage, updatedAt: now });
    this.event(id, stage, now, data);
  }
  event(runId, stage, at, data) { this.eventRows.push({ seq: this.nextSequence++, runId, stage, at, data: copy(data) }); }
  events(runId, after = 0) { return copy(this.eventRows.filter(row => row.runId === runId && row.seq > after).slice(0, 200)); }
  applyQualityReview(strategy) {
    const reviews = this.eventRows.filter(row => row.runId === strategy.runId && row.stage === 'quality_review');
    strategy.qualityReview = { status: reviews.length ? 'withdrawn' : 'pending', reviewRequired: true,
      reviewedAt: reviews.at(-1)?.at ?? null, notes: reviews.map(row => String(row.data.reason ?? '策略内容需复核，请勿采用')) };
    return strategy;
  }
  finish(id, result) {
    const run = this.runs.get(id);
    invariant(run, 'RUN_NOT_FOUND', '运行不存在', 404);
    if (result.status === 'succeeded') {
      const strategy = result.strategy;
      const revisionKey = JSON.stringify([strategy.siteId, strategy.kind, strategy.targetSnapshotId]);
      strategy.revision = (this.revisionCounters.get(revisionKey) ?? 0) + 1;
      this.revisionCounters.set(revisionKey, strategy.revision);
      this.applyQualityReview(strategy);
      this.strategies.set(strategy.strategyId, copy(strategy));
    }
    Object.assign(run, { status: result.status, stage: result.status, updatedAt: result.updatedAt, result: copy(result) });
    this.event(id, result.status, result.updatedAt, { ...(result.strategy ? { strategyId: result.strategy.strategyId } : {}), ...(result.error ? { code: result.error.code } : {}) });
    return copy(result);
  }
  retry(id, now) {
    const run = this.runs.get(id);
    invariant(run, 'RUN_NOT_FOUND', '运行不存在', 404);
    if (run.status === 'queued' || run.status === 'running') return this.getRun(id);
    invariant(run.status === 'failed' && run.result?.error?.retryable, 'RETRY_NOT_ALLOWED', '当前运行不支持原地重试', 409);
    invariant(run.attempt < 3, 'RETRY_LIMIT', '已达到 3 次尝试上限', 409);
    this.event(id, 'retry_requested', now, { previousResult: run.result, previousAttempt: run.attempt });
    Object.assign(run, { status: 'queued', stage: 'queued', updatedAt: now, result: null, attempt: run.attempt + 1 });
    return this.getRun(id);
  }
  getStrategy(id) { const strategy = copy(this.strategies.get(id) ?? null); return strategy ? this.applyQualityReview(strategy) : null; }
  assertModelEnabled() { invariant(false, 'LLM_NOT_CONFIGURED', '公开演示仅启用 Harness 规则模式', 403); }
  reserveAutomaticRequest() { invariant(false, 'AUTOMATIC_DISABLED', '公开演示不调用付费模型', 403); }
  close() {}
}
