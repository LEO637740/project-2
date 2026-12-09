import { eligibleSample, plotSensors } from './field-sensors.js';
import { cropValue, id, object, requireValue, roundArea } from './field-validation.js';
import { DAY, latestRows, interpretReadings, metrics } from './field-readings.js';
import { taskDocument, recordDocument } from './field-tasks.js';
import { mergePlantingProfile } from './field-farms.js';
import { projectedCamera, validEzviz } from './field-cameras.js';

export const cropLabels = { coffee: '咖啡', tea: '茶树', macadamia: '澳洲坚果' };
const kinds = { water: '补水', spray: '病虫害排查/打药', inspect: '巡检', system: '系统' };
const modes = { auto_recovery: '自动恢复', manual_complete: '人工完成', manual_report: '人工上报' };
const localDate = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit'});
const localWeekday = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', weekday:'long'});

export function validateFilters(input, keys) {
  object(input, keys);
  if (input.crop !== undefined) cropValue(input.crop);
  if (input.farmId !== undefined) id(input.farmId);
  if (input.plotId !== undefined) id(input.plotId);
}

function sqlFilters(filters, columns) {
  const conditions = [], values = [];
  for (const [key, column] of Object.entries(columns)) {
    if (filters[key] === undefined) continue;
    conditions.push(column + ' = ?');
    values.push(filters[key]);
  }
  return { clause: conditions.length ? ' WHERE ' + conditions.join(' AND ') : '', values };
}

export async function farmDocuments(db, filters = {}, includeDisabledCameras = false, now = Date.now()) {
  const {clause, values} = sqlFilters(filters, {crop: "json_extract(document,'$.crop')", farmId: 'id'});
  const {results} = await db.prepare(`SELECT document, (SELECT json_group_array(plot_id) FROM
    (SELECT plot_id FROM field_retired_plots WHERE farm_id=field_farms.id ORDER BY plot_id)) AS retired_ids
    FROM field_farms` + clause + ' ORDER BY id').bind(...values).all();
  return results.map(row => {
    const farm = JSON.parse(row.document);
    farm.plots = farm.plots.map(plot => mergePlantingProfile(null, plot));
    // Older whole-farm imports could carry a manually entered total alongside the individual plot areas.
    if (farm.plots.length) farm.area = roundArea(farm.plots);
    const retiredIds = JSON.parse(row.retired_ids);
    if (retiredIds.length) farm.retiredPlotIds = retiredIds;
    for (const plot of farm.plots) {
      delete plot._metricRules;
      delete plot.removedCameraVersions;
      if (plot.camera?.disabled && !includeDisabledCameras) delete plot.camera;
      if (plot.camera) plot.camera = projectedCamera(plot.camera, now, includeDisabledCameras);
      if (plot.additionalCameras) plot.additionalCameras = plot.additionalCameras
        .filter(camera => includeDisabledCameras || !camera.disabled)
        .map(camera => projectedCamera(camera, now, includeDisabledCameras));
    }
    return farm;
  });
}

export async function readAdminFarms(db, filters, now) {
  validateFilters(filters, []);
  const farms = await farmDocuments(db, {}, true, now);
  const registered = new Map();
  for (const farm of farms) {
    for (const plot of farm.plots) {
      const statuses = [];
      for (const sensor of plotSensors(plot)) {
        const status = {state:'pending'};
        if (sensor === plot.sensor) plot.sensorStatus = status;
        if (sensor.deviceId) {
          registered.set(JSON.stringify([farm.id,plot.id,sensor.deviceId]), status);
          statuses.push({deviceId:sensor.deviceId, status});
        }
      }
      if (statuses.length) plot.sensorStatuses = statuses;
    }
  }
  if (!registered.size) return {farms};
  // Track the bound source even if another probe submitted a newer reading for the same plot.
  const fields = Object.keys(metrics);
  const {results} = await db.prepare(`WITH plots(farm,plot,profile) AS (
      SELECT f.id,json_extract(p.value,'$.id'),p.value FROM field_farms f,json_each(f.document,'$.plots') p
    ), probes(farm,plot,profile,source) AS (
      SELECT farm,plot,profile,json_extract(profile,'$.sensor.deviceId') FROM plots
      UNION ALL SELECT farm,plot,profile,json_extract(extra.value,'$.deviceId') FROM plots,json_each(profile,'$.additionalSensors') extra
    ), fields(field) AS (VALUES ${fields.map(() => '(?)').join(',')})
    SELECT p.farm AS farm_id, p.plot AS plot_id, p.source, k.field, (
      SELECT max(s.sampled_at) FROM field_samples s WHERE s.farm_id=p.farm AND s.plot_id=p.plot AND s.field=k.field
        AND s.source=p.source AND ${eligibleSample('p.profile')}
    ) AS sampled_at FROM probes p CROSS JOIN fields k WHERE p.source IS NOT NULL`).bind(...fields).all();
  for (const row of results) {
    const status = registered.get(JSON.stringify([row.farm_id,row.plot_id,row.source]));
    if (!status || !row.sampled_at) continue;
    const fresh = now - Date.parse(row.sampled_at) <= metrics[row.field][2];
    if (fresh || status.state === 'pending') status.state = fresh ? 'receiving' : 'stale';
    if (!status.sampledAt || row.sampled_at > status.sampledAt) status.sampledAt = row.sampled_at;
  }
  return {farms};
}

