export type CropKey = 'coffee' | 'tea' | 'macadamia';
export type ScenarioKey = 'normal' | 'dry' | 'rain' | 'pest';
export type MetricKey = 'moisture' | 'soilTemp' | 'ph' | 'nitrogen' | 'phosphorus' | 'potassium' | 'airTemp' | 'humidity' | 'rainfall';
export type PlotStatus = 'normal' | 'dry' | 'pest' | 'rain';

export interface PlotConfig {
  id: string;
  name: string;
  area: number;
  variety: string;
  location: string;
  elevation: number;
}
export interface CropConfig {
  id: CropKey;
  name: string;
  baseName: string;
  location: string;
  area: number;
  elevation: number;
  subtitle: string;
  icon?: string;
  plots: PlotConfig[];
}
export interface MetricConfig {
  key: MetricKey; label: string; unit: string; decimals: number; color: string; min: number; max: number;
}
export interface PlotSnapshot extends PlotConfig {
  metrics: Record<MetricKey, number>;
  status: PlotStatus;
  statusLabel: string;
  recommendation: string;
  reason: string;
  needsWater: boolean;
  needsInspection: boolean;
  deviceId: string;
}
export interface MonitorSnapshot {
  crop: CropConfig;
  scenario: ScenarioKey;
  treatedPlotIds: string[];
  inspectedPlotIds: string[];
  reviewedPlotIds: string[];
  followUpPlotIds: string[];
  plots: PlotSnapshot[];
  weather: { temperature: number; humidity: number; rainProbability: number; forecastRain: number; condition: string };
  alerts: { id: string; plotId: string; title: string; detail: string; type: 'water' | 'pest' | 'weather' }[];
}
export type Snapshot = MonitorSnapshot;

// Only the selector labels are local. The active farm and all plot records come from its Harness snapshot.
export const cropOptions: Pick<CropConfig, 'id' | 'baseName'>[] = [
  { id: 'coffee', baseName: '云岭咖啡示范园' },
  { id: 'tea', baseName: '青岚茶树示范园' },
  { id: 'macadamia', baseName: '澜山坚果示范园' },
];

export const scenarios: { id: ScenarioKey; name: string; description: string }[] = [
  { id: 'normal', name: '日常监测', description: '各地块状态平稳，查看环境数据和变化趋势。' },
  { id: 'dry', name: '持续少雨', description: '两个地块水分偏低，体验提醒与浇水处理。' },
  { id: 'rain', name: '降雨来临', description: '预计未来24小时有雨，关注排水并暂缓浇水。' },
  { id: 'pest', name: '巡检异常', description: '一个地块出现疑似叶片异常，安排现场巡检。' },
];

export const metricConfigs: MetricConfig[] = [
  { key: 'moisture', label: '土壤含水率', unit: '%', decimals: 1, color: '#4c8eaa', min: 0, max: 80 },
  { key: 'soilTemp', label: '土壤温度', unit: '°C', decimals: 1, color: '#b48558', min: 5, max: 45 },
  { key: 'ph', label: '土壤 pH', unit: '', decimals: 1, color: '#9a84ad', min: 3, max: 9 },
  { key: 'nitrogen', label: '土壤氮', unit: 'mg/kg', decimals: 0, color: '#789a5d', min: 0, max: 220 },
  { key: 'phosphorus', label: '土壤磷', unit: 'mg/kg', decimals: 0, color: '#c19a5b', min: 0, max: 100 },
  { key: 'potassium', label: '土壤钾', unit: 'mg/kg', decimals: 0, color: '#ad825d', min: 0, max: 300 },
  { key: 'airTemp', label: '空气温度', unit: '°C', decimals: 1, color: '#c88367', min: 0, max: 45 },
  { key: 'humidity', label: '空气湿度', unit: '%', decimals: 0, color: '#6a9c95', min: 0, max: 100 },
  { key: 'rainfall', label: '24小时降雨', unit: 'mm', decimals: 1, color: '#7997be', min: 0, max: 50 },
];
