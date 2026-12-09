// A device binding authorizes a source inside one plot, optionally for specific metrics.
import { object, requireValue, text } from './field-validation.js';

export const metrics = {
  moisture:[0,100,7_200_000], soilTemp:[-100,100,7_200_000], ph:[0,14,604_800_000],
  nitrogen:[0,Infinity,604_800_000], phosphorus:[0,Infinity,604_800_000], potassium:[0,Infinity,604_800_000],
  airTemp:[-100,100,7_200_000], humidity:[0,100,7_200_000], rainfall:[0,Infinity,86_400_000],
};

export function sensorDocument(input) {
  object(input, ['deviceId','protocol','model','note','metrics']);
  const sensor = {};
  for (const key of ['deviceId','protocol','model','note']) {
    if (input[key] !== undefined) sensor[key] = text(input[key], '传感器 ' + key, key === 'note' ? 2000 : 200);
  }
  if (input.metrics === null) sensor.metrics = null;
  else if (input.metrics !== undefined) {
    const keys = input.metrics;
    requireValue(Array.isArray(keys) && keys.length > 0 && keys.every(key => typeof key === 'string' && Object.hasOwn(metrics,key)) &&
      new Set(keys).size === keys.length, '探头允许指标须为不重复的有效指标；全部指标请省略 metrics。');
    requireValue(sensor.deviceId, '限制上报指标前请填写探头设备编号。');
    sensor.metrics = [...keys].sort();
  }
  return sensor;
}

export function plotSensors(plot) {
  return [plot?.sensor, ...(plot?.additionalSensors ?? [])].filter(Boolean);
}

function configuredRules(plot) {
  const bound = plotSensors(plot).filter(s => s.deviceId);
  return bound.length ? bound.map(s => ({source:s.deviceId, metrics:s.metrics ?? null})) : [{source:null, metrics:null}];
}

// A changed source or allow-list starts a new admission generation. Other probes
// keep their current readings. Old single-probe registrations have no generation.
export function preserveSensorBindings(plot, previous) {
  if (plot.additionalSensors === undefined && previous?.additionalSensors) plot.additionalSensors = previous.additionalSensors;
  const oldSensors = plotSensors(previous);
  for (const sensor of plotSensors(plot)) {
    const old = oldSensors.find(s => s.deviceId === sensor.deviceId);
    // Older editors do not know the metric selector. Use explicit null to lift a restriction.
    if (sensor.metrics === undefined && old?.metrics) sensor.metrics = old.metrics;
    if (sensor.metrics === null) delete sensor.metrics;
    if (sensor.deviceId && !old) requireValue(sensor.deviceId.length <= 128, '探头设备编号最多 128 个字符，应与上报来源一致。');
    requireValue(sensor.deviceId || sensor.model || (old && !old.model && !old.deviceId &&
      old.protocol === sensor.protocol && old.note === sensor.note), '登记传感器至少需要设备编号或型号。');
  }
  const rules = configuredRules(plot);
  requireValue(new Set(rules.map(r => r.source)).size === rules.length, '同一地块的主、附探头设备编号不能重复。');
  const oldRules = previous?._metricRules ?? configuredRules(previous);
  const updated = rules.map(rule => {
    const same = oldRules.find(old => old.source === rule.source && JSON.stringify(old.metrics) === JSON.stringify(rule.metrics));
    return {...rule, epoch:same ? same.epoch ?? null : crypto.randomUUID()};
  });
  // The implicit rule suffices for untouched legacy registrations and unbound plots.
  if (previous?._metricRules || updated.some(rule => rule.epoch || rule.metrics) || plot.additionalSensors?.length) {
    plot._metricRules = updated;
  }
}

export function metricAdmission(plot, source, fields) {
  if (!fields.length) return null;
  const rules = plot._metricRules ?? configuredRules(plot);
  const rule = rules.find(r => r.source === source || r.source === null);
  requireValue(rule, '该来源未绑定此地块的探头，请核对设备编号与地块。', 403);
  const forbidden = rule.metrics && fields.filter(key => !rule.metrics.includes(key));
  requireValue(!forbidden?.length, '该探头未获准上报指标：' + (forbidden ?? []).join('、'), 403);
  return rule.epoch ?? null;
}

// Used in the newest-time lookup, co-timed rows, task version guard, and receiving status.
// Historical numeric rows from old installations remain valid for matching legacy devices.
export function eligibleSample(plot) {
  return `(s.field NOT IN ('${Object.keys(metrics).join("','")}') OR
    CASE WHEN json_type(${plot},'$._metricRules') IS NULL THEN
      (json_extract(${plot},'$.sensor.deviceId') IS NULL OR json_extract(${plot},'$.sensor.deviceId')=s.source)
      AND json_extract(s.value_json,'$.epoch') IS NULL
    ELSE EXISTS (SELECT 1 FROM json_each(${plot},'$._metricRules') rule
      WHERE (json_extract(rule.value,'$.source') IS NULL OR json_extract(rule.value,'$.source')=s.source)
        AND (json_extract(rule.value,'$.metrics') IS NULL OR EXISTS
          (SELECT 1 FROM json_each(rule.value,'$.metrics') m WHERE m.value=s.field))
        AND json_extract(rule.value,'$.epoch') IS json_extract(s.value_json,'$.epoch')) END)`;
}
