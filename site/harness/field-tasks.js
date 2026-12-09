import { pestGuidance } from './field-pest.js';
import { eligibleSample } from './field-sensors.js';
import { latestRows, interpretReadings, latestSampleTime, forecastTimeBounds } from './field-readings.js';
import { id, object, requireValue, text } from './field-validation.js';

export function taskDocument(row) {
  return {
    id: row.id, farmId: row.farm_id, plotId: row.plot_id, crop: row.crop, kind: row.kind,
    ...(row.plot_name === undefined ? {} : {farmName:row.farm_name, plotName:row.plot_name, plotRetired:Boolean(row.plot_retired)}),
    status: row.status, title: row.title, reason: row.reason, triggerMetric: row.trigger_metric,
    manualCloseOnly:Boolean(row.manual_close_only ?? (row.trigger_metric == null)), recoveryHint:row.recovery_hint ?? null,
    reviewPending:row.review_status === 'pending', reviewStatus:row.review_status ?? null,
    triggerValue: row.trigger_value, thresholdValue: row.threshold_value, triggerSource: row.trigger_source,
    triggeredAt: row.triggered_at, resolvedAt: row.resolved_at, resolvedValue: row.resolved_value,
    resolvedSource: row.resolved_source, resolutionNote: row.resolution_note, updatedAt: row.updated_at,
  };
}

export function recordDocument(row) {
  return {
    id: row.id, farmId: row.farm_id, plotId: row.plot_id, crop: row.crop, taskId: row.task_id,
    ...(row.plot_name === undefined ? {} : {farmName:row.farm_name, plotName:row.plot_name, plotRetired:Boolean(row.plot_retired)}),
    kind: row.kind, mode: row.mode, summary: row.summary, detail: JSON.parse(row.detail_json),
    recordedAt: row.recorded_at, taskTitle:row.task_title ?? null, taskStatus:row.task_status ?? null,
    reviewPending:row.review_status === 'pending', reviewStatus:row.review_status ?? null,
  };
}

// A measurement is immutable at (plot, field, time, source). A newer reading or an
// additional co-timed source therefore changes either the latest time or its count.
function guardedPlot(farmId, plotId, document, rows, now) {
  const keys = ['moisture', 'forecastRain', 'rainfall', 'pest'];
  const versions = keys.map(key => {
    const group = rows.filter(row => row.field === key);
    return [key, group.length ? JSON.parse(group[0].payload).sampledAt : null, group.length];
  });
  return {
    sql: `WITH versions(field,stamp,n) AS (VALUES ${keys.map(() => '(?,?,?)').join(',')}),
      target AS (SELECT f.id AS farm_id, json_extract(p.value,'$.id') AS plot_id, json_extract(f.document,'$.crop') AS crop, p.value AS profile
        FROM field_farms f, json_each(f.document,'$.plots') p WHERE json_extract(p.value,'$.id') = ? AND f.id = ? AND f.document = ?),
      current_plot AS (
        SELECT * FROM target t WHERE NOT EXISTS (
          SELECT 1 FROM versions v WHERE
            v.stamp IS NOT ${latestSampleTime('t.farm_id','t.plot_id','v.field','t.profile')}
            OR v.n <> (SELECT count(*) FROM field_samples s
              WHERE s.farm_id=t.farm_id AND s.plot_id=t.plot_id AND s.field=v.field AND s.sampled_at=v.stamp AND ${eligibleSample('t.profile')})
        )
      )`,
    params: [...versions.flat(), plotId, farmId, document, ...forecastTimeBounds(now)],
  };
}

async function insertTask(db, target, task) {
  // Manual completion also acknowledges the measurements that preceded it. A retry
  // or an unrelated new metric must not re-create the closed incident.
  // An additional pest report can disclose an anomaly at the exact instant a clear
  // report closed a prior task. The new open task is still protected by the unique index.
  const barrier = task.metric ? `WHERE NOT EXISTS (
    SELECT 1 FROM field_tasks old WHERE old.farm_id=p.farm_id AND old.plot_id=p.plot_id AND old.kind=?
      AND coalesce(old.resolved_at, old.triggered_at) >= ?
      AND NOT (old.kind='spray' AND old.status='resolved_auto' AND old.resolved_at=?))` : 'WHERE 1';
  const sql = `${target.sql}
    INSERT INTO field_tasks(id,farm_id,plot_id,crop,kind,status,title,reason,trigger_metric,trigger_value,
      threshold_value,trigger_source,triggered_at,updated_at)
    SELECT ?,p.farm_id,p.plot_id,p.crop,?,'open',?,?,?,?,?,?,?,? FROM current_plot p
    ${barrier} ON CONFLICT DO NOTHING RETURNING *`;
  return await db.prepare(sql).bind(...target.params, crypto.randomUUID(), task.kind, task.title, task.reason,
    task.metric ?? null, task.value ?? null, task.threshold ?? null, task.source ?? null, task.at, task.at,
    ...(task.metric ? [task.kind, task.at, task.at] : [])).first();
}

