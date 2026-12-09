import { randomUUID } from 'node:crypto';
import { sensorDocument, preserveSensorBindings } from './field-sensors.js';
import { FieldError, requireValue, object, text, id, number, cropValue, roundArea } from './field-validation.js';
import { cameraAddress, cameraDocument, reconcilePlotCameras, applyCameraRenewal } from './field-cameras.js';

const baseKeys = ['id', 'name', 'location', 'area', 'elevation'];
const plantingKeys = ['plantCount', 'plantUnit', 'soilNote'];

// Older clients omit these fields when editing. Explicit null clears a saved value.
export function mergePlantingProfile(existing, submitted) {
  const plot = {...submitted};
  for (const key of plantingKeys) {
    if (plot[key] === undefined) plot[key] = existing?.[key] ?? null;
  }
  return plot;
}

function location(input, allowZero = false) {
  const area = number(input.area, '面积', 0);
  requireValue(allowZero || area > 0, '面积应大于零。');
  return { id: id(input.id), name: text(input.name, '名称'), location: text(input.location, '所在地'),
    area, elevation: number(input.elevation, '海拔', -500, 9000) };
}

function plotDocument(input, previous) {
  object(input, [...baseKeys, ...plantingKeys, 'moistureThreshold', 'recoveryMoistureThreshold', 'rainHoldMm', 'camera', 'additionalCameras', 'sensor', 'additionalSensors']);
  const plot = location(input);
  if (input.plantCount !== undefined) {
    requireValue(input.plantCount === null || (Number.isSafeInteger(input.plantCount) && input.plantCount >= 0),
      '种植数量应为非负整数，未登记时可留空。');
    plot.plantCount = input.plantCount;
  }
  if (input.plantUnit !== undefined) plot.plantUnit = input.plantUnit === null ? null : text(input.plantUnit, '数量单位', 12);
  if (input.soilNote !== undefined) plot.soilNote = input.soilNote === null ? null : text(input.soilNote, '土壤说明', 200);
  if (input.moistureThreshold !== undefined) plot.moistureThreshold = number(input.moistureThreshold, '含水率阈值', 0, 100);
  if (input.recoveryMoistureThreshold !== undefined) {
    plot.recoveryMoistureThreshold = number(input.recoveryMoistureThreshold, '恢复含水率阈值', 0, 100);
  }
  if (plot.moistureThreshold !== undefined && plot.recoveryMoistureThreshold !== undefined) {
    requireValue(plot.recoveryMoistureThreshold >= plot.moistureThreshold, '恢复含水率阈值不能低于缺水告警含水率阈值。');
  }
  if (input.rainHoldMm !== undefined) plot.rainHoldMm = number(input.rainHoldMm, '暂缓补水降雨阈值', 0);
  if (input.camera != null) plot.camera = cameraDocument(input.camera, previous?.camera);
  if (input.additionalCameras !== undefined) {
    requireValue(Array.isArray(input.additionalCameras) && input.additionalCameras.length <= 64, '每个地块最多可登记 64 个附加监控点。');
    plot.additionalCameras = input.additionalCameras.map(item => {
      const {id:cameraId, ...camera} = item ?? {};
      return {id:id(cameraId), ...cameraDocument(camera, previous?.additionalCameras?.find(item => item.id === cameraId))};
    });
    requireValue(new Set(plot.additionalCameras.map(c => c.id)).size === plot.additionalCameras.length, '同一地块的监控点编号不能重复。');
  }
  if (input.sensor != null) plot.sensor = sensorDocument(input.sensor);
  if (input.additionalSensors !== undefined) {
    requireValue(Array.isArray(input.additionalSensors) && input.additionalSensors.length <= 64, '每地块最多可登记 64 支附加探头。');
    plot.additionalSensors = input.additionalSensors.map(inputSensor => {
      const sensor = sensorDocument(inputSensor);
      requireValue(sensor.deviceId, '附加探头需填写与上报来源一致的设备编号。');
      return sensor;
    });
  }
  return plot;
}

