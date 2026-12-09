import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  CloudRain,
  Droplets,
  Eye,
  EyeOff,
  HelpCircle,
  LayoutDashboard,
  Leaf,
  Lock,
  MapPin,
  Plus,
  Radio,
  RefreshCw,
  Settings2,
  Sprout,
  Thermometer,
  Video,
} from 'lucide-react';
import { FieldAdminPanel } from './FieldAdminPanel';
import {FieldRecordExport, type RecordScope} from './FieldRecordExport';
import { FieldNotifications } from './FieldNotifications';
import { CareHistoryContent, ManualRecordForm } from './FieldCareHistory';
import { createCareWriter } from './fieldCareWrite';
import { FieldAssistantDrawer } from './FieldAssistantDrawer';
import { PlotCameraViewer } from './FieldExtraCameras';
import { TrendChart } from './Visuals';
import { metricConfigs } from './model';
import type { CropKey } from './model';
import {
  cropNames,
  cropOrder,
  effectiveFarmArea,
  registeredSensors,
  registeredPlantingTotals,
  readingIsStale,
  pestLabels,
  pestSummary,
  pestTaskTitle,
  recordModeLabels,
  showDate,
  showShortTime,
  taskKindLabels,
  taskStatusLabels,
  waterLabels,
  withUnit,
} from './fieldTypes';
import type {
  FieldFarm,
  FieldOverview,
  FieldPlot,
  FieldPlotDetailData,
  FieldRecord,
  FieldTask,
  FieldTaskHistory,
  Reading,
  PestReport,
} from './fieldTypes';
import './field-monitor.css';

type ApiProblem = { status: number; message: string };
type Resource<T> = { data: T | null; busy: boolean; error: ApiProblem | null; receivedAt: number | null };
type PlotViewName = 'readings' | 'video';
type FieldTab = 'overview' | 'plot' | 'video' | 'care' | 'notifications' | 'admin';

function fetchProblem(status: number): ApiProblem {
  if (status === 401 || status === 403) return { status, message: '查看口令无效或已失效，请重新输入。' };
  if (status === 404) return { status, message: '未找到现场接口或对应地块，请核对服务地址和地块配置。' };
  if (status === 503) return { status, message: '现场服务暂不可用，请联系基地管理员或稍后刷新。' };
  return { status, message: '读取现场数据失败，请稍后刷新。' };
}

function fieldAccessFromUrl() {
  const url = new URL(window.location.href);
  const separator = url.hash.indexOf('?');
  const params = new URLSearchParams(separator < 0 ? '' : url.hash.slice(separator + 1));
  const token = url.searchParams.get('token')?.trim() || params.get('token')?.trim() || '';
  url.searchParams.delete('token');
  if (params.has('token')) {
    params.delete('token');
    const query = params.toString();
    url.hash = url.hash.slice(0, separator) + (query ? '?' + query : '');
  }
  return { token, cleanPath: url.pathname + url.search + url.hash };
}

function useFieldResource<T>(path: string | null, token = '', pollMs = 0) {
  const [resource, setResource] = useState<Resource<T>>({ data: null, error: null, busy: Boolean(path), receivedAt: null });
  const loadRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!path) {
      setResource({ data: null, error: null, busy: false, receivedAt: null });
      return;
    }
    let active = true;
    let pending: AbortController | null = null;
    let refreshAfterPending = false;
    async function load() {
      if (!active || pending || !path) return;
      const controller = new AbortController();
      pending = controller;
      setResource(previous => ({ ...previous, busy: true }));
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(path, {
          headers: token ? { Authorization: 'Bearer ' + token } : {},
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal,
        });
        if (!active) return;
        if (!response.ok) {
          setResource(previous => ({ ...previous, busy: false, error: fetchProblem(response.status) }));
          return;
        }
        if (!response.headers.get('content-type')?.includes('application/json')) {
          setResource(previous => ({ ...previous, busy: false, error: fetchProblem(404) }));
          return;
        }
        const data: T = await response.json();
        if (active) setResource({ data, busy: false, error: null, receivedAt: Date.now() });
      } catch {
        if (active) {
          setResource(previous => ({
            ...previous,
            busy: false,
            error: {
              status: 0,
              message: controller.signal.aborted
                ? '现场服务响应超时，请刷新重试。'
                : '无法连接现场服务，请检查网络后刷新。',
            },
          }));
        }
      } finally {
        window.clearTimeout(timeout);
        pending = null;
        if (active && refreshAfterPending) {
          refreshAfterPending = false;
          void load();
        }
      }
    }
    loadRef.current = () => {
      if (pending) refreshAfterPending = true;
      else void load();
    };
    void load();
    const interval = pollMs ? window.setInterval(load, pollMs) : undefined;
    const resume = () => {
      if (document.visibilityState === 'visible') void load();
    };
    if (pollMs) document.addEventListener('visibilitychange', resume);
    return () => {
      active = false;
      loadRef.current = null;
      pending?.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [path, token, pollMs]);
  return { ...resource, refresh: () => loadRef.current?.() };
}

function ReadingMeta({ sample }: { sample: { sampledAt: string; source: string; stale?: boolean; validUntil?: string } }) {
  return (
    <div className="fm-meta">
      <div>来源 · {sample.source}</div>
      <time dateTime={sample.sampledAt}>末次上报 · {showDate(sample.sampledAt)}</time>
      {readingIsStale(sample) && <span className="fm-warn">数据已过期</span>}
    </div>
  );
}

function ReadingCard({ label, sample, unit = '' }: { label: string; sample?: Reading<string | number>; unit?: string }) {
  return (
    <div className={`fm-reading${sample && readingIsStale(sample) ? ' is-stale' : ''}${!sample ? ' is-empty' : ''}`}>
      <dt>{label}</dt>
      <dd>
        {sample ? (
          <>
            <div className="fm-reading-val">
              <strong>{sample.value}</strong>
              {unit && <span className="fm-unit">{unit}</span>}
            </div>
            <ReadingMeta sample={sample} />
            {sample.validFrom && sample.validTo && (
              <small className="fm-valid-window">
                预报覆盖 {showDate(sample.validFrom)} 至 {showDate(sample.validTo)}（北京时间）
              </small>
            )}
          </>
        ) : (
          <span className="fm-missing">暂无上报</span>
        )}
      </dd>
    </div>
  );
}

function OverviewReading({label, sample, unit}: {label: string; sample?: Reading<number>; unit: string}) {
  const stale = sample && readingIsStale(sample);
  return <div>
    <small>{label}</small>
    <b className={stale ? 'fm-warn' : undefined}>{stale ? '已过期' : sample ? sample.value + unit : '暂无上报'}</b>
    {sample && stale && <small>末次 {sample.value}{unit} · <time dateTime={sample.sampledAt}>{showDate(sample.sampledAt)}</time> · 来源 {sample.source}</small>}
  </div>;
}