async function insertClosure(db, taskId, mode, summary, detail, at, target) {
  const sql = `${target ? target.sql : ''}
    INSERT INTO field_records(id,farm_id,plot_id,crop,task_id,kind,mode,summary,detail_json,recorded_at)
    SELECT ?,t.farm_id,t.plot_id,t.crop,t.id,t.kind,?,?,?,? FROM field_tasks t
    WHERE t.id=? AND t.status='open'
      ${target ? 'AND EXISTS (SELECT 1 FROM current_plot) AND t.triggered_at < ?' : ''}
    RETURNING *`;
  return await db.prepare(sql).bind(...(target?.params ?? []), crypto.randomUUID(), mode, summary,
    JSON.stringify(detail), at, taskId, ...(target ? [at] : [])).first();
}

function waterAction(plot, {data, moistures, forecasts}, task) {
  const moisture = data.metrics.moisture;
  if (plot.moistureThreshold === undefined || !moisture || moisture.stale) return;
  const {value, source, sampledAt: at} = moisture;
  if (!task) {
    const held = forecasts.some(r => !r.stale && r.value >= plot.rainHoldMm);
    if (!held && moistures.every(r => r.value < plot.moistureThreshold)) {
      return {kind:'water', title:`${plot.name} 需补水`, reason:`土壤含水率 ${value}% 低于阈值 ${plot.moistureThreshold}%`,
        metric:'moisture', threshold:plot.moistureThreshold, value, source, at};
    }
    return;
  }
  const threshold = plot.recoveryMoistureThreshold ?? plot.moistureThreshold;
  if (at <= task.triggered_at || !moistures.every(r => r.value >= threshold)) return;
  const note = '土壤含水率已恢复达标';
  let change = `当前为 ${value}%`;
  if (task.trigger_value !== null) {
    change = value > task.trigger_value ? `由 ${task.trigger_value}% 回升至 ${value}%` : `触发时为 ${task.trigger_value}%，本次为 ${value}%`;
  }
  let summary = `${note}：${change}（阈值 ${threshold}%）`;
  const detail = {value, source, note, threshold, triggerValue:task.trigger_value};
  const rainfall = data.metrics.rainfall;
  if (rainfall && !rainfall.stale && rainfall.value > 0 && rainfall.sampledAt >= task.triggered_at && rainfall.sampledAt <= at) {
    summary += `；期间监测到降雨 ${rainfall.value} mm`;
    detail.rainfall = {value:rainfall.value, sampledAt:rainfall.sampledAt, source:rainfall.source};
  }
  return {taskId:task.id, summary, detail, at};
}

function pestAction(plot, pest, task) {
  if (!pest || pest.stale) return;
  const {sampledAt: at, finding, source, status} = pest;
  if (!task && ['confirmed','suspected'].includes(status)) {
    return {kind:'spray', title:`${plot.name} 病虫害${pestGuidance(pest)}`, reason:finding, metric:'pest', source, at};
  }
  if (task && at > task.triggered_at && status === 'clear' && !pest.conflict) {
    const note = `病虫害状态已恢复正常：${finding}`;
    return {taskId:task.id, summary:note, detail:{source, finding, status, note}, at};
  }
}

export async function evaluateTasks(db, farmId, plotId, now) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const farm = await db.prepare('SELECT document FROM field_farms WHERE id=?').bind(farmId).first();
    const plot = farm && JSON.parse(farm.document).plots.find(p => p.id === plotId);
    if (!plot) return;
    const rows = await latestRows(db, {farmId, plotId}, now);
    const readings = interpretReadings(plot, rows, now);
    const {results} = await db.prepare(`SELECT * FROM field_task_state
      WHERE farm_id=? AND plot_id=? AND status='open' AND kind IN ('water','spray')`).bind(farmId, plotId).all();
    const target = guardedPlot(farmId, plotId, farm.document, rows, now);
    let missed = false;
    for (const kind of ['water','spray']) {
      const task = results.find(t => t.kind === kind);
      const action = kind === 'water' ? waterAction(plot,readings,task) : pestAction(plot,readings.data.pest,task);
      if (task?.manual_close_only) {
        const hint = action?.summary ? `${action.at} 观察到恢复：${action.summary}。请人工核实后结案。` : null;
        if (task.recovery_hint !== hint) {
          const saved = await db.prepare(`${target.sql}
            INSERT INTO field_task_policies(task_id,manual_close_only,recovery_hint)
            SELECT ?,1,? FROM current_plot WHERE EXISTS (SELECT 1 FROM field_tasks WHERE id=? AND status='open')
            ON CONFLICT(task_id) DO UPDATE SET recovery_hint=excluded.recovery_hint RETURNING task_id`)
            .bind(...target.params, task.id, hint, task.id).first();
          if (!saved) missed = true;
        }
      } else if (action) {
        const row = action.taskId
          ? await insertClosure(db, action.taskId, 'auto_recovery', action.summary, action.detail, action.at, target)
          : await insertTask(db, target, action);
        if (!row) missed = true;
      }
    }
    if (!missed || await db.prepare(target.sql + ' SELECT 1 FROM current_plot').bind(...target.params).first()) return;
  }
  requireValue(false, '采样已保存，地块状态正在更新，请重试本次上报。', 409);
}