export function farmDocument(input, previous, alreadyRetired = false) {
  // Read projections may be returned by an older importer. The system alone
  // owns retirement IDs and receiving status; neither is stored from the caller.
  object(input, [...baseKeys, 'crop', 'plots', 'retiredPlotIds']);
  const crop = cropValue(input.crop);
  const allowEmpty = Boolean(previous && (previous.plots.length || alreadyRetired));
  requireValue(Array.isArray(input.plots) && (input.plots.length > 0 || allowEmpty) && input.plots.length <= 100,
    '新登记的基地需要 1 至 100 个地块。');
  const existing = new Map(previous?.plots.map(plot => [plot.id, plot]));
  const plots = input.plots.map(raw => {
    const {sensorStatus, sensorStatuses, removedCameraVersions, ...fields} = raw ?? {};
    const saved = existing.get(fields.id);
    const plot = plotDocument(fields, saved);
    preserveSensorBindings(plot, saved);
    // A read projection omits disabled cameras; an older snapshot can still
    // include their former playback URLs. Only the camera admin changes them.
    const disabled = new Map(saved?.additionalCameras?.filter(camera => camera.disabled).map(camera => [camera.id, camera]));
    if (disabled.size) {
      const submitted = plot.additionalCameras ?? [];
      const submittedIds = new Set(submitted.map(camera => camera.id));
      plot.additionalCameras = [
        ...submitted.map(camera => disabled.get(camera.id) ?? camera),
        ...Array.from(disabled.values()).filter(camera => !submittedIds.has(camera.id)),
      ];
      requireValue(plot.additionalCameras.length <= 64, '每个地块最多可登记 64 个附加监控点。');
    }
    if (saved?.camera?.disabled) plot.camera = saved.camera;
    return reconcilePlotCameras(saved, mergePlantingProfile(saved, plot));
  });
  requireValue(new Set(plots.map(p => p.id)).size === plots.length, '同一基地内地块编号必须唯一。');
  const computedArea = roundArea(plots);
  const farmAreaInput = (input.area === undefined || input.area === null) && plots.length > 0 ? computedArea : input.area;
  return {...location({...input, area: farmAreaInput}, allowEmpty || plots.length > 0), crop, plots, area: computedArea};
}

export async function getPlot(db, farmId, plotId) {
  const farm = await db.prepare('SELECT document FROM field_farms WHERE id=?').bind(farmId).first();
  const plot = farm && JSON.parse(farm.document).plots.find(p => p.id === plotId);
  requireValue(plot, '未找到该基地的地块，请先核对现场档案。', 404);
  return plot;
}

// Match the stored revision before replacing a JSON document. A simultaneous edit
// (another plot, camera rotation, or metadata) is then reapplied to the new revision.
async function editFarm(db, farmId, edit) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const stored = await db.prepare('SELECT document FROM field_farms WHERE id=?').bind(farmId).first();
    const receipt = edit(stored ? JSON.parse(stored.document) : null);
    const document = JSON.stringify(receipt.farm);
    const statement = stored
      ? db.prepare('UPDATE field_farms SET document=? WHERE id=? AND document=? RETURNING id')
        .bind(document, farmId, stored.document)
      : db.prepare('INSERT INTO field_farms(id,document) VALUES (?,?) ON CONFLICT(id) DO NOTHING RETURNING id')
        .bind(farmId, document);
    let saved;
    try {
      saved = await statement.first();
    } catch (error) {
      // D1 wraps the SQLite trigger error. Resolve the IDs on rejection only,
      // so a multi-plot import tells the operator which entries need new codes.
      if (![error?.message, error?.cause?.message].some(s => s?.includes('FIELD_PLOT_RETIRED'))) throw error;
      const {results} = await db.prepare(`SELECT r.plot_id FROM json_each(?,'$.plots') p
        JOIN field_retired_plots r ON r.farm_id=? AND r.plot_id=json_extract(p.value,'$.id') ORDER BY p.key`)
        .bind(document, farmId).all();
      const ids = results.map(row => row.plot_id).join('、');
      throw new FieldError(409, `地块编号${ids ? ' ' + ids + ' ' : ''}已退役。为保留原监测与养护历史，请使用新编号。`);
    }
    if (saved) {
      for (const plot of receipt.farm.plots) {
        delete plot._metricRules;
        delete plot.removedCameraVersions;
      }
      return {accepted: true, ...receipt};
    }
  }
  throw new FieldError(409, '基地档案正在更新，请重试。');
}

export async function saveFarmMetadata(db, input) {
  object(input, [...baseKeys, 'crop', 'intent']);
  const crop = cropValue(input.crop);
  const base = location({...input, area: input.area === undefined ? 0 : input.area}, true);
  return editFarm(db, base.id, previous => {
    checkIntent(input.intent, Boolean(previous), '基地');
    const plots = previous?.plots ?? [];
    const area = plots.length ? roundArea(plots) : (input.area ?? previous?.area ?? 0);
    return {farm: {...base, area, crop, plots}};
  });
}