function MoistureHistory({ samples }: { samples: Reading<number>[] }) {
  const [expanded, setExpanded] = useState(false);
  const recent = useMemo(() => [...samples].reverse(), [samples]);
  const chartSlice = useMemo(() => samples.filter(item => item.currentBinding !== false).slice(-24), [samples]);
  const chartPoints = useMemo(
    () =>
      chartSlice.map(item => ({
        label: showShortTime(item.sampledAt) || '--',
        value: Number(item.value),
        timestamp: Date.parse(item.sampledAt),
        source: item.source,
      })),
    [chartSlice],
  );
  const windowLabel = useMemo(() => {
    if (chartSlice.length < 2) return undefined;
    const first = showShortTime(chartSlice[0].sampledAt);
    const last = showShortTime(chartSlice[chartSlice.length - 1].sampledAt);
    return `最近 ${chartSlice.length} 条采样（${first} 至 ${last}，按真实时间排布）`;
  }, [chartSlice]);

  return (
    <section className="fm-panel">
      <div className="fm-heading">
        <h2>
          <Droplets size={19} />
          含水率历史
        </h2>
        {recent.length > 0 && <span className="fm-count">{recent.length} 条采样</span>}
      </div>
      {recent.length ? (
        <>
          {chartPoints.length >= 2 && (
            <div className="fm-history-chart">
              <TrendChart points={chartPoints} color="#3a7f9c" unit="%" windowLabel={windowLabel} />
            </div>
          )}
          <div className="fm-table-wrap">
            <table className="fm-history">
              <thead>
                <tr>
                  <th>采样时间</th>
                  <th>含水率</th>
                  <th>来源</th>
                </tr>
              </thead>
              <tbody>
                {(expanded ? recent : recent.slice(0, 6)).map((item, index) => (
                  <tr key={item.sampledAt + item.source + index}>
                    <td>
                      <time dateTime={item.sampledAt}>{showDate(item.sampledAt)}</time>
                    </td>
                    <td className="fm-num">{item.value}%</td>
                    <td>{item.source}{item.currentBinding === false && <small> · 非当前探头绑定，仅作历史</small>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {recent.length > 6 && (
            <button className="fm-secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? '收起较早记录' : `查看其余 ${recent.length - 6} 条记录`}
            </button>
          )}
        </>
      ) : (
        <p className="fm-note">暂无该地块的含水率采样记录。</p>
      )}
    </section>
  );
}

function WeatherDateBanner({ overview, farm, receivedAt }: { overview: FieldOverview; farm: FieldFarm | null; receivedAt?: number | null }) {
  const now = Date.parse(overview.serverTime) + (receivedAt ? Math.max(0, Date.now() - receivedAt) : 0);
  const weather = farm?.weatherSummary;
  const current = weather?.current && now < Date.parse(weather.current.validUntil) ? weather.current : null;
  const forecast = weather?.forecast && now < Date.parse(weather.forecast.validUntil) ? weather.forecast : null;
  const date = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', dateStyle:'full'}).format(now);
  return (
    <section className="fm-weather-banner" aria-label="今日日期与当地天气">
      <div className="fm-weather-date">
        <CalendarDays size={18} />
        <div>
          <strong>{date}（北京时间）</strong>
          <span>{farm ? [farm.name, farm.location].filter(Boolean).join(' · ') : '尚未选择基地'}</span>
        </div>
      </div>
      <div className="fm-weather-live">
        {current ? <div className="fm-weather-group">
          <div>{current.condition && <span className="fm-weather-pill"><CloudRain size={14} />{current.condition}</span>}
            {current.airTemp != null && <span className="fm-weather-pill"><Thermometer size={14} />气温 {current.airTemp}°C</span>}
            {current.humidity != null && <span className="fm-weather-pill"><Droplets size={14} />湿度 {current.humidity}%</span>}</div>
          <small>{current.kind === 'model' ? '当前天气 · 模式估算' : '当地实况 · 现场上报'} · {showShortTime(current.sampledAt)} · {current.source}</small>
        </div> : <span className="fm-weather-empty">当地实况待上报</span>}
        {forecast && <div className="fm-weather-group">
          <span className="fm-weather-pill">{Math.abs(now - Date.parse(forecast.validFrom)) <= 3_600_000 ? '未来24h预计降水' : '原24h时段预计降水'} {forecast.value} mm</span>
          <small>覆盖 {showShortTime(forecast.validFrom)} 至 {showShortTime(forecast.validTo)}</small>
          <small>起报 {showShortTime(forecast.sampledAt)} · {forecast.source}</small>
        </div>}
      </div>
    </section>
  );
}

function PestHistoryPage({ path, token, page, onBack, onNext }: {
  path:string; token:string; page:number; onBack:()=>void; onNext:(cursor:string)=>void;
}) {
  const { data, error, busy, refresh } = useFieldResource<{items:PestReport[]; nextCursor:string | null}>(path,token);
  if (error) return <p role="alert">{error.message} <button className="fm-link-btn" onClick={refresh}>重试</button></p>;
  if (!data) return <p role="status">正在读取巡查记录…</p>;
  return <>
    {data.items.length ? <ol className="fm-record-list">
      {data.items.map(r => <li className="fm-record-item" key={r.sampledAt + '/' + r.source}>
        <div><b>{pestLabels[r.status]}</b> · {r.source} · <time dateTime={r.sampledAt}>{showDate(r.sampledAt)}</time></div>
        <p>{r.finding}</p>
        {readingIsStale(r) && <span className="fm-warn">巡查已过 7 天</span>}
        {r.conflict && <span className="fm-warn"> 同时刻来源结论冲突</span>}
      </li>)}
    </ol> : <p className="fm-note">暂无该地块的巡查记录。</p>}
    <div className="fm-actions">
      <button type="button" className="fm-secondary" disabled={busy || page === 1} onClick={onBack}>上一页</button>
      <span>第 {page} 页</span>
      <button type="button" className="fm-secondary" disabled={busy || !data.nextCursor}
        onClick={() => data.nextCursor && onNext(data.nextCursor)}>下一页</button>
    </div>
  </>;
}

function PestTimeline({ farmId, plotId, token }: {farmId:string; plotId:string; token:string}) {
  const [open,setOpen] = useState(false);
  const [cursors,setCursors] = useState<string[]>([]);
  const query = new URLSearchParams({farmId,plotId});
  const cursor = cursors.at(-1);
  if (cursor) query.set('cursor',cursor);
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>巡查时间线</summary>
    {open && <PestHistoryPage key={query.toString()} path={'/api/field/pest-history?' + query} token={token}
      page={cursors.length + 1} onBack={() => setCursors(p => p.slice(0,-1))} onNext={next => setCursors(p => [...p,next])} />}
  </details>;
}

function PlotDetailSection({
  farm,
  plot,
  token,
  onExit,
  onOpenVideo,
}: {
  farm: FieldFarm;
  plot: FieldPlot;
  token: string;
  onExit: (reason: string) => void;
  onOpenVideo: () => void;
}) {
  const query = new URLSearchParams({ farmId: farm.id, plotId: plot.id });
  const result = useFieldResource<FieldPlotDetailData>('/api/field/plot?' + query, token, 30000);
  const { data, error } = result;
  useEffect(() => {
    if (error && [401, 403].includes(error.status)) onExit(error.message);
  }, [error, onExit]);
  if (error?.status === 401 || error?.status === 403) return null;

  const decisionState = error ? 'unknown' : data?.irrigation.state ?? 'unknown';
  const baseArea = effectiveFarmArea(farm);

  return (
    <>
      {error && (
        <p className="fm-alert" role="alert">
          {error.message}
          {data && ' 下方保留上次成功读取的记录。'}
        </p>
      )}
      {data && (
        <section className={`fm-panel fm-decision fm-decision--${decisionState}`}>
          <div className="fm-heading">
            <h2>
              {decisionState === 'water' ? (
                <Droplets size={19} />
              ) : decisionState === 'hold' ? (
                <CloudRain size={19} />
              ) : decisionState === 'ok' ? (
                <CheckCircle2 size={19} />
              ) : (
                <HelpCircle size={19} />
              )}
              浇水与养护判断
            </h2>
            <div className="fm-actions">
              <button type="button" className="fm-secondary" onClick={onOpenVideo}>
                <Video size={15} />
                查看监控
              </button>
              <button className="fm-secondary" disabled={result.busy} onClick={result.refresh}>
                <RefreshCw size={15} className={result.busy ? 'ct-spin' : ''} />
                {result.busy ? '读取中' : '刷新'}
              </button>
            </div>
          </div>
          <h3>{error ? '当前建议待刷新' : waterLabels[data.irrigation.state]}</h3>
          <p>{error ? '连接恢复后再核对地块的含水率和降雨预报。' : data.irrigation.reason}</p>
          <div className="fm-settings">
            <span>
              补水含水率阈值 <b>{withUnit(plot.moistureThreshold, '%')}</b>
            </span>
            <span>
              恢复达标阈值 <b>{withUnit(plot.recoveryMoistureThreshold ?? plot.moistureThreshold, '%')}</b>
            </span>
            <span>
              暂缓补水预报雨量 <b>{withUnit(plot.rainHoldMm, 'mm/24h')}</b>
            </span>
          </div>
          {data.metrics.moisture && (
            <div className="fm-sample-time">
              水分采样 · {showDate(data.metrics.moisture.sampledAt)} · {data.metrics.moisture.source}
              {readingIsStale(data.metrics.moisture) && <span className="fm-warn"> · 已过期</span>}
            </div>
          )}
        </section>
      )}

      {data && data.openTasks.length > 0 && (
        <section className="fm-panel fm-plot-tasks-box">
          <h2>
            <AlertTriangle size={18} />
            当前地块待处理养护任务（{data.openTasks.length}）
          </h2>
          <div className="fm-task-mini-list">
            {data.openTasks.map(task => (
              <div key={task.id} className="fm-task-mini-item">
                <span className={`fm-kind-badge fm-kind--${task.kind}`}>{taskKindLabels[task.kind]}</span>
                <div>
                  <strong>{pestTaskTitle(task,data)}</strong>
                  <p>{task.reason}</p>
                  <small>触发时间：{showDate(task.triggeredAt)}</small>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="fm-panel fm-plot">
        <div className="fm-heading">
          <h2>
            <MapPin size={19} />
            {plot.name} · 地块与基地档案
          </h2>
          {!data && (
            <button className="fm-secondary" disabled={result.busy} onClick={result.refresh}>
              <RefreshCw size={15} className={result.busy ? 'ct-spin' : ''} />
              {result.busy ? '读取中' : '刷新数据'}
            </button>
          )}
        </div>
        <dl className="fm-facts">
          <div>
            <dt>地块位置</dt>
            <dd>{plot.location}</dd>
          </div>
          <div>
            <dt>本地块面积</dt>
            <dd>{withUnit(plot.area, '亩')}</dd>
          </div>
          <div>
            <dt>地块海拔</dt>
            <dd>{withUnit(plot.elevation, 'm')}</dd>
          </div>
          <div>
            <dt>种植数量</dt>
            <dd>{plot.plantCount == null ? '未登记' : plot.plantCount.toLocaleString('zh-CN')}</dd>
          </div>
          <div>
            <dt>数量单位</dt>
            <dd>{plot.plantUnit || '未登记'}</dd>
          </div>
          <div>
            <dt>土壤基本情况</dt>
            <dd>{plot.soilNote || '待补充'}</dd>
          </div>
          <div>
            <dt>所属基地</dt>
            <dd>{farm.name}</dd>
          </div>
          <div>
            <dt>所属基地总面积</dt>
            <dd>{withUnit(baseArea, '亩')}</dd>
          </div>
          <div>
            <dt>绑定传感器</dt>
            <dd>{registeredSensors(plot).map(sensor => [sensor.deviceId,sensor.model,sensor.protocol].filter(Boolean).join(' · ')).filter(Boolean).join('；') || '待绑定'}
              {!registeredSensors(plot).some(sensor => sensor.deviceId) && <small> · 来源未绑定设备档案</small>}</dd>
          </div>
        </dl>
      </section>

      <p className="fm-poll">
        每 30 秒自动刷新 · 时间为北京时间
        {result.receivedAt && ` · 最近成功读取 ${showDate(result.receivedAt)}`}
      </p>

      {!data && !error && (
        <p role="status" className="fm-note">
          正在读取该地块的现场数据…
        </p>
      )}

      {data && (
        <>
          <section className="fm-panel">
            <h2>
              <Radio size={19} />
              土壤与环境实测
            </h2>
            <dl className="fm-readings">
              {metricConfigs.map(metric => (
                <ReadingCard key={metric.key} label={metric.label} unit={metric.unit} sample={data.metrics[metric.key]} />
              ))}
            </dl>
          </section>

          <section className="fm-panel">
            <h2>
              <CloudRain size={19} />
              当地天气与预报
            </h2>
            <dl className="fm-readings fm-readings--two">
              <ReadingCard label={data.weather.currentWeather?.value.kind === 'model' ? '当前天气（模式估算）' : '现场天气'}
                sample={data.weather.currentWeather ? {...data.weather.currentWeather,value:data.weather.currentWeather.value.condition} : data.weather.condition} />
              <ReadingCard label="未来 24 小时降雨" unit="mm" sample={data.weather.forecastRain} />
            </dl>
          </section>

          <section className="fm-panel">
            <h2>
              <Leaf size={19} />
              病虫害检测
            </h2>
            <div className="fm-pest-body">
              <strong>{pestSummary(data.pest,data.lastPestAnomaly)}</strong>
              {data.pest?.reports?.length ? <ul className="fm-pest-conflicts">
                {data.pest.reports.map(report => <li key={report.source}>
                  <b>{pestLabels[report.status]}</b> · {report.source} · {report.finding}
                </li>)}
              </ul> : data.pest && <p>{data.pest.finding}</p>}
            </div>
            <PestTimeline farmId={farm.id} plotId={plot.id} token={token} />
          </section>

          <MoistureHistory samples={data.history} />

          {data.records.length > 0 && (
            <section className="fm-panel">
              <div className="fm-heading">
                <h2>
                  <ClipboardList size={19} />
                  本地块最近处理记录
                </h2>
                <span className="fm-count">{data.records.length} 条</span>
              </div>
              <div className="fm-record-list">
                {data.records.slice(0, 6).map(rec => (
                  <div key={rec.id} className="fm-record-item">
                    <div className="fm-record-head">
                      <span className={`fm-mode-badge fm-mode--${rec.mode}`}>{recordModeLabels[rec.mode]}</span>
                      <time>{showDate(rec.recordedAt)}</time>
                    </div>
                    <p>{rec.summary}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

type ArchiveKind = 'samples' | 'tasks' | 'records';
type ArchiveSample = {
  field: string; source: string; sampledAt: string;
  value: string | number | {value?: number; validFrom?: string; validTo?: string; status?: keyof typeof pestLabels; finding?: string;
    kind?: string; condition?: string; airTemp?: number; humidity?: number};
};
type ArchivePage = {
  farmId: string; plotId: string; farmName: string | null; plotName: string; retiredAt: string | null;
  samples?: ArchiveSample[]; tasks?: FieldTask[]; records?: FieldRecord[]; nextOffset: number | null;
};

function archivedReading(sample: ArchiveSample) {
  const {field, value} = sample;
  if (field === 'pest' && typeof value === 'object') {
    return ['病虫害巡查', value.status && pestLabels[value.status], value.finding].filter(Boolean).join(' · ');
  }
  if (field === 'forecastRain') {
    if (typeof value === 'object') {
      const window = value.validFrom && value.validTo ? `（${showDate(value.validFrom)} 至 ${showDate(value.validTo)}）` : '';
      return `未来24小时降雨 ${value.value} mm${window}`;
    }
    return `未来24小时降雨 ${value} mm`;
  }
  if (field === 'condition') return `天气状况 · ${value}`;
  if (field === 'currentWeather' && typeof value === 'object') {
    return `${value.kind === 'model' ? '模式估算' : '现场天气'} · ${value.condition} · 气温 ${value.airTemp}°C · 湿度 ${value.humidity}%`;
  }
  const metric = metricConfigs.find(item => item.key === field);
  return `${metric?.label ?? field} ${value}${metric?.unit ?? ''}`;
}

function CareHistoryLink({taskId, admin, token, label, onChanged}: {
  taskId:string; admin:boolean; token:string; label:string; onChanged:()=>void;
}) {
  const [open,setOpen] = useState(false);
  const base = admin ? '/api/field/admin/task-history?' : '/api/field/task-history?';
  const res = useFieldResource<FieldTaskHistory>(open ? base + new URLSearchParams({taskId}) : null,token,30_000);
  return <div className={open ? 'fm-care-link is-open' : 'fm-care-link'}>
    <button type="button" className="fm-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起关联详情' : label}</button>
    {open && (res.error ? <p role="alert">{res.error.message} <button type="button" onClick={res.refresh}>重试</button></p>
      : res.data?.task?.id === taskId ? <CareHistoryContent data={res.data} admin={admin} token={token}
        onChanged={() => {res.refresh();onChanged();}}/> : <p role="status">正在读取关联详情…</p>)}
  </div>;
}

function RetiredPlotHistory({farmId, plotId, kind, offset, admin, token, onPage, onChanged}: {
  farmId: string; plotId: string; kind: ArchiveKind; offset: number; admin: boolean; token: string;
  onPage: (kind: ArchiveKind, offset: number) => void;
  onChanged: () => void;
}) {
  const query = new URLSearchParams({farmId, plotId, kind, offset:String(offset)});
  const path = admin ? '/api/field/admin/plot-history' : '/api/field/plot-history';
  const resource = useFieldResource<ArchivePage>(path + '?' + query, token);
  const {data, error} = resource;
  const kinds = {samples:'历史采样', tasks:'养护任务', records:'处理记录'} as const;
  return <>
    <div className="fm-filter-row">
      {(Object.keys(kinds) as ArchiveKind[]).map(key => <button type="button" className="fm-chip" key={key}
        aria-pressed={key === kind} onClick={() => onPage(key, 0)}>{kinds[key]}</button>)}
    </div>
    {error ? <div role="alert">{error.message} <button type="button" className="fm-secondary" onClick={resource.refresh}>重试</button></div>
      : !data ? <p role="status">正在读取退役档案…</p> : <>
        <p><b>{data.farmName ?? farmId} · {data.plotName}</b> · {data.retiredAt ? `退役于 ${showDate(data.retiredAt)}` : '退役时间未留存'}</p>
        <div className="fm-record-list">
          {data.samples?.map(row => <div className="fm-record-item" key={JSON.stringify([row.sampledAt,row.field,row.source,row.value])}>
            <b>{archivedReading(row)}</b><p>{showDate(row.sampledAt)} · {row.source}</p>
          </div>)}
          {data.tasks?.map(task => <div className="fm-record-item" key={task.id}>
            <b>{task.title} · {taskStatusLabels[task.status]}</b><p>{showDate(task.triggeredAt)} · {task.reason}</p>
            {task.resolutionNote && <p>{task.resolutionNote}</p>}
            <CareHistoryLink taskId={task.id} admin={admin} token={token} label="查看关联记录与依据" onChanged={onChanged} />
          </div>)}
          {data.records?.map(record => <div className="fm-record-item" key={record.id}>
            <b>{record.summary}</b><p>{showDate(record.recordedAt)} · {recordModeLabels[record.mode]}</p>
            {record.taskId && <CareHistoryLink taskId={record.taskId} admin={admin} token={token} label="查看所属任务" onChanged={onChanged} />}
          </div>)}
        </div>
        {!data[kind]?.length && <p className="fm-note">此地块暂无{kinds[kind]}。</p>}
        {(offset > 0 || data.nextOffset !== null) && <div className="fm-actions">
          <button type="button" className="fm-secondary" disabled={offset === 0} onClick={() => onPage(kind, Math.max(0,offset-100))}>上一页</button>
          <span>第 {Math.floor(offset / 100) + 1} 页</span>
          <button type="button" className="fm-secondary" disabled={data.nextOffset === null}
            onClick={() => { if (data.nextOffset !== null) onPage(kind,data.nextOffset); }}>下一页</button>
        </div>}
      </>}
  </>;
}

function FieldWorkspace({
  token,
  admin,
  onExit,
  initialView = 'readings',
  assistantOpen,
  onOpenAssistant,
  onCloseAssistant,
}: {
  token: string;
  admin: boolean;
  onExit: (reason: string) => void;
  initialView?: PlotViewName;
  assistantOpen: boolean;
  onOpenAssistant: () => void;
  onCloseAssistant: () => void;
}) {
  const readBase = admin ? '/api/field/admin/' : '/api/field/';
  const overviewRes = useFieldResource<FieldOverview>(readBase + 'overview', token, 30_000);
  const overview = overviewRes.data;

  const [crop, setCrop] = useState<CropKey>('coffee');
  const [tab, setTab] = useState<FieldTab>(admin ? 'admin' : initialView === 'video' ? 'video' : 'overview');
  const [selectedFarmId, setSelectedFarmId] = useState('');
  const [selectedPlotId, setSelectedPlotId] = useState('');
  const adminToken = admin ? token : '';
  const canWrite = Boolean(adminToken);
  const adminFarms = useFieldResource<{farms: FieldFarm[]}>(
    canWrite ? '/api/field/admin/farms' : null, adminToken, 30_000,
  );
  const [taskFilter, setTaskFilter] = useState<'open' | 'resolved' | 'review' | 'all'>('open');
  const [archive, setArchive] = useState<{key:string; kind:ArchiveKind; offset:number}>({key:'',kind:'samples',offset:0});
  const [bannerMsg, setBannerMsg] = useState('');
  const [careBusy, setCareBusy] = useState(false);
  const [writer] = useState(createCareWriter);
  const [manualTaskOpen, setManualTaskOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [manualCloseOnly,setManualCloseOnly] = useState(true);
  const [manualKind, setManualKind] = useState<'spray' | 'inspect' | 'water'>('spray');
  const [manualTitle, setManualTitle] = useState('');
  const [manualReason, setManualReason] = useState('');
  const [completingTaskId, setCompletingTaskId] = useState<string | null>(null);
  const [completeOperator, setCompleteOperator] = useState('现场人员');
  const [completeNote, setCompleteNote] = useState('');

  useEffect(() => {
    if (adminFarms.error && [401, 403].includes(adminFarms.error.status)) {
      onExit('管理员口令已失效，请重新解锁。');
    }
  }, [adminFarms.error, onExit]);

  useEffect(() => {
    if (initialView === 'video') setTab('video');
  }, [initialView]);

  useEffect(() => {
    if (overviewRes.error && [401, 403].includes(overviewRes.error.status)) {
      onExit(admin ? '管理员口令已失效，请重新解锁。' : overviewRes.error.message);
    }
  }, [overviewRes.error, onExit, admin]);

  const allFarms = overview?.farms ?? [];
  const cropFarms = useMemo(() => allFarms.filter(f => f.crop === crop), [allFarms, crop]);
  const currentFarm = useMemo(
    () => cropFarms.find(f => f.id === selectedFarmId) ?? cropFarms[0] ?? null,
    [cropFarms, selectedFarmId],
  );
  const currentPlot = useMemo(
    () => currentFarm?.plots.find(p => p.id === selectedPlotId) ?? currentFarm?.plots[0] ?? null,
    [currentFarm, selectedPlotId],
  );

  const cropTasks = useMemo(
    () => (overview?.tasks ?? []).filter(t => t.crop === crop),
    [overview, crop],
  );
  const openCropTasks = useMemo(() => cropTasks.filter(t => t.status === 'open'), [cropTasks]);
  const pendingTasks = useMemo(() => (overview?.pendingReviews ?? cropTasks.filter(t => t.reviewPending))
    .filter(t => t.crop === crop),[overview,crop,cropTasks]);
  const filteredTasks = useMemo(() => {
    if (taskFilter === 'review') return pendingTasks;
    if (taskFilter === 'open') return openCropTasks;
    if (taskFilter === 'resolved') return cropTasks.filter(t => t.status === 'resolved_auto' || t.status === 'resolved_manual');
    return cropTasks;
  }, [cropTasks, openCropTasks, pendingTasks, taskFilter]);

  const recordRes = useFieldResource<{records: FieldRecord[]}>(
    tab === 'care' ? readBase + 'records?crop=' + crop : null, token, 30_000,
  );
  const scopeRes = useFieldResource<{crop:string;scopes:RecordScope[]}>(
    tab === 'care' ? readBase + 'records?format=scopes&crop=' + crop : null, token, 30_000,
  );
  const cropRecords = (recordRes.data?.records ?? overview?.records ?? []).filter(record => record.crop === crop);
  function refreshCare() { overviewRes.refresh(); recordRes.refresh(); }
  const archives = new Map<string, {farmId:string; plotId:string; label:string}>();
  for (const farm of cropFarms) {
    for (const plotId of farm.retiredPlotIds ?? []) {
      archives.set(farm.id + '/' + plotId, {farmId:farm.id, plotId, label:`${farm.name}（${farm.id}） · ${plotId}`});
    }
  }
  for (const row of [...cropTasks, ...cropRecords]) {
    if (!row.plotRetired) continue;
    archives.set(row.farmId + '/' + row.plotId, {farmId:row.farmId, plotId:row.plotId,
      label:`${row.farmName ?? row.farmId}（${row.farmId}） · ${row.plotName ?? row.plotId}（${row.plotId}）`});
  }
  const selectedArchive = archives.get(archive.key);

  function openArchive(farmId:string, plotId:string, kind:ArchiveKind) {
    setArchive({key:farmId + '/' + plotId, kind, offset:0});
    if (typeof document !== 'undefined') document.getElementById('fm-retired-history')?.scrollIntoView({block:'start'});
  }

  const waterAdvicePlots = useMemo(
    () =>
      cropFarms.flatMap(farm =>
        farm.plots
          .filter(
            plot =>
              plot.irrigation?.state === 'water' &&
              !(plot.openTasks ?? []).some(task => task.kind === 'water'),
          )
          .map(plot => ({ farm, plot })),
      ),
    [cropFarms],
  );

  const farmNameMap = useMemo(() => new Map(allFarms.map(f => [f.id, f.name])), [allFarms]);
  const plotNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of allFarms) {
      for (const p of f.plots) map.set(`${f.id}/${p.id}`, p.name);
    }
    return map;
  }, [allFarms]);

  const currentCropSummary = overview?.cropSummaries?.[crop] ?? {
    crop,
    label: cropNames[crop],
    baseCount: cropFarms.length,
    plotCount: cropFarms.reduce((sum, f) => sum + f.plots.length, 0),
    totalArea: cropFarms.reduce((sum, f) => sum + effectiveFarmArea(f), 0),
    openTaskCount: openCropTasks.length,
    waterTaskCount: openCropTasks.filter(t => t.kind === 'water').length,
    sprayTaskCount: openCropTasks.filter(t => t.kind === 'spray').length,
  };

  function taskPlot(task: FieldTask) {
    return cropFarms.find(f => f.id === task.farmId)?.plots.find(p => p.id === task.plotId);
  }

  function jumpToPlot(farmId: string, plotId: string, targetTab: 'plot' | 'video' = 'plot') {
    setSelectedFarmId(farmId);
    setSelectedPlotId(plotId);
    setTab(targetTab);
  }

  function openCompleteTask(task: FieldTask) {
    if (!canWrite) return;
    setCompletingTaskId(task.id);
    setCompleteOperator('现场人员');
    setCompleteNote('');
  }

  async function submitCompleteTask(event: FormEvent, task: FieldTask) {
    event.preventDefault();
    if (!canWrite || writer.busy) return;
    setCareBusy(true);
    try {
      const saved = await writer.submit('tasks/complete',adminToken,{
        taskId:task.id,operator:completeOperator.trim() || '现场人员',note:completeNote.trim() || undefined,
      });
      if (!saved) return;
      setCompletingTaskId(null);
      setBannerMsg(`已将「${task.title}」标记为人工完成，并自动写入处理记录。`);
      overviewRes.refresh();
      recordRes.refresh();
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : '操作失败。');
    } finally {
      setCareBusy(false);
    }
  }

  async function submitManualTask(event: FormEvent) {
    event.preventDefault();
    if (!canWrite || writer.busy || !currentFarm || !currentPlot) return;
    setCareBusy(true);
    try {
      const saved = await writer.submit('tasks',adminToken,{farmId:currentFarm.id,plotId:currentPlot.id,
        kind:manualKind,title:manualTitle.trim(),reason:manualReason.trim(),manualCloseOnly:manualKind === 'inspect' || manualCloseOnly});
      if (!saved) return;
      setManualTaskOpen(false);
      setManualTitle('');
      setManualReason('');
      setManualCloseOnly(true);
      setBannerMsg(`已为「${currentPlot.name}」登记养护任务。`);
      overviewRes.refresh();
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : '新建任务失败。');
    } finally {
      setCareBusy(false);
    }
  }

  if (!overview && overviewRes.error) {
    return (
      <section className="fm-panel">
        <p role="alert" className="fm-alert">
          {overviewRes.error.message}
        </p>
        <button className="fm-secondary" onClick={overviewRes.refresh} disabled={overviewRes.busy}>
          重新连接
        </button>
      </section>
    );
  }

  if (!overview) {
    return (
      <section className="fm-panel">
        <p role="status">正在读取孟定基地与现场实时监测数据…</p>
      </section>
    );
  }

  return (
    <>
      {!admin && <WeatherDateBanner overview={overview} farm={currentFarm} receivedAt={overviewRes.receivedAt} />}

      <section className="fm-crop-switcher" aria-label="切换作物">
        {cropOrder.map(cropKey => {
          const summary = overview.cropSummaries[cropKey];
          const active = crop === cropKey;
          return (
            <button
              key={cropKey}
              type="button"
              aria-pressed={active}
              className={`fm-crop-pill${active ? ' is-active' : ''}`}
              onClick={() => {
                setCrop(cropKey);
                setSelectedFarmId('');
                setSelectedPlotId('');
                setManualTaskOpen(false);
                setReportOpen(false);
              }}
            >
              <div className="fm-crop-pill-top">
                <strong>{cropNames[cropKey]}</strong>
                {summary.openTaskCount > 0 && (
                  <span className="fm-crop-badge">{summary.openTaskCount} 待办</span>
                )}
              </div>
              <span className="fm-crop-pill-sub">
                {summary.plotCount} 块地 · {summary.totalArea} 亩
              </span>
            </button>
          );
        })}
      </section>

      <nav className="fm-workspace-nav" aria-label="功能切换">
        {!admin && (
          <>
            <button type="button" aria-pressed={tab === 'overview'} onClick={() => setTab('overview')}>
              <LayoutDashboard size={15} />
              基地概览
            </button>
            <button type="button" aria-pressed={tab === 'plot'} onClick={() => setTab('plot')}>
              <Droplets size={15} />
              地块监测
            </button>
            <button type="button" aria-pressed={tab === 'video'} onClick={() => setTab('video')}>
              <Video size={15} />
              实时监控
            </button>
          </>
        )}
        <button type="button" aria-pressed={tab === 'care'} onClick={() => setTab('care')}>
          <ClipboardList size={15} />
          养护与记录
          {openCropTasks.length > 0 && <span className="fm-nav-dot">{openCropTasks.length}</span>}
        </button>
        <button type="button" aria-pressed={tab === 'notifications'} onClick={() => setTab('notifications')}>待办通知</button>
        {admin && <button type="button" aria-pressed={tab === 'admin'} onClick={() => setTab('admin')}>
          <Settings2 size={15} />
          后台管理
        </button>}
      </nav>

      {bannerMsg && (
        <div className="fm-ok-msg fm-banner-toast" role="status">
          <CheckCircle2 size={15} />
          <span>{bannerMsg}</span>
          <button type="button" className="fm-link-btn" onClick={() => setBannerMsg('')}>
            知道了
          </button>
        </div>
      )}

      {overviewRes.error && (
        <p className="fm-alert" role="alert">
          后台数据刷新失败，当前展示最近一次成功读取的数据。
        </p>
      )}

      {tab === 'notifications' && <FieldNotifications farm={currentFarm} admin={admin} token={token} />}
      {tab === 'overview' && (
        <>
          <section className="fm-kpi-grid" aria-label="当前作物概览">
            <div className="fm-kpi-card">
              <span>{cropNames[crop]}基地数</span>
              <strong>{currentCropSummary.baseCount}</strong>
              <small>各基地面积独立统计</small>
            </div>
            <div className="fm-kpi-card">
              <span>地块总数</span>
              <strong>{currentCropSummary.plotCount}</strong>
            </div>
            <div className="fm-kpi-card">
              <span>总种植面积</span>
              <strong>
                {currentCropSummary.totalArea} <em>亩</em>
              </strong>
              <small>按所属地块面积自动汇总</small>
            </div>
            <div className={`fm-kpi-card${currentCropSummary.openTaskCount > 0 ? ' is-alert' : ''}`}>
              <span>待养护事项</span>
              <strong>{currentCropSummary.openTaskCount}</strong>
              <small>
                补水 {currentCropSummary.waterTaskCount} · 打药/排查 {currentCropSummary.sprayTaskCount}
              </small>
            </div>
          </section>

          <section className="fm-panel">
            <div className="fm-heading">
              <h2>
                <AlertTriangle size={18} />
                {cropNames[crop]}今日需关注地块
              </h2>
              <div className="fm-actions">
                <button type="button" className="fm-secondary" onClick={onOpenAssistant}>
                  <Bot size={15} />
                  问助手今日全作物安排
                </button>
                <button
                  type="button"
                  className="fm-secondary"
                  disabled={overviewRes.busy}
                  onClick={overviewRes.refresh}
                >
                  <RefreshCw size={14} className={overviewRes.busy ? 'ct-spin' : ''} />
                  刷新
                </button>
              </div>
            </div>
            {pendingTasks.length > 0 && <div className="fm-attention-item">
              <b className="fm-warn">{pendingTasks.length} 项结案依据存在冲突，待人工复核</b>
              <button type="button" className="fm-secondary" onClick={() => {setTab('care');setTaskFilter('review');}}>查看待复核任务</button>
            </div>}
            {openCropTasks.length === 0 && waterAdvicePlots.length === 0 ? (
              <p className="fm-note">
                当前「{cropNames[crop]}」暂无待处理养护任务。传感器若监测到缺水或病虫害，系统会自动生成待办提醒。
              </p>
            ) : (
              <div className="fm-attention-list">
                {openCropTasks.map(task => (
                  <div key={task.id} className="fm-attention-item">
                    <div className="fm-attention-main">
                      <div className="fm-attention-top">
                        <span className={`fm-kind-badge fm-kind--${task.kind}`}>{taskKindLabels[task.kind]}</span>
                        <strong>{pestTaskTitle(task,taskPlot(task))}</strong>
                        <span className="fm-code-tag">{farmNameMap.get(task.farmId) ?? task.farmId}</span>
                      </div>
                      <p>{task.reason}</p>
                      <small>触发时间：{showDate(task.triggeredAt)}</small>
                    </div>
                    <div className="fm-actions">
                      <button
                        type="button"
                        className="fm-secondary"
                        onClick={() => jumpToPlot(task.farmId, task.plotId, 'plot')}
                      >
                        看地块
                      </button>
                      <button
                        type="button"
                        className="fm-secondary"
                        onClick={() => jumpToPlot(task.farmId, task.plotId, 'video')}
                      >
                        看监控
                      </button>
                    </div>
                  </div>
                ))}
                {waterAdvicePlots.map(({ farm, plot }) => (
                  <div key={`advice-${farm.id}-${plot.id}`} className="fm-attention-item">
                    <div className="fm-attention-main">
                      <div className="fm-attention-top">
                        <span className="fm-kind-badge fm-kind--water">补水建议</span>
                        <strong>{plot.name} 建议补水</strong>
                        <span className="fm-code-tag">{farm.name}</span>
                      </div>
                      <p>{plot.irrigation?.reason}</p>
                    </div>
                    <div className="fm-actions">
                      <button
                        type="button"
                        className="fm-secondary"
                        onClick={() => jumpToPlot(farm.id, plot.id, 'plot')}
                      >
                        看地块
                      </button>
                      <button
                        type="button"
                        className="fm-secondary"
                        onClick={() => jumpToPlot(farm.id, plot.id, 'video')}
                      >
                        看监控
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {cropFarms.length === 0 ? (
            <section className="fm-panel">
              <h2>暂无「{cropNames[crop]}」基地档案</h2>
            </section>
          ) : (
            cropFarms.map(farm => (
              <section key={farm.id} className="fm-panel">
                <div className="fm-heading">
                  <div>
                    <h2>
                      <MapPin size={18} />
                      {farm.name}
                    </h2>
                    <p className="fm-note">
                      {farm.location} · 海拔 {farm.elevation} m · 基地总面积{' '}
                      <b>{effectiveFarmArea(farm)} 亩</b>（共 {farm.plots.length} 个地块）
                    </p>
                    <p className="fm-note">已登记种植数量：{registeredPlantingTotals(farm.plots)}</p>
                  </div>
                </div>

                {farm.plots.length === 0 ? (
                  <p className="fm-note">该基地暂无地块档案。</p>
                ) : (
                  <div className="fm-plot-grid">
                    {farm.plots.map(plot => {
                      const irrState = plot.irrigation?.state ?? 'unknown';
                      const openCount = plot.openTasks?.length ?? 0;
                      const hasCam = Boolean(plot.camera || plot.additionalCameras?.length);
                      return (
                        <article
                          key={plot.id}
                          className={`fm-plot-card${openCount > 0 ? ' is-alert' : ''}`}
                          onClick={() => jumpToPlot(farm.id, plot.id, 'plot')}
                        >
                          <div className="fm-plot-card-head">
                            <strong>{plot.name}</strong>
                            <span className={`fm-status-pill fm-status--${openCount > 0 ? 'water' : irrState}`}>
                              {openCount > 0 ? `${openCount} 项待养护` : waterLabels[irrState]}
                            </span>
                          </div>
                          <div className="fm-plot-card-meta">
                            <span>面积 {plot.area} 亩</span>
                            <span>海拔 {plot.elevation} m</span>
                            <span>{hasCam ? '已配监控' : '未配监控'}</span>
                            {!registeredSensors(plot).some(sensor => sensor.deviceId) && <span>来源未绑定设备档案</span>}
                          </div>
                          <div className="fm-plot-card-metrics">
                            <OverviewReading label="土壤含水率" sample={plot.metrics?.moisture} unit="%" />
                            <OverviewReading label="土壤温度" sample={plot.metrics?.soilTemp} unit="°C" />
                            <div>
                              <small>病虫害</small>
                              <b>{pestSummary(plot.pest,plot.lastPestAnomaly)}</b>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            ))
          )}
        </>
      )}

      {(tab === 'plot' || tab === 'video') && (
        <>
          {cropFarms.length === 0 ? (
            <section className="fm-panel">
              <p className="fm-note">当前「{cropNames[crop]}」暂无基地档案。</p>
            </section>
          ) : (
            <>
              <section className="fm-selectors" aria-label="选择基地和地块">
                <label>
                  所属基地（共 {cropFarms.length} 个）
                  <select
                    value={currentFarm?.id ?? ''}
                    onChange={event => {
                      setSelectedFarmId(event.target.value);
                      setSelectedPlotId('');
                    }}
                  >
                    {cropFarms.map(item => (
                      <option value={item.id} key={item.id}>
                        {item.name}（总面积 {effectiveFarmArea(item)} 亩）
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  地块
                  <select
                    value={currentPlot?.id ?? ''}
                    onChange={event => setSelectedPlotId(event.target.value)}
                    disabled={!currentPlot}
                  >
                    {(currentFarm?.plots ?? []).map(item => (
                      <option value={item.id} key={item.id}>
                        {item.name}（{item.area} 亩）
                      </option>
                    ))}
                  </select>
                </label>
              </section>

              {currentFarm && currentPlot ? (
                tab === 'video' ? (
                  <section className="fm-panel">
                    <div className="fm-heading">
                      <h2>
                        <Video size={19} />
                        {currentFarm.name} · {currentPlot.name} 实时监控
                      </h2>
                      <button type="button" className="fm-secondary" onClick={() => setTab('plot')}>
                        返回地块数据
                      </button>
                    </div>
                    <PlotCameraViewer key={currentFarm.id + '/' + currentPlot.id} plot={currentPlot} />
                  </section>
                ) : (
                  <PlotDetailSection
                    key={`${currentFarm.id}/${currentPlot.id}`}
                    farm={currentFarm}
                    plot={currentPlot}
                    token={token}
                    onExit={onExit}
                    onOpenVideo={() => setTab('video')}
                  />
                )
              ) : (
                <section className="fm-panel">
                  <p className="fm-note">该基地暂无地块档案。</p>
                </section>
              )}
            </>
          )}
        </>
      )}

      {tab === 'care' && (
        <>
          {archives.size > 0 && <section id="fm-retired-history" className="fm-panel">
            <h2>已退役地块档案</h2>
            <label className="fm-camera-select">选择退役地块
              <select aria-label="选择退役地块" value={selectedArchive ? archive.key : ''}
                onChange={event => setArchive({key:event.target.value,kind:'samples',offset:0})}>
                <option value="">请选择基地和地块</option>
                {Array.from(archives, ([key, item]) => <option key={key} value={key}>{item.label}</option>)}
              </select>
            </label>
            {selectedArchive && <RetiredPlotHistory key={`${archive.key}/${archive.kind}/${archive.offset}`}
              farmId={selectedArchive.farmId} plotId={selectedArchive.plotId} kind={archive.kind} offset={archive.offset}
              admin={admin} token={token} onPage={(kind, offset) => setArchive({key:archive.key,kind,offset})} onChanged={refreshCare} />}
          </section>}
          <section className="fm-panel">
            <div className="fm-heading">
              <div>
                <h2>
                  <Sprout size={19} />
                  {cropNames[crop]}养护任务
                </h2>
                <p className="fm-note">
                  常规补水任务在实测达标后自动归档。标为人工复核的任务，由管理员核实后结案。
                </p>
              </div>
              {canWrite && <div className="fm-actions">
                <button
                  type="button"
                  className="fm-secondary"
                  onClick={() => {
                    const availableFarm = cropFarms.find(f => f.plots.length > 0);
                    if (!availableFarm) {
                      setBannerMsg(`当前「${cropNames[crop]}」暂无已建档地块，请先在“后台管理”新增基地与地块。`);
                      return;
                    }
                    if (!currentPlot) {
                      setSelectedFarmId(availableFarm.id);
                      setSelectedPlotId(availableFarm.plots[0].id);
                    }
                    setManualTaskOpen(v => !v);
                    setManualCloseOnly(true);
                  }}
                >
                  <Plus size={15} />
                  手动登记任务
                </button>
              </div>}
            </div>

            {canWrite && manualTaskOpen && currentFarm && currentPlot && (
              <form className="fm-subform fm-form-grid" onSubmit={submitManualTask}>
                <label>
                  基地 / 地块
                  <select
                    value={`${currentFarm.id}/${currentPlot.id}`}
                    onChange={e => {
                      const [fId, pId] = e.target.value.split('/');
                      setSelectedFarmId(fId);
                      setSelectedPlotId(pId);
                    }}
                  >
                    {cropFarms.flatMap(f =>
                      f.plots.map(p => (
                        <option key={`${f.id}/${p.id}`} value={`${f.id}/${p.id}`}>
                          {f.name} · {p.name}
                        </option>
                      )),
                    )}
                  </select>
                </label>
                <label>
                  任务类型
                  <select value={manualKind} onChange={e => setManualKind(e.target.value as 'spray' | 'inspect' | 'water')}>
                    <option value="spray">病虫害排查/打药</option>
                    <option value="inspect">现场巡检</option>
                    <option value="water">补水浇灌</option>
                  </select>
                </label>
                <label>
                  任务标题 *
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={e => setManualTitle(e.target.value)}
                    placeholder="例如：B区叶片斑点需打药"
                    required
                  />
                </label>
                <label>
                  原因说明 *
                  <input
                    type="text"
                    value={manualReason}
                    onChange={e => setManualReason(e.target.value)}
                    placeholder="例如：现场巡检发现叶片病斑"
                    required
                  />
                </label>
                <label>结案方式
                  <select value={manualKind === 'inspect' || manualCloseOnly ? 'manual' : 'auto'} disabled={manualKind === 'inspect'}
                    onChange={e => setManualCloseOnly(e.target.value === 'manual')}>
                    <option value="manual">须人工复核结案</option>
                    {manualKind !== 'inspect' && <option value="auto">后续观测符合标准时自动结案</option>}
                  </select>
                </label>
                <div className="fm-form-actions fm-span-2">
                  <button type="submit" className="fm-primary" disabled={careBusy}>
                    确认登记
                  </button>
                  <button type="button" disabled={careBusy} className="fm-secondary" onClick={() => setManualTaskOpen(false)}>
                    取消
                  </button>
                </div>
              </form>
            )}

            <div className="fm-filter-row">
              {(pendingTasks.length > 0 || taskFilter === 'review') && <button type="button" className="fm-chip"
                aria-pressed={taskFilter === 'review'} onClick={() => setTaskFilter('review')}>结案依据待复核 ({pendingTasks.length})</button>}
              <button
                type="button"
                aria-pressed={taskFilter === 'open'}
                className="fm-chip"
                onClick={() => setTaskFilter('open')}
              >
                待处理 ({openCropTasks.length})
              </button>
              <button
                type="button"
                aria-pressed={taskFilter === 'resolved'}
                className="fm-chip"
                onClick={() => setTaskFilter('resolved')}
              >
                已闭环 ({cropTasks.filter(t => t.status === 'resolved_auto' || t.status === 'resolved_manual').length})
              </button>
              <button
                type="button"
                aria-pressed={taskFilter === 'all'}
                className="fm-chip"
                onClick={() => setTaskFilter('all')}
              >
                全部 ({cropTasks.length})
              </button>
            </div>

            {filteredTasks.length === 0 ? (
              <p className="fm-note">当前筛选条件下暂无养护任务。</p>
            ) : (
              <div className="fm-task-list">
                {filteredTasks.map(task => (
                  <article key={task.id} className={`fm-task-card fm-task--${task.status}`}>
                    <div className="fm-task-card-top">
                      <div className="fm-task-badges">
                        <span className={`fm-kind-badge fm-kind--${task.kind}`}>{taskKindLabels[task.kind]}</span>
                        <span className={`fm-status-pill fm-tstatus--${task.status}`}>
                          {taskStatusLabels[task.status]}
                        </span>
                        <span className="fm-code-tag">
                          {task.farmName ?? farmNameMap.get(task.farmId) ?? task.farmId} ·{' '}
                          {task.plotName ?? plotNameMap.get(`${task.farmId}/${task.plotId}`) ?? task.plotId}
                          {task.plotRetired && ' · 已退役'}
                        </span>
                      </div>
                      <time>{showDate(task.triggeredAt)}</time>
                    </div>
                    <h3>{task.title}</h3>
                    <p>{task.reason}</p>
                    {task.status === 'open' && task.manualCloseOnly && <p>须人工复核结案{task.recoveryHint && ' · ' + task.recoveryHint}</p>}
                    {task.reviewPending && <p className="fm-warn">依据存在读数冲突，待人工复核</p>}
                    {task.resolutionNote && (
                      <p className="fm-task-resolution">
                        <CheckCircle2 size={14} />
                        {task.resolutionNote}
                        {task.resolvedAt && `（${showDate(task.resolvedAt)}）`}
                      </p>
                    )}
                    <div className="fm-actions">
                      <CareHistoryLink taskId={task.id} admin={admin} token={token} label="查看关联记录与依据" onChanged={refreshCare} />
                      {task.plotRetired ? <button type="button" className="fm-secondary"
                        onClick={() => openArchive(task.farmId, task.plotId, 'tasks')}>查看退役历史</button> :
                        !admin && plotNameMap.has(task.farmId + '/' + task.plotId) && <button
                        type="button"
                        className="fm-secondary"
                        onClick={() => jumpToPlot(task.farmId, task.plotId, 'plot')}
                      >
                        查看地块
                      </button>}
                      {canWrite && task.status === 'open' && completingTaskId !== task.id && (
                        <button
                          type="button"
                          className="fm-primary"
                          disabled={careBusy}
                          onClick={() => openCompleteTask(task)}
                        >
                          人工标记完成
                        </button>
                      )}
                    </div>
                    {canWrite && task.status === 'open' && completingTaskId === task.id && (
                      <form className="fm-subform fm-form-grid" onSubmit={event => void submitCompleteTask(event, task)}>
                        <label>
                          操作人
                          <input
                            type="text"
                            value={completeOperator}
                            onChange={e => setCompleteOperator(e.target.value)}
                            placeholder="现场人员"
                          />
                        </label>
                        <label>
                          处理说明（选填）
                          <input
                            type="text"
                            value={completeNote}
                            onChange={e => setCompleteNote(e.target.value)}
                            placeholder="例如：已完成打药或现场复核"
                          />
                        </label>
                        <div className="fm-form-actions fm-span-2">
                          <button type="submit" className="fm-primary" disabled={careBusy}>
                            {careBusy ? '提交中…' : '确认完成并归档'}
                          </button>
                          <button
                            type="button"
                            className="fm-secondary"
                            disabled={careBusy}
                            onClick={() => setCompletingTaskId(null)}
                          >
                            取消
                          </button>
                        </div>
                      </form>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="fm-panel">
            <div className="fm-heading">
              <div>
                <h2>
                  <ClipboardList size={19} />
                  {cropNames[crop]}处理记录
                </h2>
                <p className="fm-note">自动记录指标恢复的客观结果，同时归档人工确认完成的操作。</p>
              </div>
              {canWrite && cropFarms.some(f => f.plots.length > 0) && <button type="button" className="fm-secondary"
                onClick={() => setReportOpen(v => !v)}>登记处理记录</button>}
            </div>
            <FieldRecordExport key={crop} crop={crop} farms={cropFarms} token={token} admin={admin} date={overview.localDate}
              scopes={scopeRes.data?.crop === crop ? scopeRes.data.scopes : []} scopeError={Boolean(scopeRes.error)} />
            {canWrite && reportOpen && <ManualRecordForm key={crop} farms={cropFarms} token={adminToken}
              target={currentFarm && currentPlot ? {farmId:currentFarm.id,plotId:currentPlot.id} : null}
              onCancel={() => setReportOpen(false)} onChanged={() => {setReportOpen(false);setBannerMsg('已登记处理记录。');refreshCare();}}/>}
            {cropRecords.length === 0 ? (
              <p className="fm-note">{recordRes.busy ? '正在读取处理记录…' : recordRes.error?.message ?? `暂无「${cropNames[crop]}」处理记录。`}</p>
            ) : (
              <div className="fm-record-list">
                {cropRecords.map(rec => (
                  <div key={rec.id} className="fm-record-item">
                    <div className="fm-record-head">
                      <div className="fm-task-badges">
                        <span className={`fm-mode-badge fm-mode--${rec.mode}`}>{recordModeLabels[rec.mode]}</span>
                        <span className={`fm-kind-badge fm-kind--${rec.kind}`}>{taskKindLabels[rec.kind]}</span>
                        <span className="fm-code-tag">
                          {rec.farmName ?? rec.farmId} · {rec.plotName ?? rec.plotId}
                          {rec.plotRetired && ' · 已退役'}
                        </span>
                      </div>
                      <time>{showDate(rec.recordedAt)}</time>
                    </div>
                    <p>{rec.summary}</p>
                    {rec.reviewStatus && <p className="fm-warn">{rec.reviewPending ? '依据存在读数冲突，待人工复核' : '冲突依据已人工复核'}</p>}
                    {rec.taskId && <>
                      <p>所属任务 · {rec.taskTitle ?? '查看任务详情'}{rec.taskStatus && ' · ' + taskStatusLabels[rec.taskStatus]}</p>
                      <CareHistoryLink taskId={rec.taskId} admin={admin} token={token} label="查看所属任务与依据" onChanged={refreshCare} />
                    </>}
                    {rec.plotRetired && <button type="button" className="fm-secondary"
                      onClick={() => openArchive(rec.farmId, rec.plotId, 'records')}>查看退役历史</button>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {admin && tab === 'admin' && (canWrite && !adminFarms.data ? (
        <section className="fm-panel">
          {adminFarms.error ? (
            <>
              <p role="alert">读取管理档案失败，请重试。</p>
              <button type="button" className="fm-secondary" onClick={adminFarms.refresh}>重试</button>
            </>
          ) : <p role="status">正在读取管理档案…</p>}
          <button type="button" className="fm-secondary" onClick={() => onExit('后台已锁定。')}>锁定管理</button>
        </section>
      ) : (
        <FieldAdminPanel
          key={crop}
          initialFarmId={currentFarm?.id}
          farms={canWrite ? adminFarms.data?.farms ?? [] : []}
          selectedCrop={crop}
          adminToken={adminToken}
          onUnlock={() => {}}
          onLock={() => onExit('后台已锁定。')}
          onChanged={(msg, focus) => {
            setBannerMsg(msg);
            if (focus?.crop) setCrop(focus.crop);
            if (focus?.farmId) setSelectedFarmId(focus.farmId);
            if (focus?.plotId) setSelectedPlotId(focus.plotId);
            overviewRes.refresh();
            adminFarms.refresh();
          }}
        />
      ))}

      {!admin && <FieldAssistantDrawer
        open={assistantOpen}
        onClose={onCloseAssistant}
        token={token}
        crop={crop}
        farmId={currentFarm?.id}
        plotId={currentPlot?.id}
        plotName={currentPlot?.name}
      />}
    </>
  );
}

export default function FieldMonitor({
  admin,
  embedded,
  initialView = 'readings',
}: {
  admin: boolean;
  embedded: boolean;
  initialView?: PlotViewName;
}) {
  const offline = window.location.protocol === 'file:';
  const { protocol, hostname } = window.location;
  const secureEntry =
    protocol === 'https:' || (protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname));
  const status = useFieldResource<{ enabled: boolean }>(secureEntry ? '/api/field/status' : null);
  const devAutoToken =
    import.meta.env.DEV && secureEntry
      ? String((admin ? import.meta.env.VITE_DEV_FIELD_WRITE_TOKEN : import.meta.env.VITE_DEV_FIELD_READ_TOKEN) ?? '').trim()
      : '';
  const [token, setToken] = useState<string>(() => (secureEntry && !admin ? fieldAccessFromUrl().token : '') || devAutoToken);
  useEffect(() => {
    const { cleanPath } = fieldAccessFromUrl();
    if (cleanPath !== location.pathname + location.search + location.hash) {
      window.history.replaceState(window.history.state, '', cleanPath);
    }
  }, []);
  const [authMessage, setAuthMessage] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);

  const logout = useCallback((reason: string) => {
    setToken('');
    setShowKey(false);
    setAssistantOpen(false);
    setAuthMessage(reason);
  }, []);

  function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const key = String(new FormData(form).get('readKey') ?? '').trim();
    if (!key) {
      setAuthMessage('请输入查看口令。');
      return;
    }
    setAuthMessage('');
    setShowKey(false);
    form.reset();
    setToken(key);
  }

  return (
    <div className="fm-shell">
      <header className="fm-top">
        <div className="fm-top-inner">
          <span className="fm-brand">
            <span className="fm-brand-mark">
              <Sprout size={18} />
            </span>
            青禾 · 孟定种植监测
          </span>
          <div className="fm-tools">
            {token && !admin && (
              <button type="button" className="fm-tool-accent" onClick={() => setAssistantOpen(true)}>
                <Bot size={15} />
                智能助手
              </button>
            )}
            {token && <button onClick={() => logout('已退出现场查看。')}>退出</button>}
          </div>
        </div>
      </header>
      <main className="fm-main">
        {!token && (
          <div className="fm-title-block">
            <span className="fm-eyebrow">FIELD MONITOR</span>
            <h1>{admin ? '种植监测后台管理' : '现场监测'}</h1>
          </div>
        )}
        {token ? (
          <FieldWorkspace
            admin={admin}
            token={token}
            onExit={logout}
            initialView={initialView}
            assistantOpen={assistantOpen}
            onOpenAssistant={() => setAssistantOpen(true)}
            onCloseAssistant={() => setAssistantOpen(false)}
          />
        ) : (
          <section className="fm-panel fm-gate">
            {offline ? (
              <>
                <h2>现场监测需要联网</h2>
                <p>请在手机浏览器或孟定小程序打开基地提供的 HTTPS 服务地址。</p>
              </>
            ) : !secureEntry ? (
              <>
                <h2>请打开 HTTPS 现场入口</h2>
                <p>请向基地管理员获取 HTTPS 地址，再输入查看口令。</p>
              </>
            ) : status.error ? (
              <>
                <h2>无法连接现场服务</h2>
                <p role="alert">{status.error.message}</p>
                <div className="fm-actions">
                  <button className="fm-secondary" disabled={status.busy} onClick={status.refresh}>
                    重新检查
                  </button>
                </div>
              </>
            ) : !status.data ? (
              <p role="status">正在检查现场服务…</p>
            ) : !status.data.enabled ? (
              <>
                <h2>现场服务尚未启用</h2>
                <p>请联系基地管理员启用现场数据服务，再重新检查。</p>
                <div className="fm-actions">
                  <button className="fm-secondary" disabled={status.busy} onClick={status.refresh}>
                    重新检查
                  </button>
                </div>
              </>
            ) : admin ? (
              <>
                {authMessage && <p role="status" className="fm-note">{authMessage}</p>}
                <FieldAdminPanel selectedCrop="coffee" farms={[]} adminToken=""
                  onUnlock={setToken} onLock={() => logout('后台已锁定。')} onChanged={() => {}} />
              </>
            ) : (
              <form onSubmit={enter}>
                <h2>
                  <Lock size={18} />
                  查看基地数据
                </h2>
                <label htmlFor="field-read-key">现场查看口令</label>
                <div className="fm-key-field">
                  <input
                    id="field-read-key"
                    name="readKey"
                    type={showKey ? 'text' : 'password'}
                    autoComplete="off"
                    placeholder="请输入基地管理员提供的只读口令"
                    required
                  />
                  <button
                    type="button"
                    className="fm-key-toggle"
                    aria-label={showKey ? '隐藏口令' : '显示口令'}
                    onClick={() => setShowKey(v => !v)}
                  >
                    {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
                <p className="fm-note">查看口令仅保存在当前页面。</p>
                {authMessage && (
                  <p role="status" className="fm-auth-msg">
                    {authMessage}
                  </p>
                )}
                <button type="submit" className="fm-primary">
                  进入现场监测
                </button>
              </form>
            )}
          </section>
        )}
      </main>
      {!embedded && secureEntry && (
        <footer className="fm-main">
          <a className="fm-link-btn" href={admin ? '#field' : '#field-admin'}>
            {admin ? '返回现场查看' : '管理入口'}
          </a>
        </footer>
      )}
    </div>
  );
}
