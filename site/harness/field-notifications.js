import { id, object, requireValue } from './field-validation.js';
import { pestGuidance, pestReport, summarizePest } from './field-pest.js';

const initialized = new WeakSet();
const migration = 'notification-list-v1';

async function ensureList(db) {
  if (initialized.has(db)) return;
  if (!await db.prepare('SELECT 1 FROM field_schema_backfills WHERE name=?').bind(migration).first()) {
    // Pre-upgrade entries are available to readers but never enter the webhook queue.
    const tasks = db.prepare(`INSERT OR IGNORE INTO field_notifications(task_id,type,farm_id,plot_id,occurred_at)
      SELECT id,'task_created',farm_id,plot_id,triggered_at FROM field_tasks WHERE status='open' ORDER BY triggered_at,id`);
    const reviews = db.prepare(`INSERT OR IGNORE INTO field_notifications(task_id,type,farm_id,plot_id,occurred_at,record_id)
      SELECT t.id,'review_pending',t.farm_id,t.plot_id,e.reported_at,e.record_id FROM field_tasks t
      JOIN field_task_review_events e ON e.id=(SELECT min(id) FROM field_task_review_events
        WHERE task_id=t.id AND reviewed_at IS NULL) ORDER BY e.id`);
    const mark = db.prepare('INSERT OR IGNORE INTO field_schema_backfills(name) VALUES (?)').bind(migration);
    if (db.batch) await db.batch([tasks,reviews,mark]);
    else { await tasks.run(); await reviews.run(); await mark.run(); }
  }
  initialized.add(db);
}

const localDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const contextColumns = `coalesce(r.farm_name,json_extract(f.document,'$.name'),n.farm_id) farm_name,
      CASE WHEN r.plot_id IS NOT NULL THEN coalesce(r.plot_name,'已退役地块（'||n.plot_id||'，原名未留存）')
        ELSE coalesce((SELECT json_extract(p.value,'$.name') FROM json_each(f.document,'$.plots') p
                       WHERE json_extract(p.value,'$.id')=n.plot_id),n.plot_id) END plot_name,
      CASE WHEN n.type='task_created' AND t.trigger_metric='pest' THEN
        (SELECT json_group_array(json_object('value',json(s.value_json),'source',s.source,'at',s.sampled_at))
         FROM field_samples s WHERE s.farm_id=n.farm_id AND s.plot_id=n.plot_id AND s.field='pest'
           AND s.sampled_at=(SELECT max(p.sampled_at) FROM field_samples p
             WHERE p.farm_id=n.farm_id AND p.plot_id=n.plot_id AND p.field='pest')) END pests`;
const contextJoin = `FROM field_notifications n JOIN field_tasks t ON t.id=n.task_id JOIN field_farms f ON f.id=n.farm_id
LEFT JOIN field_retired_plots r ON r.farm_id=n.farm_id AND r.plot_id=n.plot_id`;

function messageFields(row,now) {
  let title = row.title, summary = row.reason;
  if (row.type==='review_pending') {
    title = '自动结案依据待复核';
    summary = row.review_reason;
  } else if (row.pests) {
    const reports = JSON.parse(row.pests).map(s=>pestReport(s.value,s.source,s.at,now));
    const current = summarizePest(reports);
    title = row.plot_name + ' 病虫害' + (current ? pestGuidance(current) : '待现场复查');
    if (current) {
      const sources = current.reports?.map(r=>r.source).join('、') ?? current.source;
      summary = (current.stale ? '上次巡查 '+localDate.format(Date.parse(current.sampledAt))+'，来源 '+sources+'。' : '') + current.finding;
    }
  }
  return {title,summary};
}

export async function readNotifications(db, input, now) {
  object(input,['farmId','cursor']);
  const farmId = input.farmId === undefined ? null : id(input.farmId);
  const cursor = input.cursor === undefined ? null : Number(input.cursor);
  requireValue(cursor === null || (/^[1-9]\d*$/.test(input.cursor) && Number.isSafeInteger(cursor)), '通知分页位置无效。');
  await ensureList(db);
  const {results} = await db.prepare(`SELECT n.id,n.type,n.task_id,n.farm_id,n.plot_id,t.title,t.reason,t.kind,t.trigger_metric,
      coalesce(e.reported_at,n.occurred_at) occurred_at,e.reason review_reason,e.record_id,
      ${contextColumns}
    ${contextJoin}
    LEFT JOIN field_task_review_events e ON n.type='review_pending' AND e.id=(
      SELECT max(id) FROM field_task_review_events WHERE task_id=t.id AND reviewed_at IS NULL)
    WHERE ((n.type='task_created' AND t.status='open') OR e.id IS NOT NULL)
      ${farmId ? 'AND n.farm_id=?' : ''} ${cursor ? 'AND n.id<?' : ''} ORDER BY n.id DESC LIMIT 101`)
    .bind(...(farmId ? [farmId] : []),...(cursor ? [cursor] : [])).all();
  const notifications = results.slice(0,100).map(row=>{
    const {title,summary} = messageFields(row,now);
    return {id:row.id,type:row.type,taskId:row.task_id,recordId:row.record_id ?? null,kind:row.kind,
      farmId:row.farm_id,farmName:row.farm_name,plotId:row.plot_id,plotName:row.plot_name,
      occurredAt:row.occurred_at,title,summary};
  });
  return {notifications,nextCursor:results.length>100 ? notifications.at(-1).id : null};
}

