import { readNotifications, readAdminNotifications, prepareNotificationDelivery, deliverNotifications } from './field-notifications.js';
import { ensureFieldCareAudit, auditRejectedCorrection } from './field-care-evidence.js';
import { metricAdmission } from './field-sensors.js';
import { FieldError, requireValue, object, text, id, number } from './field-validation.js';
import { saveWholeFarm, getPlot, updateCamera, saveAdditionalCamera, saveFarmMetadata, upsertPlot, deletePlot } from './field-farms.js';
import { metrics, DAY, latestRows, interpretReadings, isCurrentCondition } from './field-readings.js';
import { evaluateTasks, completeTask, createTask, reportCare, reviewTask } from './field-tasks.js';
import { farmDocuments, readOverview, readRecords, recordsCsv, readRecordScopes, readPlotCare, readTaskHistory, readRetiredPlotHistory, readAdminFarms, listIngestCameras } from './field-views.js';
import { readPestHistory } from './field-pest.js';
import { readAssistant } from './field-assistant.js';
import { ensureRetiredPlotArchive } from './field-retirement.js';

const maxBodyBytes = 65_536;

function utcTimestamp(input) {
  const match = typeof input === 'string' && /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,3})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(input);
  requireValue(match && Number(match[1]) >= 1000 && Number(match[2]) >= 1 && Number(match[2]) <= 12 &&
    Number(match[3]) >= 1 && Number(match[3]) <= new Date(Date.UTC(+match[1], +match[2], 0)).getUTCDate(), '采样时间须包含合法日期、秒和时区，最多保留毫秒。');
  const millis = Date.parse(input);
  requireValue(Number.isFinite(millis), '时间无效。');
  return new Date(millis).toISOString();
}
function observations(input, sampledAt) {
  const entries = [];
  if (input.metrics !== undefined) {
    for (const [key, value] of Object.entries(object(input.metrics, Object.keys(metrics)))) {
      entries.push([key, number(value, key, metrics[key][0], metrics[key][1])]);
    }
  }
  if (input.weather !== undefined) {
    const weather = object(input.weather, ['forecastRain', 'condition', 'validFrom', 'validTo', 'current']);
    if (weather.current !== undefined) {
      const current = object(weather.current, ['kind','airTemp','humidity','condition','weatherCode']);
      requireValue(current.kind === 'model' || current.kind === 'station', '当前天气须注明模式估算或现场观测。');
      const value = {kind:current.kind, airTemp:number(current.airTemp,'当前气温',-100,100),
        humidity:number(current.humidity,'当前相对湿度',0,100), condition:text(current.condition,'当前天气现象')};
      requireValue(isCurrentCondition(value.condition), '当前天气现象应填写晴、阴、小雨等当前状况。');
      if (current.weatherCode !== undefined) {
        requireValue(Number.isInteger(current.weatherCode) && current.weatherCode >= 0 && current.weatherCode <= 99, '当前天气代码无效。');
        value.weatherCode = current.weatherCode;
      }
      entries.push(['currentWeather', value]);
    }
    const hasWindow = weather.validFrom !== undefined || weather.validTo !== undefined;
    requireValue(!hasWindow || (weather.validFrom !== undefined && weather.validTo !== undefined && weather.forecastRain !== undefined),
      '预报有效期必须和24小时降水量一起提交，且需要同时提供 validFrom 和 validTo。');
    if (weather.forecastRain !== undefined) {
      const amount = number(weather.forecastRain, '24小时预报降雨', 0);
      const validFrom = hasWindow ? utcTimestamp(weather.validFrom) : sampledAt;
      const validTo = hasWindow ? utcTimestamp(weather.validTo) : new Date(Date.parse(sampledAt) + DAY).toISOString();
      requireValue(Date.parse(validTo) - Date.parse(validFrom) === DAY && validTo > sampledAt, '预报窗口应覆盖连续24小时，且结束时间晚于起报时间。');
      // A default window is implicit in the issue time. Keep its pre-window storage representation for idempotent retries.
      entries.push(['forecastRain', validFrom === sampledAt ? amount : {value: amount, validFrom, validTo}]);
    }
    if (weather.condition !== undefined) entries.push(['condition', text(weather.condition, '天气')]);
  }
  if (input.pest !== undefined) {
    const pest = object(input.pest, ['status', 'finding']);
    requireValue(['clear', 'suspected', 'confirmed'].includes(pest.status), '病虫害状态无效。');
    entries.push(['pest', { status: pest.status, finding: text(pest.finding, '检测结果', 2000) }]);
  }
  requireValue(entries.length > 0, '至少需要一项实测指标、天气或病虫害结果。');
  return entries;
}
async function body(request) {
  requireValue(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json', '请使用 application/json。', 415);
  requireValue(Number(request.headers.get('content-length')) <= maxBodyBytes, '上报内容过长。', 413);
  const reader = request.body?.getReader();
  requireValue(reader, '缺少请求内容。');
  const chunks = [];
  let length = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBodyBytes) { await reader.cancel(); throw new FieldError(413, '上报内容过长。'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new FieldError(400, 'JSON 格式无效。'); }
}
async function writeSample(db, input, now) {
  object(input, ['farmId', 'plotId', 'source', 'sampledAt', 'metrics', 'weather', 'pest']);
  const farmId = id(input.farmId), plotId = id(input.plotId);
  const source = text(input.source, '来源', 128), sampledAt = utcTimestamp(input.sampledAt);
  requireValue(Date.parse(sampledAt) <= now, '采样时间不能晚于当前时间。');
  const entries = observations(input, sampledAt);
  const load = db.prepare(`SELECT p.value AS profile FROM field_farms f, json_each(f.document,'$.plots') p
    WHERE f.id=? AND json_extract(p.value,'$.id')=?`).bind(farmId, plotId);
  const current = await load.first();
  requireValue(current, '未找到该基地的地块，请先核对现场档案。', 404);
  const metricKeys = Object.keys(input.metrics ?? {});
  const profile = JSON.parse(current.profile);
  const epoch = metricAdmission(profile, source, metricKeys);
  const checkBinding = metricKeys.length ? `AND json_extract(p.value,'$._metricRules') IS ?
    AND json_extract(p.value,'$.sensor.deviceId') IS ?` : '';
  // One statement keeps a multi-field report atomic. An exact retry succeeds.
  // A conflicting value from the same source and instant rejects the whole report.
  const placeholders = entries.map(() => '(?, ?, ?)').join(', ');
  const query = `WITH incoming(field,value_json,source) AS (VALUES ${placeholders}),
    incoming_rows AS (SELECT ? AS farm_id, ? AS plot_id, field, ? AS sampled_at, source, value_json FROM incoming)
    INSERT INTO field_samples (farm_id,plot_id,field,sampled_at,source,value_json)
    SELECT * FROM incoming_rows WHERE NOT EXISTS (
      SELECT 1 FROM incoming_rows n JOIN field_samples s USING (farm_id,plot_id,field,sampled_at,source)
      WHERE n.value_json <> s.value_json
    ) AND EXISTS (SELECT 1 FROM field_farms f, json_each(f.document,'$.plots') p
      WHERE f.id = incoming_rows.farm_id AND json_extract(p.value,'$.id') = incoming_rows.plot_id ${checkBinding})
    ON CONFLICT (farm_id,plot_id,field,sampled_at,source) DO UPDATE SET value_json = excluded.value_json`;
  // A model run can yield several rolling windows. A control separator cannot occur in submitted source IDs.
  const values = entries.flatMap(([key,value]) => [key, JSON.stringify(epoch && Object.hasOwn(metrics,key) ? {value,epoch} : value),
    key === 'forecastRain' && typeof value === 'object' ? source + '\u001f' + value.validFrom : source]);
  const previousBinding = metricKeys.length ? [profile._metricRules ? JSON.stringify(profile._metricRules) : null,
    profile.sensor?.deviceId ?? null] : [];
  const result = await db.prepare(query).bind(...values, farmId, plotId, sampledAt, ...previousBinding).run();
  if (!result.meta.changes && metricKeys.length) {
    const latest = await load.first();
    if (latest) metricAdmission(JSON.parse(latest.profile), source, metricKeys);
  }
  if (!result.meta.changes) await auditRejectedCorrection(db,farmId,plotId,source,sampledAt,epoch,entries,now);
  requireValue(result.meta.changes === entries.length, '同一来源在该时刻已有不同记录，或地块档案已更新。', 409);
  await evaluateTasks(db, farmId, plotId, now);
  return {accepted: true, sampledAt};
}

function json(value, status = 200) {
  return Response.json(value, { status, headers: {
    'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
  } });
}

async function readPlot(db, params, now) {
  const farmId = id(params.farmId), plotId = id(params.plotId);
  const plot = await getPlot(db, farmId, plotId);
  const [rows, care] = await Promise.all([
    latestRows(db, {farmId, plotId}, now, true, true),
    readPlotCare(db, {farmId, plotId}),
  ]);
  return {...interpretReadings(plot, rows, now).data, ...care,
    plantCount:plot.plantCount ?? null, plantUnit:plot.plantUnit ?? null, soilNote:plot.soilNote ?? null};
}

async function listFarms(db, params, now) {
  return {farms: await farmDocuments(db, {}, false, now)};
}

async function exportRecords(db, params) {
  const {format = 'json', ...filters} = params;
  if (format === 'scopes') return readRecordScopes(db,filters);
  requireValue(format === 'json' || format === 'csv', '导出格式应为 json 或 csv。');
  return format === 'csv' ? recordsCsv(db, filters) : {records:await readRecords(db, filters)};
}

const readRoutes = new Map([
  ['GET /api/field/farms', listFarms],
  ['GET /api/field/notifications', readNotifications],
  ['GET /api/field/plot', readPlot],
  ['GET /api/field/pest-history', readPestHistory],
  ['GET /api/field/plot-history', readRetiredPlotHistory],
  ['GET /api/field/task-history', readTaskHistory],
  ['GET /api/field/overview', readOverview],
  ['GET /api/field/records', exportRecords],
  ['POST /api/field/assistant', readAssistant],
]);
const writeRoutes = new Map([
  ['GET /api/field/admin/farms', readAdminFarms],
  ['GET /api/field/admin/notifications', readAdminNotifications],
  ['GET /api/field/admin/overview', readOverview],
  ['GET /api/field/admin/records', exportRecords],
  ['GET /api/field/admin/pest-history', readPestHistory],
  ['GET /api/field/admin/plot-history', readRetiredPlotHistory],
  ['GET /api/field/admin/task-history', readTaskHistory],
  ['POST /api/field/farms', saveWholeFarm],
  ['POST /api/field/admin/verify', () => ({ok: true})],
  ['POST /api/field/admin/farms', saveFarmMetadata],
  ['POST /api/field/admin/cameras', saveAdditionalCamera],
  ['POST /api/field/admin/plots', upsertPlot],
  ['POST /api/field/admin/plots/delete', deletePlot],
  ['POST /api/field/tasks', createTask],
  ['POST /api/field/tasks/complete', completeTask],
  ['POST /api/field/tasks/review', reviewTask],
  ['POST /api/field/records', reportCare],
]);

const ingestRoutes = new Map([
  ['GET /api/field/ingest/cameras', listIngestCameras],
  ['POST /api/field/camera', updateCamera],
  ['POST /api/field/samples', writeSample],
]);

export async function handleFieldRequest(request, env, {clock = () => new Date(), notificationFetch = globalThis.fetch, waitUntil} = {}) {
  const url = new URL(request.url), route = request.method + ' ' + url.pathname;
  const read = env?.FIELD_READ_TOKEN, write = env?.FIELD_WRITE_TOKEN, ingest = env?.FIELD_INGEST_TOKEN;
  const validToken = token => typeof token === 'string' && token.length >= 16 && !/\s/.test(token);
  const enabled = Boolean(env?.DB?.prepare && validToken(read) && validToken(write) && read !== write &&
    (ingest === undefined || (validToken(ingest) && ingest !== read && ingest !== write)));
  if (route === 'GET /api/field/status') return json({enabled});
  try {
    requireValue(enabled, '现场数据服务尚未配置。', 503);
    const handler = readRoutes.get(route) ?? ingestRoutes.get(route) ?? writeRoutes.get(route);
    requireValue(handler, '未找到现场接口。', 404);
    const authorization = request.headers.get('authorization');
    if (ingest && authorization === 'Bearer ' + ingest) {
      requireValue(ingestRoutes.has(route), '采集口令仅可上报采样、续签镜头或读取续签清单。', 403);
    } else {
      const requiredToken = readRoutes.has(route) ? read : write;
      requireValue(authorization === 'Bearer ' + requiredToken, '需要有效的现场访问凭据。', 401);
    }
    await ensureRetiredPlotArchive(env.DB);
    await ensureFieldCareAudit(env.DB);
    const input = request.method === 'POST' && route !== 'POST /api/field/admin/verify'
      ? await body(request) : Object.fromEntries(url.searchParams);
    const now = +clock();
    const writesEvents = handler===writeSample || handler===createTask;
    let target;
    if (writesEvents) {
      // Optional notification setup cannot turn a valid sample or manual task into a failed write.
      try { target = await prepareNotificationDelivery(env,input?.farmId); } catch { /* business handler validates the target */ }
    }
    let dispatch = false;
    try {
      const result = await handler(env.DB,input,now);
      dispatch = true;
      return result instanceof Response ? result : json(result);
    } catch (error) {
      // A rejected immutable correction can still append genuine review evidence.
      dispatch = handler===writeSample && error instanceof FieldError && error.status===409;
      throw error;
    } finally {
      if (target && dispatch) {
        const job = deliverNotifications(env.DB,input.farmId,target,notificationFetch,now).catch(()=>{});
        if (waitUntil) {
          try { waitUntil(job); } catch { await job; }
        } else await job;
      }
    }
  } catch (error) {
    if (error instanceof FieldError) return json({error: {message: error.message}}, error.status);
    return json({error: {message: '现场数据服务暂不可用。'}}, 500);
  }
}
