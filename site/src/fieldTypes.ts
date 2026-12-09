import type { CropKey, MetricKey } from './model';

export type Reading<T> = {
  value: T;
  currentBinding?: boolean;
  source: string;
  sampledAt: string;
  stale?: boolean;
  validUntil?: string;
  validFrom?: string;
  validTo?: string;
};

export type SensorStatus = {state: 'pending' | 'receiving' | 'stale'; sampledAt?: string};

export type PlotSensor = {
  metrics?: MetricKey[] | null;
  deviceId?: string;
  protocol?: string;
  model?: string;
  note?: string;
};

export type PlotCamera = {
  disabled?: boolean;
  bindingVersion?: number;
  expiresAt?: string | null;
  updatedAt?: string | null;
  url?: string;
  mode?: 'hls' | 'ezviz';
  deviceSerial?: string;
  channelNo?: number;
  name?: string;
};

export function cameraStatus(camera: PlotCamera, now = Date.now()) {
  if (camera.disabled) return '已停用';
  const expiry = camera.expiresAt ? Date.parse(camera.expiresAt) : Infinity;
  if (expiry <= now) return '已过期';
  if (!camera.url) return '待授权';
  return expiry - now <= 10 * 60_000 ? '即将到期' : '正常';
}

export function readingIsStale(reading: {stale?: boolean; validUntil?: string}, now = Date.now()) {
  return Boolean(reading.stale || (reading.validUntil && Date.parse(reading.validUntil) < now));
}

export type PestReport = {
  status: 'clear' | 'suspected' | 'confirmed';
  finding: string;
  validUntil?: string;
  conflict?: boolean;
  sampledAt: string;
  source: string;
  stale?: boolean;
};

export type IrrigationDecision = {
  state: 'unknown' | 'hold' | 'water' | 'ok';
  reason: string;
};

export type FieldTask = {
  id: string;
  farmId: string;
  plotId: string;
  farmName?: string;
  plotName?: string;
  plotRetired?: boolean;
  crop: CropKey;
  kind: 'water' | 'spray' | 'inspect';
  status: 'open' | 'resolved_auto' | 'resolved_manual' | 'cancelled';
  title: string;
  reason: string;
  triggerMetric: string | null;
  triggerValue: number | null;
  thresholdValue: number | null;
  triggerSource: string | null;
  triggeredAt: string;
  resolvedAt: string | null;
  resolvedValue: number | null;
  resolvedSource: string | null;
  resolutionNote: string | null;
  updatedAt: string;
  manualCloseOnly?: boolean;
  recoveryHint?: string | null;
  reviewStatus?: 'pending' | 'reviewed' | null;
  reviewPending?: boolean;
};

export type FieldRecord = {
  id: string;
  farmId: string;
  plotId: string;
  crop: CropKey;
  taskId: string | null;
  kind: 'water' | 'spray' | 'inspect' | 'system';
  mode: 'auto_recovery' | 'manual_complete' | 'manual_report';
  summary: string;
  detail: Record<string, unknown>;
  recordedAt: string;
  farmName?: string;
  plotName?: string;
  plotRetired?: boolean;
  taskTitle?: string | null;
  taskStatus?: FieldTask['status'] | null;
  reviewStatus?: 'pending' | 'reviewed' | null;
  reviewPending?: boolean;
};

export type FieldTaskHistory = {
  task: FieldTask | null;
  records: FieldRecord[];
  reviewEvents: {
    id: number; recordId: string; field: string; source: string; sampledAt: string;
    reportedAt: string; value: unknown; originalValue?: unknown; reason: string;
    reviewedAt: string | null; operator: string | null; note: string | null;
  }[];
};