export async function readAdminNotifications(db, input, now) {
  const page = await readNotifications(db,input,now);
  const {results} = await db.prepare(`SELECT task_id taskId,type,farm_id farmId,delivery_status status,
      attempted_at attemptedAt,http_status httpStatus,receipt
    FROM field_notifications WHERE attempted_at IS NOT NULL ${input.farmId ? 'AND farm_id=?' : ''}
    ORDER BY attempted_at DESC,id DESC LIMIT 50`).bind(...(input.farmId ? [input.farmId] : [])).all();
  const deliveries = results.map(row => row.status==='sending' && now-Date.parse(row.attemptedAt)>60_000
    ? {...row,status:'unconfirmed',receipt:'no_receipt'} : row);
  return {...page,deliveries};
}

function destination(env, farmId) {
  let target = env.FIELD_NOTIFICATION_WEBHOOK_URL;
  try {
    if (env.FIELD_NOTIFICATION_WEBHOOKS_JSON) {
      const routes = JSON.parse(env.FIELD_NOTIFICATION_WEBHOOKS_JSON);
      if (!routes || typeof routes !== 'object' || Array.isArray(routes)) return {invalid:true};
      if (Object.hasOwn(routes,farmId)) target = routes[farmId];
    }
    if (target === undefined || target === null || target === '') return null;
    if (typeof target !== 'string' || target.length>4096) return {invalid:true};
    const url = new URL(target);
    return url.protocol==='https:' && !url.username && !url.password && !url.hash ? {url:url.href} : {invalid:true};
  } catch { return {invalid:true}; }
}

export async function prepareNotificationDelivery(env, farmId) {
  id(farmId);
  const target = destination(env,farmId);
  const armed = await env.DB.prepare('SELECT 1 FROM field_notification_optins WHERE farm_id=?').bind(farmId).first();
  if (target && !armed) {
    await env.DB.prepare(`INSERT OR IGNORE INTO field_notification_optins(farm_id)
      SELECT id FROM field_farms WHERE id=?`).bind(farmId).run();
  } else if (!target && armed) {
    // Turning delivery off also disposes of unsent work from the previous configuration.
    await env.DB.prepare('DELETE FROM field_notification_optins WHERE farm_id=?').bind(farmId).run();
    await env.DB.prepare("UPDATE field_notifications SET delivery_status=NULL WHERE farm_id=? AND delivery_status='queued'")
      .bind(farmId).run();
  }
  if (target?.url) {
    const parsed = new URL(target.url);
    // Never forward an access credential pasted in a human-entered title or finding.
    target.privateValues = [env.FIELD_READ_TOKEN,env.FIELD_WRITE_TOKEN,env.FIELD_INGEST_TOKEN,target.url,
      ...parsed.searchParams.values()].filter(value=>typeof value==='string' && value.length>=8);
  }
  return target;
}

function outboundText(value,target) {
  let text = value ?? '';
  for (const secret of target.privateValues) text=text.replaceAll(secret,'〔已隐去〕');
  return text.replace(/https?:\/\/[^\s，。；、]+/gi,'〔链接已隐去〕')
    .replace(/\bBearer\s+[^\s，。；、]+/gi,'Bearer 〔已隐去〕')
    .replace(/((?:access[_-]?token|password|api[_-]?key|secret|token|口令|密钥|密码)\s*[:=：]\s*)[^\s，。；、&]+/gi,'$1〔已隐去〕')
    .replace(/[\r\n\t]+/g,' ').slice(0,300);
}

export async function deliverNotifications(db, farmId, target, fetchImpl, now) {
  const {results} = await db.prepare(`SELECT n.id,n.task_id,n.type,n.farm_id,n.plot_id,n.record_id,n.occurred_at,t.kind,t.title,t.reason,
      (SELECT e.reason FROM field_task_review_events e WHERE e.task_id=n.task_id AND e.record_id=n.record_id ORDER BY e.id LIMIT 1) review_reason,
      ${contextColumns} ${contextJoin}
    WHERE n.farm_id=? AND n.delivery_status='queued' ORDER BY n.id LIMIT 12`).bind(farmId).all();
  await Promise.allSettled(results.map(async row=>{
    // Claim before sending, including across Worker instances. If the process dies after the
    // claim, keep the unconfirmed attempt instead of risking a second delivery to the recipient.
    const claim = await db.prepare(`UPDATE field_notifications SET delivery_status='sending',attempted_at=?
      WHERE id=? AND delivery_status='queued' RETURNING id`).bind(new Date(now).toISOString(),row.id).first();
    if (!claim) return;
    let receipt = 'configuration_error', httpStatus = null, status = 'failed';
    if (target.url) {
      const signal = AbortSignal.timeout(3000);
      try {
        const {title,summary} = messageFields(row,now);
        const response = await fetchImpl(target.url,{method:'POST',redirect:'manual',signal,
          headers:{'content-type':'application/json','idempotency-key':row.task_id+'.'+row.type},
          body:JSON.stringify({eventType:row.type,taskId:row.task_id,farmId:row.farm_id,plotId:row.plot_id,
            kind:row.kind,recordId:row.record_id,occurredAt:row.occurred_at,farmName:outboundText(row.farm_name,target),
            plotName:outboundText(row.plot_name,target),title:outboundText(title,target),summary:outboundText(summary,target)})});
        httpStatus = response.status;
        status = response.ok ? 'delivered' : 'failed';
        receipt = response.ok ? 'http_accepted' : 'http_error';
        response.body?.cancel().catch(()=>{});
      } catch { receipt = signal.aborted ? 'timeout' : 'network_error'; }
    }
    await db.prepare(`UPDATE field_notifications SET delivery_status=?,http_status=?,receipt=?
      WHERE id=? AND delivery_status='sending'`).bind(status,httpStatus,receipt,row.id).run();
  }));
}