async function recordRetiredTaskCancellations(db, farmId, plotIds) {
  if (!plotIds.length) return 0;
  const placeholders = plotIds.map(() => '?').join(',');
  const {results} = await db.prepare(
    `SELECT id, plot_id, crop, title, resolved_at FROM field_tasks
     WHERE farm_id=? AND plot_id IN (${placeholders})
       AND status='cancelled' AND resolution_note='地块已从基地档案移除'
       AND NOT EXISTS (SELECT 1 FROM field_records r WHERE r.task_id=field_tasks.id AND r.kind='system')`,
  ).bind(farmId, ...plotIds).all();
  for (const task of results) {
    const recordedAt = task.resolved_at || new Date().toISOString();
    await db.prepare(
      `INSERT INTO field_records(id,farm_id,plot_id,crop,task_id,kind,mode,summary,detail_json,recorded_at)
       VALUES(?,?,?,?,?,'system','manual_report',?,?,?)`,
    ).bind(
      randomUUID(), farmId, task.plot_id, task.crop, task.id,
      `地块退役，原未结待办已取消（${task.title}）`,
      JSON.stringify({ note: '地块已从基地档案移除，原未结待办任务同步取消并留档', operator: '系统归档' }),
      recordedAt,
    ).run();
  }
  return results.length;
}

// The legacy importer still replaces the complete list of active plots. Use the
// same compare-and-swap as the form; require explicit confirmation before retiring omitted plots.
export async function saveWholeFarm(db, input) {
  requireValue(input && typeof input === 'object' && !Array.isArray(input), '请提交基地档案对象。');
  const { allowRetirePlots = false, ...rawFarm } = input;
  requireValue(typeof allowRetirePlots === 'boolean', 'allowRetirePlots 应为布尔值。');
  const farmId = id(rawFarm?.id);
  const retired = rawFarm.plots?.length === 0 && await db.prepare('SELECT 1 FROM field_retired_plots WHERE farm_id=? LIMIT 1')
    .bind(farmId).first();
  let retiredPlotIds = [];
  await editFarm(db, farmId, previous => {
    const next = farmDocument(rawFarm, previous, Boolean(retired));
    const nextIds = new Set(next.plots.map(p => p.id));
    const omitted = (previous?.plots ?? []).filter(p => !nextIds.has(p.id));
    if (omitted.length && !allowRetirePlots) {
      const list = omitted.map(p => `${p.id}（${p.name}）`).join('、');
      throw new FieldError(409, `整份导入缺少现有在用地块：${list}。为避免误操作导致编号永久退役，请补全这些地块，或显式确认退役（allowRetirePlots / --allow-retire）后再导入。`);
    }
    retiredPlotIds = omitted.map(p => p.id);
    return {farm: next};
  });
  if (retiredPlotIds.length) await recordRetiredTaskCancellations(db, farmId, retiredPlotIds);
  return {accepted: true, id: farmId};
}

function checkIntent(intent, exists, label) {
  if (intent === undefined) return;
  requireValue(intent === 'create' || intent === 'update', '操作类型应为 create 或 update。');
  if (intent === 'create') requireValue(!exists, label + '编号已存在，请更换编号。', 409);
  else requireValue(exists, label + '已不存在，请刷新后再编辑。', 409);
}

export async function upsertPlot(db, input) {
  object(input, ['farmId', 'plot', 'intent']);
  const farmId = id(input.farmId), plotId = id(input.plot?.id);
  return editFarm(db, farmId, farm => {
    requireValue(farm, '未找到指定基地。', 404);
    const index = farm.plots.findIndex(p => p.id === plotId);
    const plot = plotDocument(input.plot, farm.plots[index]);
    const created = index < 0;
    checkIntent(input.intent, !created, '地块');
    requireValue(!created || farm.plots.length < 100, '每个基地最多可录入 100 个地块。');
    const additionalCameras = farm.plots[index]?.additionalCameras;
    const updated = mergePlantingProfile(farm.plots[index], plot);
    preserveSensorBindings(updated, farm.plots[index]);
    if (additionalCameras) updated.additionalCameras = additionalCameras;
    if (updated.camera && farm.plots[index]?.camera?.disabled) updated.camera.disabled = true;
    reconcilePlotCameras(farm.plots[index], updated);
    if (created) farm.plots.push(updated);
    else farm.plots[index] = updated;
    farm.area = roundArea(farm.plots);
    return {farm, plot:updated, created};
  });
}