export type FieldPlot = {
  id: string;
  name: string;
  location: string;
  area: number;
  elevation: number;
  plantCount?: number | null;
  plantUnit?: string | null;
  soilNote?: string | null;
  moistureThreshold?: number;
  recoveryMoistureThreshold?: number;
  rainHoldMm?: number;
  sensor?: PlotSensor;
  sensorStatus?: SensorStatus;
  additionalSensors?: PlotSensor[];
  sensorStatuses?: {deviceId:string; status:SensorStatus}[];
  camera?: PlotCamera;
  additionalCameras?: Array<PlotCamera & { id: string }>;
  metrics?: Partial<Record<MetricKey, Reading<number>>>;
  weather?: PlotWeather;
  lastPestAnomaly?: (PestReport & { reports?: PestReport[] }) | null;
  pest?: (PestReport & { conflict?: boolean; reports?: PestReport[] }) | null;
  irrigation?: IrrigationDecision;
  openTasks?: FieldTask[];
};

export type FieldFarm = {
  id: string;
  name: string;
  crop: CropKey;
  location: string;
  area: number;
  computedArea?: number;
  elevation: number;
  plotCount?: number;
  openTaskCount?: number;
  plots: FieldPlot[];
  retiredPlotIds?: string[];
  weatherSummary?: WeatherSummary;
};

export type CropSummary = {
  crop: CropKey;
  label: string;
  baseCount: number;
  plotCount: number;
  totalArea: number;
  openTaskCount: number;
  waterTaskCount: number;
  sprayTaskCount: number;
};

type CurrentWeather = {kind:'model'|'station'; condition?:string; airTemp?:number; humidity?:number; weatherCode?:number};
type PlotWeather = {forecastRain?:Reading<number>; condition?:Reading<string>; currentWeather?:Reading<CurrentWeather & {condition:string}>};
export type WeatherSummary = {
  current: (CurrentWeather & {sampledAt:string; source:string; validUntil:string}) | null;
  forecast: {value:number; sampledAt:string; source:string; validFrom:string; validTo:string; validUntil:string} | null;
  location: string | null;
  condition: string | null;
  airTemp: number | null;
  forecastRain: number | null;
  sampledAt: string | null;
  source: string | null;
};

export type FieldOverview = {
  serverTime: string;
  localDate: string;
  localWeekday: string;
  weatherSummary: WeatherSummary;
  cropSummaries: Record<CropKey, CropSummary>;
  farms: FieldFarm[];
  tasks: FieldTask[];
  records: FieldRecord[];
  pendingReviews?: FieldTask[];
};

export type FieldPlotDetailData = {
  metrics: Partial<Record<MetricKey, Reading<number>>>;
  weather: PlotWeather;
  lastPestAnomaly?: (PestReport & { reports?: PestReport[] }) | null;
  pest: (PestReport & { conflict?: boolean; reports?: PestReport[] }) | null;
  history: Reading<number>[];
  irrigation: IrrigationDecision;
  openTasks: FieldTask[];
  records: FieldRecord[];
};

export type AssistantItem = {
  type: 'task' | 'advice';
  farmId: string;
  farmName: string;
  plotId: string;
  plotName: string;
  kind: string;
  title: string;
  reason: string;
};

export type FieldAssistantReply = {
  answer: string;
  scope: 'all_crops' | 'crop' | 'farm' | 'plot';
  generatedAt: string;
  totals: { openTasks: number; waterTasks: number; sprayTasks: number };
  byCrop: Record<CropKey, AssistantItem[]>;
};

export const cropOrder: CropKey[] = ['coffee', 'tea', 'macadamia'];

export const cropNames: Record<CropKey, string> = {
  coffee: '咖啡',
  tea: '茶树',
  macadamia: '澳洲坚果',
};

export const waterLabels: Record<IrrigationDecision['state'], string> = {
  unknown: '暂无法判断',
  hold: '建议暂缓浇水',
  water: '建议补水',
  ok: '暂时无需补水',
};

export const pestLabels: Record<PestReport['status'], string> = {
  clear: '未见异常',
  suspected: '疑似',
  confirmed: '确诊',
};

export function pestGuidance(report: PestReport) {
  if (readingIsStale(report) && report.status !== 'clear') return '上次异常（已过 7 天，需复查）';
  if (report.conflict) return '来源结论冲突，待现场核实/复查';
  if (report.status === 'suspected') return '疑似，待现场核实/复查';
  if (report.status === 'confirmed') return '确诊，建议安排打药/处置';
  return readingIsStale(report) ? '上次巡查未见异常（已过期）' : '未见异常';
}

