import { metrics, eligibleSample } from './field-sensors.js';
import { pestReport, summarizePest } from './field-pest.js';
export { metrics };
// Field readings are independent of demo sessions. All input times are normalized to UTC.
const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
const fields = [...Object.keys(metrics), 'forecastRain', 'condition', 'currentWeather', 'pest'];

export function isCurrentCondition(value) {
  return typeof value === 'string' && !/预报|预测|预计|模式|水当量|小时总降水/.test(value);
}

function irrigation(plot, moistures, forecasts) {
  if (plot.moistureThreshold === undefined || plot.rainHoldMm === undefined) {
    return {state: 'unknown', reason: '地块尚未配置完整的含水率和降雨阈值。'};
  }
  if (!moistures.length || !forecasts.length) return {state: 'unknown', reason: '缺少土壤含水率或未来24小时降雨预报。'};
  const moisture = moistures[0];
  if (moisture.stale) return {state:'unknown', reason:'含水率采样已超过2小时，请更新后判断。'};
  const fresh = forecasts.filter(reading => !reading.stale);
  if (!fresh.length) return {state:'unknown', reason:'需要更新降雨预报：起报须在24小时内，预报窗口起点与当前时间相差须在1小时内。'};
  const rain = fresh[0], hold = rain.value >= plot.rainHoldMm;
  if (fresh.some(reading => (reading.value >= plot.rainHoldMm) !== hold)) {
    return {state:'unknown', reason:'同一最新起报时间的不同来源给出相互冲突的降雨判断，请核对预报来源。'};
  }
  if (hold) {
    return {state: 'hold', reason: `未来24小时预计降雨 ${rain.value} mm，已达到地块暂缓阈值 ${plot.rainHoldMm} mm，建议暂缓浇水。`};
  }
  const water = moisture.value < plot.moistureThreshold;
  if (moistures.some(reading => (reading.value < plot.moistureThreshold) !== water)) {
    return {state:'unknown', reason:'同一最新采样时间的土壤含水率分处阈值两侧，请核对测点后判断。'};
  }
  if (water) {
    return {state: 'water', reason: `含水率 ${moisture.value}% 低于地块阈值 ${plot.moistureThreshold}%，未来24小时预计降雨 ${rain.value} mm，建议核对现场后补水。`};
  }
  return {state: 'ok', reason: `含水率 ${moisture.value}% 已达到地块阈值 ${plot.moistureThreshold}%，当前无需补水。`};
}

// A newer model run can describe tomorrow while an earlier run still covers today.
// If no window applies, return the newest issue so the UI can show its stale flag.
export function latestSampleTime(farm, plot, field, profile) {
  const match = `s.farm_id=${farm} AND s.plot_id=${plot} AND s.field=${field} AND ${eligibleSample(profile)}
    AND (s.field<>'condition' OR instr(s.value_json,'预报')=0)`;
  return `coalesce(CASE WHEN ${field}='forecastRain' THEN (
      SELECT max(s.sampled_at) FROM field_samples s
      WHERE ${match} AND s.sampled_at >= ? AND
        coalesce(json_extract(s.value_json,'$.validFrom'), s.sampled_at) BETWEEN ? AND ?
    ) END, (SELECT max(s.sampled_at) FROM field_samples s WHERE ${match}))`;
}

export function forecastTimeBounds(now) {
  return [now - DAY, now - HOUR, now + HOUR].map(ms => new Date(ms).toISOString());
}

// Walk the existing primary key once per configured plot and field, including all
// sources at the newest instant. A farm overview need not scan historical samples.
export async function latestRows(db, {farmId, plotId, crop}, now, includeHistory = false, includeLastAnomaly = false) {
  const filters = [], params = [];
  if (farmId !== undefined) { filters.push('f.id = ?'); params.push(farmId); }
  if (crop !== undefined) { filters.push("json_extract(f.document,'$.crop') = ?"); params.push(crop); }
  if (plotId !== undefined) { filters.push("json_extract(p.value,'$.id') = ?"); params.push(plotId); }
  const targets = `SELECT f.id, json_extract(p.value,'$.id'), p.value FROM field_farms f, json_each(f.document,'$.plots') p
    ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''}`;
  const keys = fields.map(key => "('" + key + "')").join(',');
  const payload = "json_object('value',CASE WHEN json_type(s.value_json,'$.epoch') IS NOT NULL THEN json_extract(s.value_json,'$.value') ELSE json(s.value_json) END,'sampledAt',s.sampled_at,'source',s.source)";
  const anomaly = includeLastAnomaly ? ` UNION ALL SELECT s.farm_id,s.plot_id,'lastPestAnomaly',${payload}
    FROM targets t CROSS JOIN field_samples s WHERE s.farm_id=t.farm AND s.plot_id=t.plot AND s.field='pest'
      AND s.sampled_at=(SELECT max(a.sampled_at) FROM field_samples a WHERE a.farm_id=t.farm AND a.plot_id=t.plot
        AND a.field='pest' AND json_extract(a.value_json,'$.status') IN ('confirmed','suspected'))` : '';
  const history = includeHistory ? ` UNION ALL SELECT farm_id,plot_id,'history',payload FROM (
      SELECT s.farm_id,s.plot_id,CASE WHEN ${eligibleSample('t.profile')} THEN ${payload}
        ELSE json_set(${payload},'$.currentBinding',json('false')) END AS payload
      FROM targets t JOIN field_samples s ON s.farm_id=t.farm AND s.plot_id=t.plot
      WHERE s.field='moisture' ORDER BY sampled_at DESC,source DESC LIMIT 100)` : '';
  params.push(...forecastTimeBounds(now), new Date(now - DAY).toISOString(),
    new Date(now + HOUR).toISOString(), new Date(now).toISOString());
  const query = `WITH targets(farm,plot,profile) AS (${targets}), keys(field) AS (VALUES ${keys})
    SELECT s.farm_id,s.plot_id,s.field,${payload} AS payload
    FROM targets t CROSS JOIN keys k CROSS JOIN field_samples s
    WHERE s.farm_id=t.farm AND s.plot_id=t.plot AND s.field=k.field
      AND ${eligibleSample('t.profile')} AND s.sampled_at=${latestSampleTime('t.farm','t.plot','k.field','t.profile')}
    UNION ALL SELECT s.farm_id,s.plot_id,'displayForecast',${payload}
    FROM targets t CROSS JOIN field_samples s
    WHERE s.farm_id=t.farm AND s.plot_id=t.plot AND s.field='forecastRain' AND s.sampled_at=(
      SELECT max(f.sampled_at) FROM field_samples f WHERE f.farm_id=t.farm AND f.plot_id=t.plot AND f.field='forecastRain'
        AND f.sampled_at > ? AND coalesce(json_extract(f.value_json,'$.validFrom'),f.sampled_at) <= ?
        AND coalesce(json_extract(f.value_json,'$.validTo'),strftime('%Y-%m-%dT%H:%M:%fZ',f.sampled_at,'+1 day')) > ?)${anomaly}${history}`;
  const {results} = await db.prepare(query).bind(...params).all();
  return results;
}