export async function listIngestCameras(db, input) {
  object(input, []);
  const {results} = await db.prepare(`WITH plots(farm_id,plot_id,document) AS (
      SELECT f.id,json_extract(p.value,'$.id'),p.value FROM field_farms f,json_each(f.document,'$.plots') p
    ), bindings(farm_id,plot_id,camera_id,camera) AS (
      SELECT farm_id,plot_id,NULL,json_extract(document,'$.camera') FROM plots
      UNION ALL SELECT farm_id,plot_id,json_extract(e.value,'$.id'),e.value
        FROM plots,json_each(plots.document,'$.additionalCameras') e
    ) SELECT farm_id,plot_id,camera_id,json_extract(camera,'$.deviceSerial') AS deviceSerial,
      json_extract(camera,'$.channelNo') AS channelNo,coalesce(json_extract(camera,'$.bindingVersion'),1) AS bindingVersion,
      json_extract(camera,'$.expiresAt') AS expiresAt,json_extract(camera,'$.updatedAt') AS updatedAt
    FROM bindings WHERE camera IS NOT NULL AND coalesce(json_extract(camera,'$.disabled'),0)=0
      AND coalesce(json_extract(camera,'$.mode'),'ezviz')='ezviz' AND json_extract(camera,'$.deviceSerial') IS NOT NULL
    ORDER BY farm_id,plot_id,camera_id`).all();
  return {cameras:results.filter(validEzviz).map(row => ({
    farmId:row.farm_id, plotId:row.plot_id, ...(row.camera_id === null ? {} : {cameraId:row.camera_id}),
    deviceSerial:row.deviceSerial, channelNo:row.channelNo, bindingVersion:row.bindingVersion,
    ...(row.expiresAt ? {expiresAt:row.expiresAt} : {}), ...(row.updatedAt ? {updatedAt:row.updatedAt} : {}),
  }))};
}

// A retired identity belongs to its original farm even after that farm is renamed.
function historyWithNames(rows, order) {
  return `WITH chosen AS (${rows})
    SELECT c.*,coalesce(r.farm_name,json_extract(f.document,'$.name'),c.farm_id) AS farm_name,
      CASE WHEN r.plot_id IS NOT NULL THEN coalesce(r.plot_name,'已退役地块（' || r.plot_id || '，原名未留存）')
        ELSE coalesce((SELECT json_extract(p.value,'$.name') FROM json_each(f.document,'$.plots') p
          WHERE json_extract(p.value,'$.id')=c.plot_id),c.plot_id) END AS plot_name,
      r.plot_id IS NOT NULL AS plot_retired
    FROM chosen c LEFT JOIN field_farms f ON f.id=c.farm_id
    LEFT JOIN field_retired_plots r ON r.farm_id=c.farm_id AND r.plot_id=c.plot_id
    ORDER BY ${order}`;
}

async function tasks(db, filters, includeClosed) {
  const {clause, values} = sqlFilters(filters, {crop: 'crop', farmId: 'farm_id', plotId: 'plot_id'});
  const where = clause ? clause + ' AND ' : ' WHERE ';
  const open = 'SELECT * FROM field_task_state' + where + "status = 'open'";
  const recent = 'SELECT * FROM field_task_state' + where + "status <> 'open' ORDER BY updated_at DESC, id LIMIT 200";
  const query = includeClosed ? `SELECT * FROM (${open} UNION ALL SELECT * FROM (${recent}))` : open;
  const {results} = await db.prepare(historyWithNames(query, 'c.triggered_at DESC,c.id'))
    .bind(...(includeClosed ? [...values, ...values] : values)).all();
  return results.map(taskDocument);
}

