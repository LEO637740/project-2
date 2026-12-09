import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CloudRain,
  Coffee,
  Droplets,
  Expand,
  History,
  LayoutDashboard,
  Leaf,
  Map,
  MapPin,
  Menu,
  MessageCircle,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sprout,
  Sun,
  Thermometer,
  TrendingUp,
  Video,
  Waves,
  X,
} from 'lucide-react';
import { cropOptions, scenarios, metricConfigs, type CropKey, type ScenarioKey, type MetricKey } from './model';
import { FarmMap, TrendChart, SimulatedCamera } from './Visuals';
import { useCropBackend } from './useCropBackend';
import { HarnessStatus, HarnessHistory, HarnessDetail } from './HarnessPanel';
import { CropToday } from './CropToday';
import { CropPlotDetail } from './CropPlotDetail';
import { CropTaskBoard, type CropTask, type CropTaskAction } from './CropTaskBoard';
import type { TodayItem } from './api';

type Page = 'overview' | 'plots' | 'monitor' | 'care' | 'video' | 'records';
type Saved = { crop: CropKey; scenario: ScenarioKey; selectedPlot: string };

const storageKey = 'qinghe-monitor-preferences-v2';
const initial: Saved = { crop: 'coffee', scenario: 'dry', selectedPlot: 'A' };
const cropShortNames: Record<CropKey, string> = {
  coffee: '咖啡',
  tea: '茶树',
  macadamia: '坚果',
};

const navs = [
  { id: 'overview', label: '基地概览', shortLabel: '概览', icon: LayoutDashboard },
  { id: 'plots', label: '地块管理', shortLabel: '地块', icon: Map },
  { id: 'monitor', label: '环境监测', shortLabel: '监测', icon: Waves },
  { id: 'care', label: '养护任务', shortLabel: '养护', icon: Sprout },
  { id: 'video', label: '视频监控', shortLabel: '监控', icon: Video },
  { id: 'records', label: '处理记录', shortLabel: '记录', icon: History },
] as const;

function readSaved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (
      v &&
      cropOptions.some(c => c.id === v.crop) &&
      scenarios.some(s => s.id === v.scenario) &&
      ['A', 'B', 'C', 'D'].includes(v.selectedPlot)
    ) {
      return v;
    }
  } catch {
    // Ignore storage errors
  }
  return initial;
}

const time = (v: Date | string) =>
  new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(v));

const statusClass = (status: string) =>
  status === 'dry' ? 'amber' : status === 'pest' ? 'red' : status === 'rain' ? 'blue' : 'green';