function noteText(input, label) {
  requireValue(typeof input === 'string' && input.trim() && input.length <= 2000 &&
    !/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/.test(input), label + '应为有效文本。');
  return input.trim();
}

const commandErrors = {
  FIELD_CARE_PLOT_MISSING:[404,'未找到该地块。'], FIELD_CARE_TASK_MISSING:[404,'未找到该任务。'],
  FIELD_CARE_DUPLICATE:[409,'该地块已有同类待办。'], FIELD_CARE_CLOSED:[409,'该任务已关闭。'],
  FIELD_CARE_LINK_MISMATCH:[409,'关联任务的基地、地块和事项类型须与记录一致。'],
};

async function manualCommand(db, action, requestId, payload, now) {
  if (requestId !== undefined) id(requestId);
  const key = requestId ?? crypto.randomUUID();
  // Only validated fields are included, in canonical order, with defaults applied.
  const serialized = JSON.stringify(payload);
  const taskKey = action === 'create' ? crypto.randomUUID() : payload.taskId ?? null;
  const recordKey = action === 'create' ? null : crypto.randomUUID();
  try {
    await db.prepare(`INSERT INTO field_care_requests(id,action,payload,task_key,record_key,created_at)
      VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).bind(key,action,serialized,taskKey,recordKey,new Date(now).toISOString()).run();
  } catch (error) {
    const code = Object.keys(commandErrors).find(code => [error?.message,error?.cause?.message].some(m=>m?.includes(code)));
    if (!code) throw error;
    const [status,message] = commandErrors[code];
    requireValue(false,message,status);
  }
  const saved = await db.prepare('SELECT action,payload,task_snapshot,record_snapshot FROM field_care_requests WHERE id=?').bind(key).first();
  requireValue(saved?.action === action && saved.payload === serialized,'此 requestId 已用于其他操作或内容。',409);
  return {accepted:true, ...(saved.task_snapshot ? {task:taskDocument(JSON.parse(saved.task_snapshot))} : {}),
    ...(saved.record_snapshot ? {record:recordDocument(JSON.parse(saved.record_snapshot))} : {})};
}

export async function completeTask(db, input, now) {
  object(input, ['taskId','operator','note','requestId']);
  const operator = input.operator === undefined ? '现场人员' : text(input.operator,'操作人');
  const note = input.note === undefined ? '' : noteText(input.note,'完成说明');
  return manualCommand(db,'complete',input.requestId,{taskId:id(input.taskId),
    summary:operator + ' 已确认完成处理' + (note ? '：' + note : '。'),
    detail:{operator,source:operator,note:note || '已确认完成处理'}},now);
}

export async function createTask(db, input, now) {
  object(input, ['farmId','plotId','kind','title','reason','manualCloseOnly','requestId']);
  requireValue(['water','spray','inspect'].includes(input.kind), '养护任务类型无效。');
  requireValue(input.manualCloseOnly === undefined || typeof input.manualCloseOnly === 'boolean','人工结案标记应为布尔值。');
  return manualCommand(db,'create',input.requestId,{farmId:id(input.farmId),plotId:id(input.plotId),kind:input.kind,
    title:text(input.title,'任务名称'),reason:noteText(input.reason,'任务原因'),manualCloseOnly:input.manualCloseOnly ?? true},now);
}

export async function reportCare(db, input, now) {
  object(input, ['farmId','plotId','kind','summary','operator','taskId','requestId']);
  requireValue(['water','spray','inspect','system'].includes(input.kind), '记录类型无效。');
  const taskId = input.taskId === undefined ? null : id(input.taskId);
  return manualCommand(db,'report',input.requestId,{farmId:id(input.farmId),plotId:id(input.plotId),kind:input.kind,taskId,
    summary:noteText(input.summary,'处理结果摘要'),detail:input.operator === undefined ? {} : {operator:text(input.operator,'操作人')}},now);
}

export async function reviewTask(db, input, now) {
  object(input,['taskId','throughId','operator','note']);
  const taskId = id(input.taskId), operator = text(input.operator,'复核人'), note = noteText(input.note,'复核结论');
  requireValue(Number.isSafeInteger(input.throughId) && input.throughId > 0,'须指定已查阅的补证编号。');
  const result = await db.prepare(`UPDATE field_task_review_events SET reviewed_at=?,operator=?,note=?
    WHERE task_id=? AND id<=? AND reviewed_at IS NULL AND EXISTS (
      SELECT 1 FROM field_task_review_events WHERE id=? AND task_id=?)`)
    .bind(new Date(now).toISOString(),operator,note,taskId,input.throughId,input.throughId,taskId).run();
  if (!result.meta.changes) {
    const previous = await db.prepare('SELECT operator,note FROM field_task_review_events WHERE task_id=? AND id=?').bind(taskId,input.throughId).first();
    requireValue(previous,'未找到这项任务对应的补证。',404);
    requireValue(previous.operator === operator && previous.note === note,'该补证已由其他结论复核。',409);
  }
  return {accepted:true,taskId,throughId:input.throughId};
}