export async function readRecords(db, filters) {
  validateFilters(filters, ['crop','farmId','plotId']);
  const {clause, values} = sqlFilters(filters, {crop: 'crop', farmId: 'farm_id', plotId: 'plot_id'});
  const query = historyWithNames('SELECT * FROM field_record_state' + clause + ' ORDER BY recorded_at DESC,id LIMIT 200',
    'c.recorded_at DESC,c.id');
  const {results} = await db.prepare(query).bind(...values).all();
  return results.map(recordDocument);
}

export async function readRecordScopes(db, filters) {
  validateFilters(filters,['crop']);
  const {clause,values} = sqlFilters(filters,{crop:'crop'});
  const rows = 'SELECT DISTINCT farm_id,plot_id FROM field_records' + clause;
  const {results} = await db.prepare(historyWithNames(rows,'c.farm_id,c.plot_id')).bind(...values).all();
  return {crop:filters.crop ?? null,scopes:results.map(r=>({farmId:r.farm_id,plotId:r.plot_id,farmName:r.farm_name,
    plotName:r.plot_name,plotRetired:Boolean(r.plot_retired)}))};
}

export async function readTaskHistory(db, input) {
  object(input,['taskId','recordId']);
  requireValue((input.taskId === undefined) !== (input.recordId === undefined),'请指定一个任务编号或记录编号。');
  let taskId, selected;
  if (input.recordId !== undefined) {
    selected = await db.prepare(historyWithNames('SELECT * FROM field_record_state WHERE id=?','c.id')).bind(id(input.recordId)).first();
    requireValue(selected,'未找到该处理记录。',404);
    taskId = selected.task_id;
  } else taskId = id(input.taskId);
  if (!taskId) return {task:null,records:[recordDocument(selected)],reviewEvents:[]};
  const [task,records,events] = await Promise.all([
    db.prepare(historyWithNames('SELECT * FROM field_task_state WHERE id=?','c.id')).bind(taskId).first(),
    db.prepare(historyWithNames('SELECT * FROM field_record_state WHERE task_id=?','c.recorded_at,c.id')).bind(taskId).all(),
    db.prepare('SELECT * FROM field_task_review_events WHERE task_id=? ORDER BY id').bind(taskId).all(),
  ]);
  requireValue(task,'未找到该任务。',404);
  return {task:taskDocument(task),records:records.results.map(recordDocument),reviewEvents:events.results.map(row=>({
    id:row.id,recordId:row.record_id,field:row.field,source:row.source,sampledAt:row.sampled_at,reportedAt:row.reported_at,
    value:JSON.parse(row.value_json), originalValue:row.original_json === null ? null : JSON.parse(row.original_json),
    reason:row.reason, reviewedAt:row.reviewed_at,operator:row.operator,note:row.note,
  }))};
}

async function pendingReviews(db, filters) {
  const {clause, values} = sqlFilters(filters,{crop:'crop',farmId:'farm_id'});
  const sql = 'SELECT * FROM field_task_state' + clause + (clause ? ' AND ' : ' WHERE ') + "review_status='pending'";
  const {results} = await db.prepare(historyWithNames(sql,'c.resolved_at DESC,c.id')).bind(...values).all();
  return results.map(taskDocument);
}

export async function readRetiredPlotHistory(db, params) {
  object(params, ['farmId', 'plotId', 'offset', 'kind']);
  const farmId = id(params.farmId), plotId = id(params.plotId);
  const kind = params.kind ?? 'samples';
  requireValue(['samples','tasks','records'].includes(kind), '历史类别应为 samples、tasks 或 records。');
  const offset = Number(params.offset ?? '0');
  requireValue(/^(0|[1-9]\d*)$/.test(params.offset ?? '0') && Number.isSafeInteger(offset), '历史采样分页位置无效。');
  const archive = await db.prepare('SELECT farm_name,plot_name,retired_at FROM field_retired_plots WHERE farm_id=? AND plot_id=?')
    .bind(farmId, plotId).first();
  requireValue(archive, '未找到该基地的已退役地块。', 404);
  const plotName = archive.plot_name ?? `已退役地块（${plotId}，原名未留存）`;
  const names = {farm_name:archive.farm_name, plot_name:plotName, plot_retired:1};
  // A retired plot is immutable. Break timestamp ties by the primary key so
  // subsequent pages and retried requests always address the same rows.
  const queries = {
    samples:'SELECT field,sampled_at,source,value_json FROM field_samples WHERE farm_id=? AND plot_id=? ORDER BY sampled_at DESC,field,source',
    tasks:'SELECT * FROM field_task_state WHERE farm_id=? AND plot_id=? ORDER BY triggered_at DESC,id',
    records:'SELECT * FROM field_record_state WHERE farm_id=? AND plot_id=? ORDER BY recorded_at DESC,id',
  };
  const {results} = await db.prepare(queries[kind] + ' LIMIT 101 OFFSET ?').bind(farmId, plotId, offset).all();
  const items = results.slice(0, 100).map(row => {
    if (kind === 'tasks') return taskDocument({...row, ...names});
    if (kind === 'records') return recordDocument({...row, ...names});
    const value = JSON.parse(row.value_json);
    return {field:row.field, value:value?.epoch ? value.value : value, sampledAt:row.sampled_at, source:row.source.split('\u001f', 1)[0]};
  });
  return {farmId, plotId, farmName:archive.farm_name, plotName, retiredAt:archive.retired_at,
    [kind]:items, nextOffset:results.length > 100 ? offset + 100 : null};
}