export function pestSummary(current?: FieldPlot['pest'], previous?: FieldPlot['lastPestAnomaly']) {
  const describe = (report: NonNullable<FieldPlot['pest']>) => {
    const sources = (report.reports ?? [report]).map(r => r.source).join('、');
    const history = readingIsStale(report) && report.status !== 'clear'
      ? ` · 当时${pestLabels[report.status]}${report.conflict ? '，来源结论冲突' : ''}` : '';
    return `${pestGuidance(report)}${history} · ${showDate(report.sampledAt)} · ${sources}`;
  };
  const parts = current ? [describe(current)] : [];
  if (previous && readingIsStale(previous) && previous.sampledAt !== current?.sampledAt) parts.push(describe(previous));
  return parts.join('。') || '暂无巡查记录';
}

export function pestTaskTitle(task: FieldTask, plot?: Pick<FieldPlot,'pest'|'lastPestAnomaly'>) {
  if (task.kind !== 'spray' || !plot?.pest) return task.title;
  const label = task.triggerMetric === 'pest' ? (task.plotName ?? task.plotId) : task.title;
  return label + ' · ' + pestSummary(plot.pest,plot.lastPestAnomaly);
}

export const taskKindLabels: Record<FieldTask['kind'] | 'system', string> = {
  water: '补水浇灌',
  spray: '病虫害排查/打药',
  inspect: '现场巡检',
  system: '系统记录',
};

export const taskStatusLabels: Record<FieldTask['status'], string> = {
  open: '待处理',
  resolved_auto: '已自动恢复',
  resolved_manual: '人工已完成',
  cancelled: '已取消',
};

export const recordModeLabels: Record<FieldRecord['mode'], string> = {
  auto_recovery: '指标恢复自动记录',
  manual_complete: '人工确认完成',
  manual_report: '人工巡检记录',
};

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const shortTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function showDate(value: string | number | null | undefined) {
  if (value === null || value === undefined) return '时间未知';
  const date = new Date(value);
  return Number.isFinite(+date) ? dateFormat.format(date) : '时间未知';
}

export function showShortTime(value: string | number) {
  const date = new Date(value);
  return Number.isFinite(+date) ? shortTimeFormat.format(date) : '';
}

export function showChineseDate(isoDate?: string) {
  if (!isoDate) {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(new Date());
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    return `${y}年${m}月${d}日`;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
}

export function withUnit(value: number | undefined | null, unit: string) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value} ${unit}`.trimEnd() : '未配置';
}

export function effectiveFarmArea(farm: FieldFarm) {
  if (typeof farm.computedArea === 'number' && farm.plots.length > 0) return farm.computedArea;
  return farm.area;
}

export function registeredPlantingTotals(plots: FieldPlot[]) {
  const totals = new Map<string, bigint>();
  let missingUnits = 0;
  for (const plot of plots) {
    if (plot.plantCount == null) continue;
    if (plot.plantUnit) {
      totals.set(plot.plantUnit, (totals.get(plot.plantUnit) ?? 0n) + BigInt(plot.plantCount));
    } else {
      missingUnits++;
    }
  }
  const groups = Array.from(totals, ([unit, count]) => `${count.toLocaleString('zh-CN')} ${unit}`);
  if (missingUnits) groups.push(`${missingUnits} 块待补数量单位`);
  return groups.join('、') || '未登记';
}

export function nextPlotId(farm: FieldFarm) {
  const used = new Set([...farm.plots.map(p => p.id), ...(farm.retiredPlotIds ?? [])].map(id => id.toUpperCase()));
  for (let code = 65; code <= 90; code++) {
    const letter = String.fromCharCode(code);
    if (!used.has(letter)) return letter;
  }
  let suffix = 27;
  while (used.has(`P${suffix}`)) suffix++;
  return `P${suffix}`;
}

export function registeredSensors(plot: FieldPlot): PlotSensor[] {
  return [...(plot.sensor ? [plot.sensor] : []), ...(plot.additionalSensors ?? [])];
}