export function CropMonitorApp() {
  const [saved, setSaved] = useState<Saved>(readSaved);
  const { crop, scenario, selectedPlot } = saved;
  const backend = useCropBackend(crop, scenario);
  const contextKey = `${crop}:${scenario}`;
  const contextRef = useRef(contextKey);
  contextRef.current = contextKey;
  const askScopeKey = `${crop}:${scenario}:${selectedPlot}`;
  const askScopeRef = useRef(askScopeKey);
  askScopeRef.current = askScopeKey;
  const offlineMode = typeof location !== 'undefined' && location.protocol === 'file:';

  const [page, setPage] = useState<Page>('overview');
  const [metric, setMetric] = useState<MetricKey>('moisture');
  const [range, setRange] = useState<'24h' | '7d'>('24h');
  const [focusTaskId, setFocusTaskId] = useState<string>();
  const [focusTaskPlot, setFocusTaskPlot] = useState<string>();
  const [focusTaskKey, setFocusTaskKey] = useState(0);
  const [toast, setToast] = useState('');
  const [drawer, setDrawer] = useState<'notifications' | 'info' | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [assistant, setAssistant] = useState(false);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; text: string; runId?: string; plotLabel?: string }[]>([]);
  const [asking, setAsking] = useState(false);
  const switcherLocked = backend.mutating || asking || backend.refreshing;
  const askLock = useRef(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const detailAnchor = useRef<HTMLDivElement>(null);
  const assistantInputRef = useRef<HTMLInputElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const [detailRequest, setDetailRequest] = useState(0);
  const handledDetailRequest = useRef(0);
  const hasSnapshot = Boolean(backend.data);

  useEffect(() => {
    if (page !== 'plots' || !hasSnapshot || handledDetailRequest.current === detailRequest) return;
    const anchor = detailAnchor.current;
    if (!anchor) return;
    handledDetailRequest.current = detailRequest;
    anchor.focus({ preventScroll: true });
    anchor.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [page, detailRequest, hasSnapshot]);

  const assistantEnd = useRef<HTMLDivElement>(null);
  const selectPlot = (id: string) => setSaved(s => ({ ...s, selectedPlot: id }));
  const notify = (text: string) => setToast(text);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved));
    } catch {
      // Ignore storage errors
    }
  }, [saved]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 3200);
    return () => clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    assistantEnd.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [messages, assistant]);

  useEffect(() => {
    if (assistant) {
      const t = window.setTimeout(() => assistantInputRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [assistant]);

  useEffect(() => {
    if (!drawer) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    drawerCloseRef.current?.focus();
    return () => previous?.focus();
  }, [drawer]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !runId) {
        setDrawer(null);
        setAssistant(false);
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [runId]);

  const data = backend.data;

  const plotSummaries = useMemo(() => {
    if (!data) return {};
    return Object.fromEntries(
      data.snapshot.plots.map(p => [
        p.id,
        { name: p.name, moisture: p.metrics.moisture, statusLabel: p.statusLabel },
      ]),
    );
  }, [data]);

  if (!data) {
    return (
      <div className="cm-connection">
        <span className="cm-brand-icon">
          <Sprout size={32} />
        </span>
        <h1>青禾 · 种植监测</h1>
        <p role={backend.error ? 'alert' : 'status'}>{backend.error || '正在连接后台，读取基地数据…'}</p>
        <small>模拟数据 · 咖啡、茶树与坚果种植园</small>
        <div className="cm-connection-actions">
          <a className="cm-field-link" href="#field">
            <Radio size={15} />
            现场监测
          </a>
          {backend.error && (
            <button className="cm-button cm-button-primary" onClick={() => void backend.refresh()}>
              <RefreshCw size={15} />
              重新连接
            </button>
          )}
        </div>
      </div>
    );
  }

  const snapshot = data.snapshot;
  const plot = snapshot.plots.find(p => p.id === selectedPlot) ?? snapshot.plots[0];
  const camera = snapshot.plots.findIndex(p => p.id === plot.id) + 1;
  const activeTasks = data.tasks.filter(t => !['completed', 'cancelled'].includes(t.status));
  const updated = new Date(data.harness.generatedAt);
  const metricConfig = metricConfigs.find(m => m.key === metric)!;
  const points = data.series[plot.id][metric][range];
  const carePlots = snapshot.plots.filter(
    p => p.needsWater || p.needsInspection || snapshot.followUpPlotIds.includes(p.id),
  );
  const waterPlots = snapshot.plots.filter(p => p.needsWater);
  const pestPlots = snapshot.plots.filter(p => p.status === 'pest' || snapshot.followUpPlotIds.includes(p.id));
  const reviewPlots = snapshot.plots.filter(p => snapshot.followUpPlotIds.includes(p.id));
  const currentActivities = data.activities.filter(a => a.crop === snapshot.crop.id);
  const latestAction = currentActivities[0];
  const statuses = Object.fromEntries(snapshot.plots.map(p => [p.id, p.status]));
  const filteredPlots = snapshot.plots.filter(p =>
    (p.name + p.id + p.variety + p.deviceId).toLowerCase().includes(search.trim().toLowerCase()),
  );
  const fmt = (value: number, key: MetricKey) =>
    value.toFixed(metricConfigs.find(m => m.key === key)?.decimals ?? 1);

  function navigate(next: Page) {
    if (next === 'care') {
      setFocusTaskId(undefined);
      setFocusTaskPlot(undefined);
      setFocusTaskKey(k => k + 1);
    }
    setPage(next);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openPlotDetail(id: string) {
    selectPlot(id);
    setMenuOpen(false);
    setPage('plots');
    setDetailRequest(value => value + 1);
  }

  function switchCrop(next: CropKey) {
    if (next === crop) return;
    setSaved(s => ({ ...s, crop: next, selectedPlot: 'A' }));
    setMessages([]);
    setSearch('');
    setRunId(null);
    setFocusTaskId(undefined);
  }

  function switchScenario(next: ScenarioKey) {
    if (next === scenario) return;
    setSaved(s => ({ ...s, scenario: next }));
    setMessages([]);
    setRunId(null);
    setFocusTaskId(undefined);
  }

  function jumpToRecordPlot(nextCrop: CropKey, nextScenario: ScenarioKey, nextPlot: string) {
    if (nextCrop !== crop || nextScenario !== scenario) {
      setMessages([]);
      setRunId(null);
      setFocusTaskId(undefined);
    }
    setSaved(s => ({ ...s, crop: nextCrop, scenario: nextScenario, selectedPlot: nextPlot }));
    navigate('monitor');
  }

  function openTask(id?: string, plotId?: string) {
    navigate('care');
    setFocusTaskId(id);
    setFocusTaskPlot(plotId);
  }

  async function handleCare(id: string, kind: 'water' | 'inspect') {
    const target = snapshot.plots.find(p => p.id === id);
    if (
      !target ||
      backend.busy ||
      backend.error ||
      (kind === 'water' && !target.needsWater) ||
      (kind === 'inspect' &&
        !target.needsInspection &&
        !snapshot.followUpPlotIds.includes(id) &&
        !(snapshot.inspectedPlotIds.includes(id) && !snapshot.reviewedPlotIds.includes(id)))
    ) {
      return;
    }
    const existing = activeTasks.find(t => t.plotId === id && t.kind === kind);
    if (existing) {
      selectPlot(id);
      openTask(existing.id);
      return;
    }
    try {
      const result = await backend.mutate('/tasks', { plotId: id, kind });
      if (result && contextRef.current === contextKey) {
        selectPlot(id);
        openTask(result.task?.id);
        notify(`${target.name}养护任务已创建，请指派模拟人员`);
      }
    } catch (e) {
      notify((e as Error).message);
      void backend.refresh();
    }
  }

  async function taskAction(task: CropTask, action: CropTaskAction, input: Record<string, unknown>) {
    try {
      const result = await backend.mutate(`/tasks/${task.id}/${action}`, input);
      if (result && contextRef.current === contextKey) {
        setFocusTaskId(task.id);
        notify(
          action === 'assign'
            ? '任务已指派'
            : action === 'start'
              ? '已开始执行任务'
              : action === 'submit'
                ? '反馈已提交，等待人工复核'
                : input.decision === 'return'
                  ? '任务已退回，请补充执行与反馈'
                  : '复核通过，模拟观测与今日事项已更新',
        );
      }
    } catch (e) {
      void backend.refresh();
      throw e;
    }
  }

  function todayAction(item: TodayItem) {
    const id = item.plotId || item.action.plotId;
    if (id) selectPlot(id);
    if (item.action.type === 'task') {
      openTask(item.taskId || item.action.taskId);
      return;
    }
    if (item.action.type === 'create_task' && id) {
      const p = snapshot.plots.find(x => x.id === id);
      void handleCare(id, item.action.kind || (p?.needsWater ? 'water' : 'inspect'));
      return;
    }
    if (item.action.type === 'plot') openPlotDetail(id || plot.id);
    else navigate(item.action.type === 'video' ? 'video' : 'monitor');
  }

  async function sendQuestion(text = question) {
    if (!text.trim() || askLock.current || backend.busy || backend.switching || !backend.isCurrentScope || !!backend.error) {
      return;
    }
    const sentScope = askScopeRef.current;
    const sentPlotId = plot.id;
    const sentPlotLabel = `${plot.id}区 · ${plot.name}`;
    askLock.current = true;
    setAsking(true);
    setMessages(m => [...m, { role: 'user', text: text.trim(), plotLabel: sentPlotLabel }]);
    setQuestion('');
    setAssistant(true);
    try {
      const result = await backend.ask(text.trim(), sentPlotId);
      if (askScopeRef.current === sentScope) {
        setMessages(m => [
          ...m,
          { role: 'assistant', text: result.answer, runId: result.harness.runId, plotLabel: sentPlotLabel },
        ]);
      }
    } catch (e) {
      if (askScopeRef.current === sentScope) {
        setMessages(m => [...m, { role: 'assistant', text: `分析未完成：${(e as Error).message}`, plotLabel: sentPlotLabel }]);
      }
    } finally {
      askLock.current = false;
      setAsking(false);
    }
  }

  function exportData() {
    const exportedAt = new Date().toISOString();
    const rows = [
      ['作物', '地块', '指标', '数值', '单位', '数据性质', '快照时间', '导出时间'],
      ...snapshot.plots.flatMap(p =>
        metricConfigs.map(m => [
          snapshot.crop.name,
          p.name,
          m.label,
          String(p.metrics[m.key]),
          m.unit,
          '模拟数据',
          updated.toISOString(),
          exportedAt,
        ]),
      ),
    ];
    const csv = '\uFEFF' + rows.map(row => row.map(v => '"' + v.replaceAll('"', '""') + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `青禾-${snapshot.crop.name}-监测数据.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('监测数据已导出');
  }

  async function resetScene() {
    if (backend.busy || backend.error) return;
    try {
      const result = await backend.mutate('/reset', {});
      if (result) {
        setMessages([]);
        notify('当前场景已恢复，进行中任务已取消，历史记录保留');
      }
    } catch (e) {
      notify((e as Error).message);
      void backend.refresh();
    }
  }

  const metricCard = (m: (typeof metricConfigs)[number]) => {
    const isSelected = metric === m.key;
    const isLowMoisture = m.key === 'moisture' && plot.needsWater;
    return (
      <button
        key={m.key}
        className={`cm-metric ${isSelected ? 'selected' : ''}`}
        onClick={() => {
          setMetric(m.key);
          if (page !== 'overview') setPage('monitor');
        }}
        aria-pressed={isSelected}
        aria-label={`查看${m.label}趋势`}
      >
        <div className="cm-metric-top">
          <span>{m.label}</span>
          <span
            className={`cm-metric-icon ${
              m.key === 'moisture' || m.key === 'humidity' || m.key === 'rainfall'
                ? 'blue'
                : m.key === 'soilTemp' || m.key === 'airTemp'
                  ? 'orange'
                  : 'green'
            }`}
          >
            {m.key === 'moisture' || m.key === 'humidity' ? (
              <Droplets size={16} />
            ) : m.key === 'soilTemp' || m.key === 'airTemp' ? (
              <Thermometer size={16} />
            ) : m.key === 'rainfall' ? (
              <CloudRain size={16} />
            ) : (
              <Sprout size={16} />
            )}
          </span>
        </div>
        <div className="cm-metric-value">
          {fmt(plot.metrics[m.key], m.key)}
          <small>{m.unit || 'pH'}</small>
        </div>
        <div className="cm-metric-bottom">
          <span className={isLowMoisture ? 'cm-text-amber' : 'cm-text-muted'}>
            {isLowMoisture
              ? '低于演示适宜范围'
              : m.key === 'ph'
                ? '土壤酸碱度'
                : m.key === 'rainfall'
                  ? '近 24 小时累计'
                  : isSelected
                    ? '当前趋势曲线'
                    : '最近一次观测'}
          </span>
          <span className="cm-spark">
            <TrendChart points={data.series[plot.id][m.key]['24h']} color={m.color} compact />
          </span>
        </div>
      </button>
    );
  };

  const chartPanel = (
    <section className="cm-card cm-chart-card">
      <div className="cm-card-heading">
        <div>
          <h2>
            {metricConfig.label}趋势 <span className="cm-count">{plot.name}</span>
          </h2>
          <p>观察每一次变化，了解土地的状态</p>
        </div>
        <div className="cm-segment" role="group" aria-label="趋势时间范围">
          <button className={range === '24h' ? 'active' : ''} aria-pressed={range === '24h'} onClick={() => setRange('24h')}>
            24 小时
          </button>
          <button className={range === '7d' ? 'active' : ''} aria-pressed={range === '7d'} onClick={() => setRange('7d')}>
            近 7 天
          </button>
        </div>
      </div>
      <div className="cm-chart-tools">
        <div className="cm-metric-tabs">
          {(['moisture', 'soilTemp', 'ph', 'nitrogen', 'rainfall'] as MetricKey[]).map(k => {
            const cfg = metricConfigs.find(m => m.key === k)!;
            return (
              <button key={k} className={metric === k ? 'active' : ''} onClick={() => setMetric(k)}>
                <i style={{ background: cfg.color }} />
                {cfg.label}
              </button>
            );
          })}
        </div>
        <span className="cm-chart-unit">
          {metricConfig.label} {metricConfig.unit && `/ ${metricConfig.unit}`}
        </span>
      </div>
      <TrendChart points={points} color={metricConfig.color} unit={metricConfig.unit} />
      <div className="cm-chart-footer">
        <span>
          <Radio size={13} /> {plot.deviceId} · 模拟观测序列
        </span>
        <span>
          最新读数 <b>{fmt(plot.metrics[metric], metric)}</b> {metricConfig.unit}
        </span>
      </div>
    </section>
  );

  const recommendationCard = (
    <section className="cm-card cm-suggestion">
      <div className="cm-card-heading">
        <h2>
          <Sprout size={18} /> 浇水判断与养护建议
        </h2>
        <span className="cm-count">{activeTasks.length} 项进行中</span>
      </div>
      <div
        className={`cm-suggestion-main ${
          snapshot.scenario === 'rain' ? 'rain' : !carePlots.length && !reviewPlots.length ? 'calm' : ''
        }`}
      >
        <span className="cm-suggestion-symbol">
          {snapshot.scenario === 'rain' ? (
            <CloudRain size={22} />
          ) : waterPlots.length ? (
            <Droplets size={22} />
          ) : (
            <Leaf size={22} />
          )}
        </span>
        <div>
          <span className="cm-eyebrow">
            {snapshot.scenario === 'rain'
              ? '降雨暂缓浇水'
              : waterPlots.length
                ? '土壤水分偏低 · 建议补水'
                : carePlots.length
                  ? '病虫害巡检提醒'
                  : reviewPlots.length
                    ? '已复核待跟进'
                    : '水分适宜 · 无需浇水'}
          </span>
          <h3>
            {snapshot.scenario === 'rain'
              ? '降雨将至，暂缓浇水'
              : waterPlots.length
                ? `${waterPlots.map(p => p.id).join('、')} 区建议补水`
                : carePlots.length
                  ? '有地块需要现场巡查'
                  : reviewPlots.length
                    ? '异常仍需持续关注'
                    : '今天可以从容一些'}
          </h3>
          <p>
            {snapshot.scenario === 'rain'
              ? `未来 24 小时预计降雨 ${snapshot.weather.forecastRain} mm，建议雨后观察土壤水分。`
              : waterPlots.length
                ? `${waterPlots.map(p => `${p.name} ${p.metrics.moisture}%`).join('、')} 低于演示阈值，建议核对后补水。`
                : carePlots.length
                  ? '查看疑似叶片异常记录，完成巡查后提交复核。'
                  : reviewPlots.length
                    ? '本次巡检已审核，保留异常标记，可安排下一次跟进巡检。'
                    : '当前各地块土壤含水率处于适宜区间，继续关注天气变化。'}
          </p>
        </div>
      </div>
      <div className="cm-suggestion-factors">
        <span>
          <Droplets size={13} /> 土壤含水率
        </span>
        <Plus size={11} />
        <span>
          <CloudRain size={13} /> 降雨预报
        </span>
        <Plus size={11} />
        <span>
          <Sprout size={13} /> 作物阈值
        </span>
      </div>
      <button className="cm-button cm-button-primary cm-full" onClick={() => navigate('care')}>
        查看养护任务 <ArrowRight size={15} />
      </button>
      <p className="cm-tiny cm-center">依据模拟数据与演示参数生成</p>
    </section>
  );

  const primaryPestPlot = pestPlots[0];
  const pestScenarioCleared = !primaryPestPlot && snapshot.scenario === 'pest';
  const pestMonitorCard = (
    <section className={`cm-card cm-pest-card${primaryPestPlot ? ' has-alert' : ''}`} aria-label="病虫害监测">
      <div className="cm-card-heading">
        <div>
          <h2>
            <Leaf size={17} /> 病虫害监测
            <span className={`cm-status ${primaryPestPlot ? 'red' : 'green'}`}>
              {primaryPestPlot ? `${pestPlots.length} 处待关注` : pestScenarioCleared ? '复核已闭环' : '未见异常'}
            </span>
          </h2>
          <p>田间病虫害巡检与疑似叶片异常记录</p>
        </div>
        {primaryPestPlot ? (
          <button
            className="cm-text-button"
            onClick={() => {
              selectPlot(primaryPestPlot.id);
              navigate('care');
            }}
          >
            处理巡检 <ArrowRight size={14} />
          </button>
        ) : pestScenarioCleared ? (
          <button className="cm-text-button" onClick={() => navigate('records')}>
            查看巡检记录 <ArrowRight size={14} />
          </button>
        ) : (
          <button
            className="cm-text-button"
            disabled={switcherLocked}
            onClick={() => switchScenario('pest')}
          >
            查看异常演示 <ArrowRight size={14} />
          </button>
        )}
      </div>
      <div className="cm-pest-card-body">
        {primaryPestPlot ? (
          <>
            <div className="cm-pest-evidence cm-pest-inline">
              <svg viewBox="0 0 90 90" role="img" aria-label="叶片异常示意，非实拍">
                <rect width="90" height="90" rx="9" fill="#ebe9d7" />
                <path d="M18 75C7 33 40 12 75 13C82 49 60 83 22 77Z" fill="#7e965a" />
                <path
                  d="M19 77L66 24M32 61L23 40M42 50L66 48M51 40L45 21"
                  fill="none"
                  stroke="#c0cb8e"
                  strokeWidth="1.7"
                />
                <g fill="#a2814e">
                  <ellipse cx="39" cy="38" rx="6" ry="5" />
                  <circle cx="57" cy="58" r="5" />
                  <circle cx="61" cy="32" r="3" />
                </g>
              </svg>
              <div>
                <strong>
                  <AlertTriangle size={14} /> {primaryPestPlot.name}（{primaryPestPlot.id} 区）· {primaryPestPlot.statusLabel}
                </strong>
                <p>{primaryPestPlot.reason}</p>
              </div>
            </div>
            <div className="cm-pest-card-actions">
              <button className="cm-text-button" onClick={() => openPlotDetail(primaryPestPlot.id)}>
                <MapPin size={13} /> 查看 {primaryPestPlot.id} 区详情
              </button>
              <button
                className="cm-button cm-button-primary"
                disabled={backend.busy || !!backend.error}
                onClick={() => void handleCare(primaryPestPlot.id, 'inspect')}
              >
                {activeTasks.some(t => t.plotId === primaryPestPlot.id && t.kind === 'inspect')
                  ? '继续巡检任务'
                  : '创建巡检任务'}
                <ArrowRight size={14} />
              </button>
            </div>
          </>
        ) : (
          <div className="cm-pest-healthy">
            <span className="cm-pest-healthy-icon">
              <CheckCircle2 size={20} />
            </span>
            <div>
              <strong>
                {pestScenarioCleared
                  ? '本次巡检复核已闭环，当前无待跟进异常'
                  : '本演示场景未设置病虫害异常标记'}
              </strong>
              <p>
                {pestScenarioCleared
                  ? '可在「处理记录」查看复核依据，或点击场景栏复位按钮重新体验。'
                  : '可点击右上角体验异常巡检流程；真实地块的病虫害检测结果请在「现场监测」中查看。'}
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );

  return (
    <div className="cm-app">
      {menuOpen && <div className="cm-nav-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className={`cm-sidebar ${menuOpen ? 'open' : ''}`}>
        <a
          className="cm-brand"
          href="#"
          onClick={e => {
            e.preventDefault();
            navigate('overview');
          }}
        >
          <span className="cm-brand-icon">
            <Sprout size={24} />
          </span>
          <div>
            <strong>
              青禾<span>QINGHE</span>
            </strong>
            <small>种植监测工作台</small>
          </div>
        </a>

        <div className="cm-side-label">种植管理</div>
        <nav aria-label="主导航">
          {navs.map(n => (
            <button
              key={n.id}
              onClick={() => navigate(n.id)}
              className={page === n.id ? 'active' : ''}
              aria-current={page === n.id ? 'page' : undefined}
            >
              <n.icon size={18} />
              <span>{n.label}</span>
              {n.id === 'care' && activeTasks.length > 0 && <b>{activeTasks.length}</b>}
            </button>
          ))}
        </nav>

        <div className="cm-sidebar-growing">
          <div className="cm-line-leaves" aria-hidden="true">
            <Leaf size={50} />
            <Sprout size={36} />
          </div>
          <strong>看见变化，照料生长</strong>
          <p>
            从一片土地开始
            <br />
            让每次养护有据可依
          </p>
          <span>COFFEE · TEA · NUTS</span>
        </div>

        <div className="cm-sidebar-bottom">
          <button
            className="cm-sidebar-export"
            onClick={() => {
              setMenuOpen(false);
              exportData();
            }}
          >
            <ArrowDownToLine size={16} /> 导出监测数据 <ChevronRight size={15} />
          </button>
          <button
            onClick={() => {
              setMenuOpen(false);
              setDrawer('info');
            }}
          >
            <CircleHelp size={16} /> 演示说明 <ChevronRight size={15} />
          </button>
          <div className="cm-profile">
            <span>林</span>
            <div>
              <strong>林场管理员</strong>
              <small>演示工作空间</small>
            </div>
            <ShieldCheck size={16} />
          </div>
        </div>
      </aside>

      <div className="cm-main">
        {/* Desktop Topbar */}
        <header className="cm-topbar">
          <div className="cm-breadcrumb">
            <button className="cm-mobile-menu" aria-label="打开导航" onClick={() => setMenuOpen(true)}>
              <Menu size={21} />
            </button>
            <span>工作空间</span>
            <ChevronRight size={14} />
            <strong>{navs.find(n => n.id === page)?.label}</strong>
          </div>
          <div className="cm-topbar-right">
            <a className="cm-field-link" href="#field">
              <Radio size={15} />
              现场监测
            </a>
            <span className="cm-demo-badge">
              <span /> 模拟数据演示
            </span>
            <button className="cm-icon-button" aria-label="查看通知" onClick={() => setDrawer('notifications')}>
              <Bell size={18} />
              {snapshot.alerts.length > 0 && <i />}
            </button>
            <span className="cm-avatar" aria-hidden="true">
              林
            </span>
          </div>
        </header>

        {/* Mobile Mini-Program Botanical Hero */}
        <header className="cm-mp-hero" aria-label="青禾小程序顶部栏">
          <div className="cm-mp-topbar">
            <button className="cm-mp-icon-btn" aria-label="打开菜单" onClick={() => setMenuOpen(true)}>
              <Menu size={20} />
            </button>
            <div className="cm-mp-brand">
              <span className="cm-mp-logo">
                <Sprout size={16} />
              </span>
              <strong>青禾 · 种植监测</strong>
            </div>
            <div className="cm-mp-top-actions">
              <a className="cm-mp-field-pill" href="#field">
                <Radio size={13} />
                现场
              </a>
              <button className="cm-mp-icon-btn" aria-label="查看通知" onClick={() => setDrawer('notifications')}>
                <Bell size={18} />
                {snapshot.alerts.length > 0 && <i />}
              </button>
            </div>
          </div>

          <div className="cm-mp-crop-tabs" role="group" aria-label="切换种植基地">
            {cropOptions.map(c => (
              <button
                key={c.id}
                type="button"
                disabled={switcherLocked}
                aria-pressed={crop === c.id}
                className={crop === c.id ? 'active' : ''}
                onClick={() => switchCrop(c.id)}
              >
                {c.id === 'coffee' ? <Coffee size={14} /> : c.id === 'tea' ? <Leaf size={14} /> : <Sprout size={14} />}
                <span>{cropShortNames[c.id]}园</span>
              </button>
            ))}
          </div>

          <div className="cm-mp-farm-card">
            <div className="cm-mp-farm-main">
              <div>
                <div className="cm-mp-farm-name">
                  <h1>{snapshot.crop.baseName}</h1>
                  <span className="cm-mp-demo-tag">演示</span>
                </div>
                {snapshot.crop.id === 'macadamia' && (
                  <p className="cm-mp-nut-note">坚果示例采用澳洲坚果，实际品种待基地确认</p>
                )}
                <div className="cm-mp-farm-meta">
                  <span>
                    <MapPin size={12} />
                    {snapshot.crop.location}
                  </span>
                  <span>
                    <Map size={12} />
                    {snapshot.crop.area} 亩
                  </span>
                  <span>
                    <TrendingUp size={12} />
                    海拔 {snapshot.crop.elevation} m
                  </span>
                </div>
              </div>
              <div className="cm-mp-weather-pill">
                <div className="cm-mp-temp">
                  {snapshot.scenario === 'rain' ? <CloudRain size={18} /> : <Sun size={18} />}
                  <strong>
                    {snapshot.weather.temperature}
                    <sup>°</sup>
                  </strong>
                </div>
                <small>{snapshot.weather.condition}</small>
                <small>未来24h降雨 {snapshot.weather.forecastRain}mm</small>
              </div>
            </div>
          </div>
        </header>

        {/* Mobile Quick Scenario Strip */}
        <div className="cm-mp-scenarios" role="group" aria-label="场景快捷切换">
          <div className="cm-mp-scenario-scroll">
            {scenarios.map(s => (
              <button
                key={s.id}
                type="button"
                disabled={switcherLocked}
                aria-pressed={scenario === s.id}
                className={scenario === s.id ? 'active' : ''}
                onClick={() => switchScenario(s.id)}
              >
                {s.name}
              </button>
            ))}
          </div>
          <button
            className="cm-mp-reset"
            title="恢复当前场景"
            aria-label="恢复当前场景"
            disabled={backend.busy || !!backend.error}
            onClick={resetScene}
          >
            <RefreshCw size={14} className={backend.refreshing ? 'ct-spin' : ''} />
          </button>
        </div>

        <main className={`cm-content${backend.switching ? ' is-switching' : ''}`}>
          <div className="cm-title-row">
            <div>
              <div className="cm-kicker">GROW WITH INSIGHT</div>
              <h1>
                {page === 'overview' ? '基地概览' : navs.find(n => n.id === page)?.label}
                <span className="cm-title-dot" />
              </h1>
              <p className="cm-subtitle">
                {page === 'overview'
                  ? snapshot.crop.id === 'macadamia'
                    ? '坚果示例采用澳洲坚果，实际品种待基地确认。'
                    : '掌握土地的每一次呼吸，让生长看得见。'
                  : page === 'plots'
                    ? '从地块到测点，了解每一处生长环境。'
                    : page === 'monitor'
                      ? '持续观察土壤温湿、pH、氮磷钾与气候变化。'
                      : page === 'care'
                        ? '把数据变成今天可以完成的行动。'
                        : page === 'video'
                          ? '打开田间视角，现场端支持接入海康萤石云与 NVR HLS 实时流。'
                          : '每一次养护，都留下可追溯的记录。'}
              </p>
            </div>
            <div className="cm-title-actions">
              <span className="cm-updated">
                <i /> 演示生成于 {time(updated)}
              </span>
              <button className="cm-button cm-button-white" aria-label="导出数据" onClick={exportData}>
                <ArrowDownToLine size={15} />
                <span>导出数据</span>
              </button>
            </div>
          </div>

          <section className="cm-context-bar" aria-label="基地与场景切换">
            <div className="cm-crop-switcher">
              <span className="cm-crop-symbol">
                {crop === 'coffee' ? <Coffee size={20} /> : crop === 'tea' ? <Leaf size={20} /> : <Sprout size={20} />}
              </span>
              <label>
                <small>当前基地</small>
                <select
                  aria-label="选择作物基地"
                  disabled={switcherLocked}
                  value={crop}
                  onChange={e => switchCrop(e.target.value as CropKey)}
                >
                  {cropOptions.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.baseName}
                    </option>
                  ))}
                </select>
              </label>
              <ChevronDown size={15} />
            </div>

            <div className="cm-crop-pills" role="group" aria-label="快捷切换作物基地">
              {cropOptions.map(c => (
                <button
                  key={c.id}
                  type="button"
                  disabled={switcherLocked}
                  aria-pressed={crop === c.id}
                  className={crop === c.id ? 'active' : ''}
                  onClick={() => switchCrop(c.id)}
                >
                  {c.id === 'coffee' ? <Coffee size={13} /> : c.id === 'tea' ? <Leaf size={13} /> : <Sprout size={13} />}
                  <span>{cropShortNames[c.id]}</span>
                </button>
              ))}
            </div>

            <div className="cm-base-meta">
              <span>
                <MapPin size={14} />
                {snapshot.crop.location}
              </span>
              <span>
                <Map size={14} />
                {snapshot.crop.area} 亩
              </span>
              <span>
                <TrendingUp size={14} />
                海拔 {snapshot.crop.elevation} m
              </span>
            </div>

            <div className="cm-scenario-bar">
              <div className="cm-scenario-pills" role="group" aria-label="快捷切换演示场景">
                {scenarios.map(s => (
                  <button
                    key={s.id}
                    type="button"
                    title={s.description}
                    disabled={switcherLocked}
                    aria-pressed={scenario === s.id}
                    className={scenario === s.id ? 'active' : ''}
                    onClick={() => switchScenario(s.id)}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
              <div className="cm-scenario-select">
                <Settings2 size={14} />
                <select
                  aria-label="选择演示场景"
                  disabled={switcherLocked}
                  value={scenario}
                  onChange={e => switchScenario(e.target.value as ScenarioKey)}
                >
                  {scenarios.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                className="cm-reset-btn"
                title="恢复当前场景"
                aria-label="恢复当前场景"
                disabled={backend.busy || !!backend.error}
                onClick={resetScene}
              >
                <RefreshCw size={14} className={backend.refreshing ? 'ct-spin' : ''} />
              </button>
            </div>
          </section>

          <HarnessStatus result={data.harness} switching={backend.switching} onOpen={setRunId} />

          {backend.error && (
            <div className="cm-backend-warning" role="alert">
              <span>{backend.error} 当前显示上次同步的数据。</span>
              <button onClick={() => void backend.refresh()}>重新同步</button>
            </div>
          )}

          {page === 'overview' && (
            <>
              <CropToday
                key={contextKey}
                onPlot={openPlotDetail}
                brief={data.today}
                busy={backend.busy || !!backend.error}
                onAction={todayAction}
                onTasks={() => openTask()}
              />
              <div className="cm-overview-top">
                <section className="cm-card cm-map-card">
                  <div className="cm-card-heading">
                    <div>
                      <h2>
                        地块分布 <span className="cm-inline-label">示意地图</span>
                      </h2>
                      <p>4 个地块 · 4 个环境监测点 · 点击地块切换指标与视角</p>
                    </div>
                    <button className="cm-text-button" onClick={() => navigate('plots')}>
                      查看全部 <ArrowRight size={14} />
                    </button>
                  </div>
                  <div className="cm-map-wrap">
                    <FarmMap
                      crop={snapshot.crop.id}
                      selectedPlot={plot.id}
                      onSelect={selectPlot}
                      statuses={statuses}
                      plotSummaries={plotSummaries}
                    />
                    <div className="cm-map-location">
                      <MapPin size={12} />
                      {snapshot.crop.baseName}
                    </div>
                    <div className="cm-map-legend">
                      <span>
                        <i className="green" />
                        正常
                      </span>
                      <span>
                        <i className="amber" />
                        待关注
                      </span>
                      <span>
                        <i className="blue" />
                        已选地块
                      </span>
                    </div>
                  </div>
                  <div className="cm-map-selection">
                    <div>
                      <span className="cm-plot-letter">{plot.id}</span>
                      <div>
                        <strong>{plot.name}</strong>
                        <small>
                          {plot.variety} · {plot.area} 亩 · 海拔 {plot.elevation} m · {plot.deviceId}
                        </small>
                      </div>
                      <span className={`cm-status ${statusClass(plot.status)}`}>{plot.statusLabel}</span>
                    </div>
                    <button className="cm-text-button" onClick={() => openPlotDetail(plot.id)}>
                      地块详情 <ChevronRight size={15} />
                    </button>
                  </div>
                </section>

                <aside className="cm-overview-right">
                  <section className={`cm-weather${snapshot.scenario === 'rain' ? ' is-rain' : ''}`}>
                    <div className="cm-weather-header">
                      <span>
                        {snapshot.scenario === 'rain' ? <CloudRain size={16} /> : <Sun size={16} />} 基地天气
                      </span>
                      <span>模拟预报</span>
                    </div>
                    <div className="cm-weather-current">
                      <div>
                        <strong>
                          {snapshot.weather.temperature}
                          <sup>°</sup>
                        </strong>
                        <p>{snapshot.weather.condition}</p>
                      </div>
                      <span className="cm-weather-art" aria-hidden="true">
                        {snapshot.scenario === 'rain' ? <CloudRain size={58} /> : <Sun size={58} />}
                      </span>
                    </div>
                    <div className="cm-weather-details">
                      <div>
                        <Droplets size={14} />
                        <span>空气湿度</span>
                        <b>{snapshot.weather.humidity}%</b>
                      </div>
                      <div>
                        <CloudRain size={14} />
                        <span>降雨概率</span>
                        <b>{snapshot.weather.rainProbability}%</b>
                      </div>
                    </div>
                    <div className="cm-weather-note">
                      <CloudRain size={14} />
                      {snapshot.weather.forecastRain > 0
                        ? `未来 24 小时预计降雨 ${snapshot.weather.forecastRain} mm`
                        : '未来 24 小时预计无明显降雨'}
                    </div>
                  </section>
                  {recommendationCard}
                </aside>
              </div>

              {pestMonitorCard}

              <div className="cm-section-title">
                <h2>
                  土壤与气象速览 <span>{plot.name}</span>
                </h2>
                <button className="cm-text-button" onClick={() => navigate('monitor')}>
                  全部 9 项指标 <ArrowRight size={14} />
                </button>
              </div>

              <div className="cm-mp-plot-pills" role="group" aria-label="快捷切换监测地块">
                {snapshot.plots.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={p.id === plot.id}
                    className={p.id === plot.id ? 'active' : ''}
                    onClick={() => selectPlot(p.id)}
                  >
                    <span className={`cm-status-dot ${statusClass(p.status)}`} />
                    {p.id}区 · {p.name}
                  </button>
                ))}
              </div>

              <div className="cm-metrics-grid">
                {metricConfigs
                  .filter(m => ['moisture', 'soilTemp', 'ph', 'rainfall'].includes(m.key))
                  .map(m => metricCard(m))}
              </div>

              {/* Soil N / P / K + Air Climate Quick Strip */}
              <div className="cm-card cm-npk-strip" aria-label="土壤氮磷钾与田间气象">
                <div className="cm-npk-header">
                  <span>
                    <Sprout size={15} /> 土壤氮磷钾与田间气候
                  </span>
                  <small>{plot.name} · 点击指标查看曲线</small>
                </div>
                <div className="cm-npk-grid">
                  {(['nitrogen', 'phosphorus', 'potassium', 'airTemp', 'humidity'] as MetricKey[]).map(key => {
                    const cfg = metricConfigs.find(m => m.key === key)!;
                    const active = metric === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`cm-npk-item${active ? ' selected' : ''}`}
                        onClick={() => setMetric(key)}
                      >
                        <span>{cfg.label}</span>
                        <strong>
                          {fmt(plot.metrics[key], key)}
                          <small>{cfg.unit}</small>
                        </strong>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="cm-overview-bottom">
                {chartPanel}
                <section className="cm-card cm-camera-card">
                  <div className="cm-card-heading">
                    <div>
                      <h2>田间一刻</h2>
                      <p>
                        CAM {String(camera).padStart(2, '0')} · {plot.name}
                      </p>
                    </div>
                    <button className="cm-text-button" onClick={() => navigate('video')}>
                      全部监控 <ArrowRight size={14} />
                    </button>
                  </div>
                  <SimulatedCamera
                    key={`${snapshot.crop.id}-${camera}`}
                    crop={snapshot.crop.id}
                    camera={camera}
                    scenario={snapshot.scenario}
                  />
                  <div className="cm-camera-caption">
                    <span>
                      <i /> 模拟画面 · 支持海康 HLS 接入
                    </span>
                    <button onClick={() => navigate('video')}>
                      进入监控 <Expand size={13} />
                    </button>
                  </div>
                </section>
              </div>
            </>
          )}

          {page === 'plots' && (
            <>
              <div className="cm-plots-layout">
                <section className="cm-card cm-large-map">
                  <div className="cm-card-heading">
                    <h2>{snapshot.crop.baseName}</h2>
                    <span className="cm-inline-label">地块布局示意</span>
                  </div>
                  <FarmMap
                    crop={snapshot.crop.id}
                    selectedPlot={plot.id}
                    onSelect={openPlotDetail}
                    statuses={statuses}
                    plotSummaries={plotSummaries}
                    large
                  />
                  <div className="cm-map-selection">
                    <strong>{snapshot.crop.area} 亩 · 4 个地块</strong>
                    <span className="cm-text-muted">点击地块或监测点查看详情</span>
                  </div>
                </section>

                <section className="cm-plot-list">
                  <div className="cm-search">
                    <Search size={16} />
                    <input
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="搜索地块名称、品种或测点"
                      aria-label="搜索地块"
                    />
                    {search && (
                      <button
                        type="button"
                        className="cm-search-clear"
                        aria-label="清空搜索"
                        onClick={() => setSearch('')}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                  {filteredPlots.length ? (
                    filteredPlots.map(p => (
                      <button
                        key={p.id}
                        onClick={() => openPlotDetail(p.id)}
                        className={`cm-card cm-plot-item ${selectedPlot === p.id ? 'selected' : ''}`}
                      >
                        <div className="cm-plot-item-title">
                          <span className="cm-plot-letter">{p.id}</span>
                          <strong>{p.name}</strong>
                          <span className={`cm-status ${statusClass(p.status)}`}>{p.statusLabel}</span>
                        </div>
                        <p>
                          {p.variety} · {p.area} 亩 · 海拔 {p.elevation} m · {p.deviceId}
                        </p>
                        <div>
                          <span>
                            土壤含水率 <b>{p.metrics.moisture}%</b>
                          </span>
                          <span>
                            土壤温度 <b>{p.metrics.soilTemp}°C</b>
                          </span>
                        </div>
                      </button>
                    ))
                  ) : (
                    <div className="cm-card cm-search-empty">
                      <p>未找到匹配“{search}”的地块</p>
                      <button type="button" className="cm-text-button" onClick={() => setSearch('')}>
                        清空搜索条件
                      </button>
                    </div>
                  )}
                  <button className="cm-button cm-button-primary cm-full" onClick={() => navigate('monitor')}>
                    查看 {plot.name} 监测数据 <ArrowRight size={15} />
                  </button>
                </section>
              </div>

              <div
                className="cm-detail-anchor"
                ref={detailAnchor}
                tabIndex={-1}
                role="region"
                aria-label={plot.name + '地块详情'}
              >
                <CropPlotDetail
                  data={data}
                  plot={plot}
                  busy={backend.busy || !!backend.error}
                  onMonitor={() => navigate('monitor')}
                  onVideo={() => navigate('video')}
                  onTask={id => openTask(id, plot.id)}
                  onCreate={kind => void handleCare(plot.id, kind)}
                />
              </div>
            </>
          )}

          {page === 'monitor' && (
            <>
              <div className="cm-plot-linkbar">
                <strong>
                  {plot.name} · {plot.deviceId}
                </strong>
                <div>
                  <button className="cm-text-button" onClick={() => openPlotDetail(plot.id)}>
                    地块详情 <ArrowRight size={13} />
                  </button>
                  <button className="cm-text-button" onClick={() => navigate('video')}>
                    该地块监控 <Video size={13} />
                  </button>
                  <button className="cm-text-button" onClick={() => openTask(undefined, plot.id)}>
                    关联任务 <ArrowRight size={13} />
                  </button>
                </div>
              </div>
              <div className="cm-monitor-toolbar">
                <div className="cm-plot-tabs" aria-label="选择监测地块">
                  {snapshot.plots.map(p => (
                    <button
                      key={p.id}
                      className={p.id === plot.id ? 'active' : ''}
                      onClick={() => selectPlot(p.id)}
                    >
                      {p.name}
                      <span className={`cm-status-dot ${statusClass(p.status)}`} />
                    </button>
                  ))}
                </div>
                <button className="cm-text-button" disabled={backend.busy} onClick={() => void backend.refresh()}>
                  <RefreshCw size={14} className={backend.refreshing ? 'ct-spin' : ''} />
                  刷新观测
                </button>
              </div>
              <div className="cm-all-metrics">{metricConfigs.map(m => metricCard(m))}</div>
              {chartPanel}
              <div className="cm-data-note">
                <ShieldCheck size={16} />
                <span>
                  当前展示全部 9 项土壤与气象指标（含土壤温湿、pH、氮磷钾及降雨），均为模拟观测。测点 {plot.deviceId}。
                </span>
              </div>
            </>
          )}

          {page === 'care' && (
            <>
              <CropTaskBoard
                key={contextKey}
                tasks={data.tasks}
                personnel={data.assignees}
                busy={backend.busy || !!backend.error}
                error={backend.error}
                focusTaskId={focusTaskId}
                focusPlotId={focusTaskPlot}
                focusRequestKey={focusTaskKey}
                onSelectPlot={openPlotDetail}
                onShowRun={setRunId}
                onRefresh={backend.refresh}
                onAction={taskAction}
              />
              <h2 className="cm-care-creation-heading">按地块安排养护</h2>
              <div className="cm-care-summary">
                <div>
                  <span className="cm-care-large">{carePlots.length.toString().padStart(2, '0')}</span>
                  <div>
                    <strong>项养护待办</strong>
                    <p>覆盖 {carePlots.length} 个地块，按需创建与跟进</p>
                  </div>
                </div>
                <span className="cm-status green">
                  <ShieldCheck size={14} />
                  演示参数 · 人工处理
                </span>
              </div>
              <div className="cm-care-grid">
                {snapshot.plots.map(p => (
                  <article key={p.id} className="cm-card cm-care-card">
                    <div className="cm-card-heading">
                      <div className="cm-care-card-title">
                        <span className={`cm-care-icon ${statusClass(p.status)}`}>
                          {p.needsWater ? (
                            <Droplets size={19} />
                          ) : p.needsInspection ? (
                            <Search size={19} />
                          ) : snapshot.scenario === 'rain' ? (
                            <CloudRain size={19} />
                          ) : (
                            <Leaf size={19} />
                          )}
                        </span>
                        <div>
                          <h2>{p.name}</h2>
                          <p>
                            {p.variety} · {p.area} 亩
                          </p>
                        </div>
                      </div>
                      <span className={`cm-status ${statusClass(p.status)}`}>{p.statusLabel}</span>
                    </div>
                    <h3>{p.recommendation}</h3>
                    <p className="cm-care-reason">{p.reason}</p>
                    {p.status === 'pest' && (
                      <div className="cm-pest-evidence">
                        <svg viewBox="0 0 90 90" role="img" aria-label="叶片异常示意，非实拍">
                          <rect width="90" height="90" rx="9" fill="#ebe9d7" />
                          <path d="M18 75C7 33 40 12 75 13C82 49 60 83 22 77Z" fill="#7e965a" />
                          <path
                            d="M19 77L66 24M32 61L23 40M42 50L66 48M51 40L45 21"
                            fill="none"
                            stroke="#c0cb8e"
                            strokeWidth="1.7"
                          />
                          <g fill="#a2814e">
                            <ellipse cx="39" cy="38" rx="6" ry="5" />
                            <circle cx="57" cy="58" r="5" />
                            <circle cx="61" cy="32" r="3" />
                          </g>
                        </svg>
                        <div>
                          <strong>叶片异常 · 巡检示意</strong>
                          <p>
                            示例标记：叶片出现斑点
                            <br />
                            记录发现后交由人工复核
                          </p>
                        </div>
                      </div>
                    )}
                    <div className="cm-care-readings">
                      <span>
                        土壤含水率 <b>{p.metrics.moisture}%</b>
                      </span>
                      <span>
                        未来降雨 <b>{snapshot.weather.forecastRain} mm</b>
                      </span>
                    </div>
                    {p.needsWater ? (
                      <button
                        className="cm-button cm-button-primary cm-full"
                        disabled={backend.busy || !!backend.error}
                        onClick={() => handleCare(p.id, 'water')}
                      >
                        <Droplets size={15} />
                        {activeTasks.some(t => t.plotId === p.id && t.kind === 'water') ? '继续补水任务' : '创建补水任务'}
                      </button>
                    ) : p.needsInspection || snapshot.followUpPlotIds.includes(p.id) ? (
                      <button
                        className="cm-button cm-button-primary cm-full"
                        disabled={backend.busy || !!backend.error}
                        onClick={() => handleCare(p.id, 'inspect')}
                      >
                        <Check size={15} />
                        {activeTasks.some(t => t.plotId === p.id && t.kind === 'inspect') ? '继续巡检任务' : '创建巡检任务'}
                      </button>
                    ) : (
                      <div className="cm-no-action">
                        <Check size={15} />
                        {snapshot.followUpPlotIds.includes(p.id)
                          ? '本次复核完成，待跟进'
                          : snapshot.inspectedPlotIds.includes(p.id)
                            ? '巡检复核已完成'
                            : snapshot.treatedPlotIds.includes(p.id)
                              ? '已完成模拟浇水'
                              : '当前无需操作'}
                      </div>
                    )}
                    <button
                      className="cm-text-button cm-care-trend"
                      onClick={() => {
                        selectPlot(p.id);
                        navigate('monitor');
                      }}
                    >
                      查看地块趋势 <ArrowRight size={14} />
                    </button>
                  </article>
                ))}
              </div>
              <div className="cm-data-note">
                <BookOpen size={17} />
                <span>
                  创建任务后，依次指派人员、开始执行、提交反馈并复核。审核通过后才更新模拟观测；巡检可解除示例标记或保留待跟进。全部人员、证据与读数均为模拟。
                </span>
              </div>
            </>
          )}

          {page === 'video' && (
            <div className="cm-video-layout">
              <section className="cm-card cm-main-camera">
                <div className="cm-card-heading">
                  <div>
                    <h2>
                      {snapshot.crop.baseName} · {String(camera).padStart(2, '0')} 号监控
                    </h2>
                    <p>{snapshot.plots[camera - 1].name} · 程序生成的田间演示画面</p>
                  </div>
                  <span className="cm-status green">模拟在线</span>
                </div>
                <SimulatedCamera
                  key={`${snapshot.crop.id}-${camera}`}
                  crop={snapshot.crop.id}
                  camera={camera}
                  scenario={snapshot.scenario}
                  expanded
                />
                <div className="cm-video-description">
                  <Video size={18} />
                  <div>
                    <strong>支持接入海康监控 · 当前为模拟演示画面</strong>
                    <p>
                      现场部署支持接入海康萤石云 HLS（采集端运行 --watch 续签）或园区 NVR/网关 HTTPS HLS 实时流。点击右侧入口登录后可直达实时监控。
                    </p>
                  </div>
                  <a className="cm-field-link" href="#field-video">
                    现场监控 <ArrowRight size={14} />
                  </a>
                </div>
              </section>

              <aside>
                <h2 className="cm-camera-list-title">
                  摄像头 <span>4</span>
                </h2>
                {snapshot.plots.map((p, i) => (
                  <button
                    key={p.id}
                    className={`cm-camera-choice ${camera === i + 1 ? 'active' : ''}`}
                    onClick={() => selectPlot(p.id)}
                  >
                    <span>
                      <Video size={20} />
                    </span>
                    <div>
                      <strong>
                        CAM {String(i + 1).padStart(2, '0')} · {p.name}
                      </strong>
                      <small>模拟监控 · {p.variety}</small>
                    </div>
                    <i />
                  </button>
                ))}
                <div className="cm-video-tip">
                  <Radio size={20} />
                  <h3>从数据，回到现场</h3>
                  <p>查看环境指标时，也能切换对应地块的田间视角；接入海康设备后可直接在手机查看实时画面。</p>
                  <button
                    className="cm-text-button"
                    onClick={() => {
                      selectPlot(snapshot.plots[camera - 1].id);
                      navigate('monitor');
                    }}
                  >
                    查看该地块数据 <ArrowRight size={14} />
                  </button>
                </div>
              </aside>
            </div>
          )}

          {page === 'records' && (
            <>
              <section className="cm-card cm-records">
                <div className="cm-card-heading">
                  <div>
                    <h2>养护处理记录</h2>
                    <p>
                      {snapshot.crop.baseName} · {currentActivities.length} 条记录
                    </p>
                  </div>
                  <span className="cm-inline-label">
                    {offlineMode ? '保存在当前浏览器 · 离线演示' : '已保存到后台 · 当前访客'}
                  </span>
                </div>
                {!currentActivities.length ? (
                  <div className="cm-empty">
                    <History size={38} />
                    <h3>让每次照料都有记录</h3>
                    <p>养护任务审核通过后，处理结果会显示在这里。</p>
                    <button className="cm-button cm-button-primary" onClick={() => navigate('care')}>
                      去查看养护建议 <ArrowRight size={15} />
                    </button>
                  </div>
                ) : (
                  <div className="cm-timeline">
                    {currentActivities.map(a => (
                      <div key={a.id} className="cm-timeline-item">
                        <span>
                          {a.kind === 'water' ? (
                            <Droplets size={18} />
                          ) : a.kind === 'reset' ? (
                            <RefreshCw size={18} />
                          ) : (
                            <Search size={18} />
                          )}
                        </span>
                        <div>
                          <small>
                            {new Date(a.at).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })} {time(a.at)} ·{' '}
                            {scenarios.find(s => s.id === a.scenario)?.name}
                          </small>
                          <h3>
                            {a.plot === '全部' ? '全部地块' : `${a.plot} 区`} · {a.action}
                          </h3>
                          <p>
                            {a.kind === 'water'
                              ? '已更新对应地块的模拟含水率，其他地块不受影响。'
                              : a.kind === 'reset'
                                ? '当前模拟场景已恢复，历史处理与分析记录保留。'
                                : '巡检反馈已经复核，解除标记或待跟进结果可在任务记录中查看。'}
                          </p>
                        </div>
                        <button
                          className="cm-text-button"
                          onClick={() => jumpToRecordPlot(a.crop, a.scenario, a.plot === '全部' ? 'A' : a.plot)}
                        >
                          查看地块 <ArrowRight size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              <HarnessHistory crop={snapshot.crop.id} refreshKey={data.harness.runId} onOpen={setRunId} />
            </>
          )}

          <footer className="cm-footer">
            <span>
              <Sprout size={14} /> 青禾 · 让种植更有依据
            </span>
            <span>
              多作物监测演示 V0.6 <i /> 全部业务数据与视频均为模拟
            </span>
          </footer>
        </main>
      </div>

      {/* 5-Tab Mini-Program Bottom Navigation */}
      <nav className="cm-mobile-nav" aria-label="快捷导航">
        {navs
          .filter(n => ['overview', 'plots', 'monitor', 'care', 'video'].includes(n.id))
          .map(n => (
            <button key={n.id} className={page === n.id ? 'active' : ''} onClick={() => navigate(n.id)}>
              <span className="cm-mobile-nav-icon">
                <n.icon size={20} />
                {n.id === 'care' && activeTasks.length > 0 && <b>{activeTasks.length}</b>}
              </span>
              <span>{n.shortLabel}</span>
            </button>
          ))}
      </nav>

      {!assistant && (
        <button className="cm-assistant-launch" aria-label="问问青禾" onClick={() => setAssistant(true)}>
          <MessageCircle size={20} />
          <span>问问青禾</span>
          <i />
        </button>
      )}

      {assistant && (
        <section className="cm-assistant-panel" aria-label="青禾演示助理">
          <header>
            <span className="cm-assistant-logo">
              <Sprout size={20} />
            </span>
            <div>
              <strong>青禾助理</strong>
              <small>
                {snapshot.crop.name} · {plot.name} · {offlineMode ? '本地规则分析' : '后台分析'}
              </small>
            </div>
            <button className="cm-icon-button" aria-label="关闭助理" onClick={() => setAssistant(false)}>
              <X size={19} />
            </button>
          </header>
          <div className="cm-chat-body">
            <div className="cm-chat-welcome">
              <span>你好，我是青禾 🌱</span>
              <p>我可以根据当前模拟数据，帮你了解地块状态和今天的养护安排。</p>
            </div>
            {messages.map((m, i) => (
              <div key={i} className={`cm-chat-message ${m.role}`}>
                {m.plotLabel && <span className="cm-chat-plot">{m.plotLabel}</span>}
                <div>{m.text}</div>
                {m.runId && (
                  <button className="cm-chat-evidence" onClick={() => setRunId(m.runId!)}>
                    查看分析依据 <ChevronRight size={13} />
                  </button>
                )}
              </div>
            ))}
            {asking && (
              <div className="cm-chat-message assistant" role="status">
                正在读取观测并校验分析结果…
              </div>
            )}
            <div ref={assistantEnd} />
          </div>
          <div className="cm-chat-suggestions">
            {['今天哪里需要浇水？', '有哪些异常？', '当前地块土壤怎么样？'].map(q => (
              <button
                key={q}
                disabled={asking || backend.busy || backend.switching || !!backend.error}
                onClick={() => sendQuestion(q)}
              >
                {q}
              </button>
            ))}
          </div>
          <form
            onSubmit={e => {
              e.preventDefault();
              void sendQuestion();
            }}
          >
            <input
              ref={assistantInputRef}
              value={question}
              maxLength={1000}
              disabled={backend.switching}
              onChange={e => setQuestion(e.target.value)}
              placeholder={backend.switching ? '正在切换基地数据…' : '问问地块、天气或养护…'}
              aria-label="向演示助理提问"
            />
            <button
              type="submit"
              aria-label="发送问题"
              disabled={!question.trim() || asking || backend.busy || backend.switching || !!backend.error}
            >
              <Send size={17} />
            </button>
          </form>
          <small className="cm-chat-note">
            {offlineMode ? '浏览器本地规则分析 · 模拟数据 · 未调用大模型' : '后台规则分析 · 模拟数据 · 未调用大模型'}
          </small>
        </section>
      )}

      {drawer && (
        <div className="cm-modal-layer" onClick={() => setDrawer(null)}>
          <section
            className="cm-drawer"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={drawer === 'info' ? '演示说明' : '基地通知'}
          >
            <header>
              <h2>{drawer === 'info' ? '关于这个演示' : '基地通知'}</h2>
              <button ref={drawerCloseRef} className="cm-icon-button" aria-label="关闭面板" onClick={() => setDrawer(null)}>
                <X size={20} />
              </button>
            </header>
            {drawer === 'info' ? (
              <div className="cm-info">
                <span className="cm-info-sprout">
                  <Sprout size={40} />
                </span>
                <h3>青禾 · 种植监测</h3>
                <p>
                  复用胶林系统的 Harness 后台，面向咖啡、茶树和坚果（坚果示例采用澳洲坚果，实际品种待基地确认）提供种植监测演示。分析经过输入快照、规则生成、结果校验和运行记录保存。
                </p>
                <ul>
                  <li>支持一键切换咖啡、茶树、坚果基地与四种场景，查看同步变化。</li>
                  <li>展示基地与地块位置、面积、海拔，以及土壤温湿、pH、氮磷钾和降雨曲线。</li>
                  <li>包含浇水判断、病虫害巡检与指派-执行-反馈-复核任务闭环。</li>
                  <li>视频监控演示支持切换地块视角；现场监测入口支持海康萤石云与 NVR HLS 实时流接入。</li>
                </ul>
                <p>
                  {offlineMode
                    ? '当前为单文件离线演示包，规则分析在浏览器本地运行，操作记录保存在当前浏览器（存储受限时仅保留在当前页面）。真实基地观测请在联网环境打开现场监测入口。'
                    : '本页使用模拟指标、地点和阈值。现场监测入口显示已接入的观测与地块摄像头。处理记录和分析过程保存在后台，按当前访客独立保存；清除浏览器访问凭据后会作为新访客。'}
                </p>
              </div>
            ) : (
              <div className="cm-notifications">
                {snapshot.alerts.length ? (
                  snapshot.alerts.map(a => (
                    <button
                      key={a.id}
                      onClick={() => {
                        selectPlot(a.plotId);
                        navigate('care');
                        setDrawer(null);
                      }}
                    >
                      <span
                        className={`cm-care-icon ${
                          a.type === 'water' ? 'amber' : a.type === 'pest' ? 'red' : 'blue'
                        }`}
                      >
                        {a.type === 'water' ? (
                          <Droplets size={18} />
                        ) : a.type === 'pest' ? (
                          <Search size={18} />
                        ) : (
                          <CloudRain size={18} />
                        )}
                      </span>
                      <div>
                        <strong>{a.title}</strong>
                        <p>{a.detail}</p>
                        <small>{a.plotId} 区 · 当前模拟场景</small>
                      </div>
                      <ChevronRight size={16} />
                    </button>
                  ))
                ) : (
                  <div className="cm-empty">
                    <Check size={34} />
                    <h3>当前暂无待处理提醒</h3>
                    <p>所有地块的养护待办已处理。</p>
                  </div>
                )}
                {latestAction && (
                  <div className="cm-notification-done">
                    <Check size={17} />
                    <span>
                      最近处理：{latestAction.plot} 区 · {latestAction.action}
                    </span>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {runId && <HarnessDetail runId={runId} onClose={() => setRunId(null)} />}
      {toast && (
        <div className="cm-toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </div>
  );
}