// Every cell is text. Prefix spreadsheet formulas before applying CSV quoting, including formulas
// hidden behind whitespace/BOM and full-width operators recognized by localized spreadsheet apps.
function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\t\r\n]|^\s*[=+@＝＋＠－-]/u.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"','""') + '"' : text;
}

export async function recordsCsv(db, {cursor, ...filters}) {
  validateFilters(filters, ['crop','farmId','plotId']);
  const scopeKey = [filters.crop,filters.farmId,filters.plotId].map(key=>key ?? '').join('/');
  let after = null;
  if (cursor !== undefined) {
    try { if (cursor.length <= 4096) after = JSON.parse(decodeURIComponent(cursor)); } catch {}
    requireValue(Array.isArray(after) && after.length === 4 && after[0] === scopeKey &&
      Number.isSafeInteger(after[1]) && after[1] >= 0 && typeof after[2] === 'string' && after[2].length <= 64 &&
      typeof after[3] === 'string' && after[3].length <= 256, '导出游标无效或筛选范围已改变。');
  }
  const {clause, values} = sqlFilters(filters, {crop:'crop',farmId:'farm_id',plotId:'plot_id'});
  const chosen = `SELECT r.id,r.recorded_at,r.farm_id,r.plot_id,r.crop,r.kind,r.mode,r.summary,
    r.task_id,r.task_title,r.task_status,r.review_status,t.trigger_source,
    CASE WHEN r.mode='auto_recovery' THEN json_extract(r.detail_json,'$.source') END AS measurement_source,
    json_extract(r.detail_json,'$.operator') AS operator,
    (SELECT group_concat(CASE WHEN n<=16 THEN substr(person,1,200) ELSE '更多复核人见任务详情' END,'、') FROM (
      SELECT e.operator AS person,row_number() OVER (ORDER BY min(e.id)) AS n FROM field_task_review_events e
      WHERE e.task_id=r.task_id AND e.record_id=r.id AND e.reviewed_at IS NOT NULL AND e.operator IS NOT NULL
      GROUP BY e.operator ORDER BY min(e.id) LIMIT 17
    )) AS reviewers
    FROM matching m JOIN field_record_state r ON r.id=m.id LEFT JOIN field_tasks t ON t.id=r.task_id`;
  // Bound both row count and UTF-8 payload before D1 materializes the response. The left
  // join retains the true count even when a legacy oversized first row exceeds the budget.
  const sorted = historyWithNames(chosen,'c.recorded_at DESC,c.id');
  // Care records are append-only. Freeze the first page's insert watermark so concurrent
  // reports, even backdated ones, cannot enter later pages. Read current review metadata per page.
  const sql = `WITH scope AS (SELECT rowid AS seq,id,recorded_at FROM field_records ${clause}),
    snapshot AS (SELECT coalesce(?,(SELECT max(seq) FROM scope),0) AS watermark),
    frozen AS (SELECT id,recorded_at FROM scope WHERE seq <= (SELECT watermark FROM snapshot)),
    matching AS (SELECT id,recorded_at,count(*) OVER () AS remaining FROM frozen
      ${after ? 'WHERE recorded_at < ? OR (recorded_at = ? AND id > ?)' : ''}
      ORDER BY recorded_at DESC,id LIMIT 10000),
    named AS (${sorted}), sized AS (SELECT named.*,
    sum(256 + length(CAST(json_array(id,recorded_at,farm_id,plot_id,crop,kind,mode,summary,farm_name,plot_name,
      task_id,task_title,task_status,review_status,measurement_source,trigger_source,operator,reviewers) AS BLOB)))
      OVER (ORDER BY recorded_at DESC,id ROWS UNBOUNDED PRECEDING) AS projected_bytes FROM named)
    SELECT counts.*,s.* FROM (SELECT (SELECT count(*) FROM frozen) AS total,(SELECT watermark FROM snapshot) AS watermark,
      coalesce((SELECT remaining FROM matching LIMIT 1),0) AS remaining,
      (SELECT id FROM matching ORDER BY recorded_at DESC,id LIMIT 1) AS first_id) counts
    LEFT JOIN sized s ON s.projected_bytes<=? ORDER BY s.recorded_at DESC,s.id`;
  const {results} = await db.prepare(sql).bind(...values,after?.[1] ?? null,...(after ? [after[2],after[2],after[3]] : []),12*1024*1024).all();
  const {total,remaining,watermark,first_id} = results[0];
  if (results[0].id === null) results.length = 0;
  requireValue(remaining === 0 || results.length > 0, '单条历史记录超过导出字节上限，请管理员核查记录编号 ' + first_id + '。',413);
  const truncated = results.length < remaining;
  const last = results.at(-1);
  const next = truncated ? encodeURIComponent(JSON.stringify([scopeKey,watermark,last.recorded_at,last.id])) : null;
  const header = ['记录时间','作物','基地','地块','类型','方式','处理结果摘要','任务编号','任务名称','任务状态','复核状态',
    '记录编号','基地编号','地块编号','地块状态','结案方式','测值来源','触发测值来源','操作人','复核人'];
  const statuses = {open:'待处理',resolved_auto:'自动结案',resolved_manual:'人工结案',cancelled:'已取消'};
  const closure = {resolved_auto:'自动恢复',resolved_manual:'人工结案',cancelled:'地块退役取消'};
  const review = {pending:'冲突待复核',reviewed:'已复核'};
  // Encode successive chunks so even large exports never build a second full CSV string in memory.
  const encoder = new TextEncoder();
  let offset = 0;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(encoder.encode('\uFEFF' + header.join(',') + '\r\n')); },
    pull(controller) {
      const lines = [];
      for (const r of results.slice(offset,offset + 128)) {
        lines.push([r.recorded_at,cropLabels[r.crop],r.farm_name,r.plot_name,kinds[r.kind],
          r.kind === 'system' ? '系统归档' : modes[r.mode],r.summary,
          r.task_id,r.task_title,statuses[r.task_status],review[r.review_status] ?? '正常',r.id,r.farm_id,r.plot_id,
          r.plot_retired ? '已退役' : '在用',closure[r.task_status] ?? ({auto_recovery:'自动恢复',manual_complete:'人工结案'})[r.mode],
          r.measurement_source,r.trigger_source,r.operator,r.reviewers]
          .map(csvCell).join(',') + '\r\n');
      }
      if (lines.length) controller.enqueue(encoder.encode(lines.join('')));
      offset += lines.length;
      if (offset >= results.length) controller.close();
    },
  });
  return new Response(stream, {headers:{
    'content-type':'text/csv; charset=utf-8', 'content-disposition':'attachment; filename="care-records.csv"',
    'X-Export-Count':String(results.length),'X-Total-Count':String(total),'X-Export-Truncated':String(truncated),
    'X-Export-Offset':String(total - remaining),...(next ? {'X-Export-Next-Cursor':next} : {}),
    'cache-control':'private, no-store', 'referrer-policy':'no-referrer', 'x-content-type-options':'nosniff',
  }});
}

