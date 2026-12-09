import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, History, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { cropApi, type HarnessResult, type RunDetail, type RunSummary } from './api';
import type { CropKey } from './model';

const labels: Record<string, string> = {
  queued: '任务入队',
  context: '读取上下文',
  snapshot: '冻结输入快照',
  routing: '选择分析路径',
  tools: '汇集数据依据',
  generating: '生成建议',
  validating: '校验结果',
  succeeded: '保存分析结果',
  failed: '分析失败',
  needs_data: '等待数据',
  simulation_applied: '记录模拟处理',
  crop_applied: '记录模拟处理',
  candidate_fallback: '模型回退',
  fallback_validating: '校验规则结果',
};
const kinds: Record<string, string> = {
  crop_monitor: '环境与养护分析',
  crop_assistant: '地块问答',
  crop_care: '养护处理',
};

const isOfflineDemo = () => typeof location !== 'undefined' && location.protocol === 'file:';

export function HarnessStatus({
  result,
  switching = false,
  onOpen,
}: {
  result: HarnessResult;
  switching?: boolean;
  onOpen: (id: string) => void;
}) {
  const offline = isOfflineDemo();
  return (
    <div className={`cm-harness-status${switching ? ' is-switching' : ''}`}>
      <span>
        <ShieldCheck size={16} />
        <strong>{switching ? '正在同步基地数据…' : offline ? '本地规则分析已完成' : '后台分析已完成'}</strong>
        <small>模拟数据 · 规则模式 · {result.stages.length} 个校验阶段</small>
      </span>
      <button className="cm-text-button" onClick={() => onOpen(result.runId)}>
        查看分析依据 <ChevronRight size={14} />
      </button>
    </div>
  );
}

export function HarnessHistory({
  crop,
  refreshKey,
  onOpen,
}: {
  crop: CropKey;
  refreshKey: string;
  onOpen: (id: string) => void;
}) {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const offline = isOfflineDemo();

  useEffect(() => {
    const c = new AbortController();
    setRuns([]);
    setError('');
    setLoading(true);
    cropApi<{ items: RunSummary[] }>(`/runs?crop=${crop}`, undefined, c.signal)
      .then(r => {
        if (!c.signal.aborted) {
          setRuns(r.items);
          setLoading(false);
        }
      })
      .catch(e => {
        if (!c.signal.aborted) {
          setError(e.message);
          setLoading(false);
        }
      });
    return () => c.abort();
  }, [crop, refreshKey]);

  return (
    <section className="cm-card cm-harness-history">
      <div className="cm-card-heading">
        <div>
          <h2>
            <History size={16} /> 分析记录
          </h2>
          <p>
            {offline
              ? '保存在当前浏览器本地 · 最近 20 次运行'
              : '后台保存输入依据、校验过程与结果 · 最近 20 次运行'}
          </p>
        </div>
        <span className="cm-inline-label">{offline ? '当前浏览器 · 离线演示' : '当前访客 · 当前作物'}</span>
      </div>
      {error ? (
        <p role="alert" className="cm-run-error">
          {error}
        </p>
      ) : (
        <div className="cm-run-list">
          {runs.map(r => (
            <button key={r.runId} onClick={() => onOpen(r.runId)}>
              <div>
                <strong>{kinds[r.kind] || r.kind}</strong>
                <p>{r.summary || '查看本次分析过程'}</p>
                <small>
                  {new Date(r.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })} ·{' '}
                  {r.status === 'succeeded' ? '已完成' : r.status === 'failed' ? '未完成' : r.status} · 规则模式
                </small>
              </div>
              <ChevronRight size={16} />
            </button>
          ))}
          {!runs.length && (
            <p className="cm-run-error">{loading ? '正在读取分析记录…' : '当前作物还没有运行记录。'}</p>
          )}
        </div>
      )}
    </section>
  );
}

export function HarnessDetail({ runId, onClose }: { runId: string; onClose: () => void }) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const offline = isOfflineDemo();

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();
    return () => previous?.focus();
  }, []);

  useEffect(() => {
    const c = new AbortController();
    setDetail(null);
    setError('');
    cropApi<RunDetail>(`/runs/${encodeURIComponent(runId)}`, undefined, c.signal)
      .then(setDetail)
      .catch(e => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [runId, retry]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <div className="cm-modal-layer" onClick={onClose}>
      <section
        className="cm-drawer cm-run-detail"
        role="dialog"
        aria-modal="true"
        aria-label="分析依据"
        onClick={e => e.stopPropagation()}
      >
        <header>
          <h2>分析依据</h2>
          <button ref={closeBtnRef} className="cm-icon-button" aria-label="关闭分析依据" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="cm-info">
          <span className="cm-inline-label">
            {offline ? 'Harness · 浏览器本地运行（离线演示）' : 'Harness · 服务端运行'}
          </span>
          <h3>一次建议，有迹可循</h3>
          <p>基于模拟观测，通过规则分析和结果校验生成。本版本未调用大模型。</p>
          <dl>
            <dt>运行编号</dt>
            <dd>{runId}</dd>
            <dt>状态</dt>
            <dd>
              {detail ? (detail.run.status === 'succeeded' ? '已完成并保存' : detail.run.status) : error ? '读取失败' : '读取中…'}
            </dd>
          </dl>
          {error ? (
            <div role="alert">
              <p>{error}</p>
              <button className="cm-button cm-button-white" onClick={() => setRetry(x => x + 1)}>
                <RefreshCw size={14} />
                重新读取
              </button>
            </div>
          ) : detail ? (
            <>
              <ol className="cm-run-stages">
                {detail.events.map(e => (
                  <li key={e.seq}>
                    <Check size={14} />
                    <div>
                      <strong>{labels[e.stage] || e.stage}</strong>
                      <small>{new Date(e.at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</small>
                      {e.stage === 'snapshot' && (
                        <p className="cm-hash">快照摘要：{String((e.data as { contentHash?: string })?.contentHash || '已冻结')}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
              <details>
                <summary>查看输入与校验明细</summary>
                <pre>{JSON.stringify(detail, null, 2)}</pre>
              </details>
            </>
          ) : (
            <p>正在读取分析记录…</p>
          )}
        </div>
      </section>
    </div>
  );
}