export function interpretReadings(plot, results, now) {
  const data = { metrics: {}, weather: {}, pest: null, lastPestAnomaly:null, history: [] };
  const moistures = [], forecastsBySource = new Map(), pests = [], lastAnomaly = [];
  for (const {field, payload: raw} of results) {
    const reading = JSON.parse(raw);
    if (field === 'pest' || field === 'lastPestAnomaly') {
      (field === 'pest' ? pests : lastAnomaly).push(pestReport(reading.value,reading.source,reading.sampledAt,now));
      continue;
    }
    if (field === 'history') { data.history.push(reading); continue; }
    // Older gateways stored the forecast product description as a current weather condition.
    if ((field === 'condition' && !isCurrentCondition(reading.value)) ||
        (field === 'currentWeather' && !isCurrentCondition(reading.value?.condition))) continue;
    const isCurrentWeather = field === 'currentWeather' || field === 'condition';
    const maxAge = metrics[field]?.[2] ?? (isCurrentWeather ? 2 * HOUR : DAY);
    reading.stale = now - Date.parse(reading.sampledAt) > maxAge;
    if (Object.hasOwn(metrics, field) || isCurrentWeather) reading.validUntil = new Date(Date.parse(reading.sampledAt) + maxAge).toISOString();
    if (field === 'forecastRain' || field === 'displayForecast') {
      const sample = reading.value;
      if (typeof sample === 'number') {
        reading.validFrom = reading.sampledAt;
        reading.validTo = new Date(Date.parse(reading.sampledAt) + DAY).toISOString();
      } else {
        Object.assign(reading, sample);
        reading.source = reading.source.split('\u001f', 1)[0];
      }
      if (field === 'displayForecast') {
        if (Date.parse(reading.validFrom) <= now + HOUR && now < Date.parse(reading.validTo)) {
          const previous = data.weather.displayForecast;
          if (!previous || reading.validFrom > previous.validFrom ||
              (reading.validFrom === previous.validFrom && reading.source > previous.source)) data.weather.displayForecast = reading;
        }
        continue;
      }
      reading.stale ||= Math.abs(now - Date.parse(reading.validFrom)) > HOUR;
      const previous = forecastsBySource.get(reading.source);
      // Prefer an applicable window and then the latest window for this model run and provider.
      if (!previous || (previous.stale && !reading.stale) ||
          (reading.stale === previous.stale && reading.validFrom > previous.validFrom)) forecastsBySource.set(reading.source, reading);
    } else {
      const group = Object.hasOwn(metrics, field) ? data.metrics : data.weather;
      if (!group[field] || group[field].source < reading.source) group[field] = reading;
      if (field === 'moisture') moistures.push(reading);
    }
  }
  data.pest = summarizePest(pests);
  data.lastPestAnomaly = summarizePest(lastAnomaly);
  const forecasts = [...forecastsBySource.values()].sort((a,b) => Number(a.stale) - Number(b.stale) ||
    b.validFrom.localeCompare(a.validFrom) || b.source.localeCompare(a.source));
  if (forecasts.length) data.weather.forecastRain = forecasts[0];
  data.history.sort((a,b) => a.sampledAt.localeCompare(b.sampledAt) || a.source.localeCompare(b.source));
  if (moistures.length) {
    moistures.sort((a,b) => b.source.localeCompare(a.source));
    data.metrics.moisture = moistures[0];
  }
  data.irrigation = irrigation(plot, moistures, forecasts);
  return {data, moistures, forecasts};
}