export async function readPlotCare(db, filters) {
  const [openTasks, records] = await Promise.all([tasks(db, filters, false), readRecords(db, filters)]);
  return {openTasks, records};
}

function groupByPlot(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

// The callers pass only validated IDs, which cannot contain a slash.
export async function collectFieldData(db, filters, now, documents, includeClosed = false) {
  const [farms, samples, taskList, records] = await Promise.all([
    documents ?? farmDocuments(db, filters, false, now), latestRows(db, filters, now, false, true), tasks(db, filters, includeClosed), readRecords(db, filters),
  ]);
  const readings = groupByPlot(samples, row => row.farm_id + '/' + row.plot_id);
  const openByPlot = groupByPlot(taskList.filter(t => t.status === 'open'), t => t.farmId + '/' + t.plotId);
  const enriched = farms.map(farm => {
    const plots = farm.plots.filter(p => !filters.plotId || p.id === filters.plotId).map(plot => {
      const key = farm.id + '/' + plot.id;
      const {data} = interpretReadings(plot, readings.get(key) ?? [], now);
      return {...plot, metrics:data.metrics, weather:data.weather, pest:data.pest, lastPestAnomaly:data.lastPestAnomaly, irrigation:data.irrigation,
        openTasks: openByPlot.get(key) ?? []};
    });
    return {...farm, plots, computedArea:roundArea(farm.plots), plotCount:plots.length,
      openTaskCount:plots.reduce((n, plot) => n + plot.openTasks.length, 0)};
  });
  return { farms:enriched, tasks:taskList, records };
}

export function summarizeWeather(farm, now) {
  let current = null, forecast = null;
  for (const plot of farm?.plots ?? []) {
    const candidates = [];
    const report = plot.weather.currentWeather;
    if (report && now < Date.parse(report.validUntil)) {
      candidates.push({...report.value, sampledAt:report.sampledAt, source:report.source, validUntil:report.validUntil});
    }
    // Group legacy station readings only when the plot, source and observation time agree.
    const station = new Map();
    for (const [field, reading] of Object.entries({condition:plot.weather.condition,
      airTemp:plot.metrics.airTemp, humidity:plot.metrics.humidity})) {
      if (!reading || now >= Date.parse(reading.validUntil)) continue;
      const key = JSON.stringify([reading.source,reading.sampledAt]);
      const values = station.get(key) ?? {kind:'station', sampledAt:reading.sampledAt, source:reading.source, validUntil:reading.validUntil};
      values[field] = reading.value;
      station.set(key,values);
    }
    for (const candidate of [...candidates,...station.values()]) {
      if (candidate.condition == null && candidate.airTemp == null) continue;
      if (!current || candidate.sampledAt > current.sampledAt ||
          (candidate.sampledAt === current.sampledAt && candidate.kind === 'station' && current.kind === 'model')) current = candidate;
    }
    const rain = plot.weather.displayForecast;
    if (rain && (!forecast || rain.sampledAt > forecast.sampledAt ||
        (rain.sampledAt === forecast.sampledAt && rain.validFrom > forecast.validFrom))) {
      forecast = {value:rain.value, sampledAt:rain.sampledAt, source:rain.source, validFrom:rain.validFrom, validTo:rain.validTo,
        validUntil:new Date(Math.min(Date.parse(rain.sampledAt) + DAY, Date.parse(rain.validTo))).toISOString()};
    }
  }
  const latest = !current || (forecast && forecast.sampledAt > current.sampledAt) ? forecast : current;
  return {location:farm?.location ?? null, condition:current?.condition ?? null, airTemp:current?.airTemp ?? null,
    forecastRain:forecast?.value ?? null, sampledAt:latest?.sampledAt ?? null, source:latest?.source ?? null, current, forecast};
}

export async function readOverview(db, filters, now) {
  validateFilters(filters, ['crop','farmId']);
  const [data,pending] = await Promise.all([collectFieldData(db, filters, now, undefined, true), pendingReviews(db, filters)]);
  const cropSummaries = {};
  for (const [crop, label] of Object.entries(cropLabels)) {
    const farms = data.farms.filter(f => f.crop === crop);
    const open = farms.flatMap(f => f.plots.flatMap(p => p.openTasks));
    const totalArea = roundArea(farms.map(f => ({area:f.plotCount ? f.computedArea : f.area})));
    cropSummaries[crop] = {crop, label, baseCount:farms.length, plotCount:farms.reduce((n,f) => n + f.plotCount, 0),
      totalArea, openTaskCount:open.length, waterTaskCount:open.filter(t=>t.kind==='water').length,
      sprayTaskCount:open.filter(t=>t.kind==='spray').length};
  }
  const farms = data.farms.map(farm => ({...farm, weatherSummary:summarizeWeather(farm, now)}));
  const weatherSummary = farms.reduce((summary, farm) =>
    (farm.weatherSummary.sampledAt ?? '') > (summary.sampledAt ?? '') ? farm.weatherSummary : summary, summarizeWeather(null, now));
  return {...data, farms, pendingReviews:pending, serverTime:new Date(now).toISOString(), localDate:localDate.format(now),
    localWeekday:localWeekday.format(now), weatherSummary, cropSummaries};
}