export async function deletePlot(db, input) {
  object(input, ['farmId', 'plotId', 'allowCancelOpenTasks']);
  requireValue(input.allowCancelOpenTasks === undefined || typeof input.allowCancelOpenTasks === 'boolean',
    'allowCancelOpenTasks 应为布尔值。');
  const farmId = id(input.farmId), plotId = id(input.plotId);
  const openTasks = (await db.prepare(
    "SELECT id, title FROM field_tasks WHERE farm_id=? AND plot_id=? AND status='open' ORDER BY triggered_at DESC, id",
  ).bind(farmId, plotId).all()).results;
  if (openTasks.length && !input.allowCancelOpenTasks) {
    const preview = openTasks.slice(0, 3).map(task => task.title).join('、');
    throw new FieldError(
      409,
      `该地块仍有 ${openTasks.length} 项未结待办任务（${preview}${openTasks.length > 3 ? '等' : ''}）。请先处理结案，或确认一并取消未结待办并留档后再退役地块。`,
    );
  }
  const receipt = await editFarm(db, farmId, farm => {
    requireValue(farm, '未找到指定基地。', 404);
    const index = farm.plots.findIndex(p => p.id === plotId);
    requireValue(index >= 0, '未找到指定地块。', 404);
    farm.plots.splice(index, 1);
    farm.area = roundArea(farm.plots);
    return {farm};
  });
  const cancelledOpenTaskCount = await recordRetiredTaskCancellations(db, farmId, [plotId]);
  const {results} = await db.prepare('SELECT plot_id FROM field_retired_plots WHERE farm_id=? ORDER BY plot_id').bind(farmId).all();
  return {...receipt, cancelledOpenTaskCount, farm: {...receipt.farm, retiredPlotIds: results.map(row => row.plot_id)}};
}

export async function saveAdditionalCamera(db, input) {
  object(input, ['farmId', 'plotId', 'cameraId', 'camera', 'intent']);
  const farmId = id(input.farmId), plotId = id(input.plotId);
  const cameraId = input.cameraId === undefined ? null : id(input.cameraId);
  const {intent} = input;
  requireValue(['create','update','disable','enable','delete'].includes(intent), '监控点操作无效。');
  const submitted = ['create','update'].includes(intent) ? cameraDocument(input.camera) : null;
  requireValue(submitted || input.camera === undefined, '更改监控点状态时无需提交设备资料。');
  await editFarm(db, farmId, farm => {
    const plotIndex = farm?.plots.findIndex(p => p.id === plotId) ?? -1;
    requireValue(plotIndex >= 0, '未找到该基地的地块。', 404);
    const previous = farm.plots[plotIndex];
    const plot = {...previous};
    const cameras = [...(previous.additionalCameras ?? [])];
    const index = cameras.findIndex(item => item.id === cameraId);
    const current = cameraId === null ? previous.camera : cameras[index];
    let next;
    if (intent === 'create') {
      requireValue(!current, '该监控点编号已存在。', 409);
      requireValue(cameraId === null || cameras.length < 64, '每个地块最多可登记 64 个附加监控点。');
      next = submitted;
    } else {
      requireValue(current, '未找到该监控点。', 404);
      if (intent === 'update') next = {...submitted, ...(current.disabled ? {disabled:true} : {})};
      if (intent === 'disable') next = {...current, disabled:true};
      if (intent === 'enable') { next = {...current}; delete next.disabled; }
    }
    if (cameraId === null) {
      if (next) plot.camera = next;
      else delete plot.camera;
    } else {
      if (!next) cameras.splice(index,1);
      else if (index < 0) cameras.push({id:cameraId, ...next});
      else cameras[index] = {id:cameraId, ...next};
      plot.additionalCameras = cameras;
    }
    farm.plots[plotIndex] = reconcilePlotCameras(previous, plot);
    return {farm};
  });
  return {accepted:true, farmId, plotId, ...(cameraId === null ? {} : {cameraId})};
}

export async function updateCamera(db, input, now) {
  object(input, ['farmId','plotId','cameraId','url','deviceSerial','channelNo','bindingVersion','expiresAt']);
  const farmId = id(input.farmId), plotId = id(input.plotId);
  const cameraId = input.cameraId === undefined ? null : id(input.cameraId);
  requireValue(input.bindingVersion === undefined || (Number.isSafeInteger(input.bindingVersion) && input.bindingVersion > 0), '镜头绑定版本应为正整数。');
  const renewal = {...input, url:cameraAddress(input.url)};
  await editFarm(db, farmId, farm => {
    const plot = farm?.plots.find(p => p.id === plotId);
    requireValue(plot, '未找到该基地的地块。', 404);
    const camera = cameraId === null ? plot.camera : plot.additionalCameras?.find(item => item.id === cameraId);
    applyCameraRenewal(camera, renewal, now);
    return {farm};
  });
  return {accepted:true, farmId, plotId, ...(cameraId === null ? {} : {cameraId})};
}
