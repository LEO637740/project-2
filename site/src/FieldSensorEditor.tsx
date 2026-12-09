import { useState } from 'react';
import { metricConfigs } from './model';
import type { PlotSensor, SensorStatus } from './fieldTypes';
import { showDate } from './fieldTypes';

const protocols = {http:'标准 HTTP 推送', mqtt:'MQTT 网关', 'rs485-4g':'RS485 / 4G 网关', lora:'LoRa 网关'};

function sensorConnection(status?: SensorStatus) {
  return status?.sampledAt
    ? (status.state === 'receiving' ? '已接通' : '上报已过期') + ' · 最近匹配采样 ' + showDate(status.sampledAt)
    : '已登记，待联调';
}

export function sensorSummary(sensor: PlotSensor, status?: SensorStatus) {
  const details = [sensor.deviceId, sensor.model, sensor.protocol].filter(Boolean).join(' · ');
  return (details || '旧档案') + ' · ' + (sensor.deviceId ? sensorConnection(status) : '来源未绑定设备档案');
}

export function SensorEditor({label, sensor, status, onChange, onRemove, required = false}: {
  label: string; sensor: PlotSensor; status?: SensorStatus; onChange: (value: PlotSensor) => void; onRemove: () => void; required?: boolean;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const keys = sensor.metrics ?? [];
  return <fieldset className="fm-form-grid fm-span-2">
    <legend>{label}</legend>
    {status && <span className="fm-note fm-span-2">{sensorConnection(status)}</span>}
    <label>探头设备编号（与上报来源一致）
      <input value={sensor.deviceId ?? ''} required={required} maxLength={128}
        onChange={e => onChange({...sensor,deviceId:e.target.value})} />
    </label>
    <label>协议
      <select value={sensor.protocol ?? ''} onChange={e => onChange({...sensor,protocol:e.target.value})}>
        <option value="">待确认</option>
        {sensor.protocol && !Object.hasOwn(protocols,sensor.protocol) && <option>{sensor.protocol}</option>}
        {Object.entries(protocols).map(([value,name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    </label>
    <label>型号<input value={sensor.model ?? ''} maxLength={200} onChange={e => onChange({...sensor,model:e.target.value})} /></label>
    <label>安装备注<input value={sensor.note ?? ''} maxLength={2000} onChange={e => onChange({...sensor,note:e.target.value})} /></label>
    <fieldset className="fm-span-2 fm-sensor-metrics"><legend>允许上报的指标（不勾选表示全部）</legend>
      {metricConfigs.map(({key,label:metric}) => <label key={key}>
        <input type="checkbox" checked={keys.includes(key)} onChange={e => {
          const next = e.target.checked ? [...keys,key] : keys.filter(k => k !== key);
          onChange({...sensor,metrics:next.length ? next : undefined});
        }} /> {metric}
      </label>)}
    </fieldset>
    {(required || Object.values(sensor).some(Boolean)) && <div className="fm-form-actions fm-span-2">
      {confirmRemove ? <>
        <span>保存地块后解除绑定，保留已有历史采样。</span>
        <button type="button" className="fm-danger-btn" onClick={() => {setConfirmRemove(false); onRemove();}}>确认解绑</button>
        <button type="button" className="fm-secondary" onClick={() => setConfirmRemove(false)}>取消</button>
      </> : <button type="button" className="fm-secondary" onClick={() => setConfirmRemove(true)}>解绑{label}</button>}
    </div>}
  </fieldset>;
}

export function normalizeSensor(sensor: PlotSensor): PlotSensor {
  const cleaned: PlotSensor = {};
  for (const key of ['deviceId','protocol','model','note'] as const) {
    const value = sensor[key]?.trim();
    if (value) cleaned[key] = value;
  }
  if (sensor.metrics?.length) cleaned.metrics = sensor.metrics;
  else if (cleaned.deviceId) cleaned.metrics = null;
  return cleaned;
}
