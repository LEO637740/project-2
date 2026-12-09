import { eligibleSample } from './field-sensors.js';

const initialized = new WeakSet();
const migration = 'closed-care-conflicts-v1';
const rawValue = "CASE WHEN json_type(s.value_json,'$.epoch') IS NULL THEN s.value_json ELSE json_extract(s.value_json,'$.value') END";
const eligibleAtPlot = `EXISTS (SELECT 1 FROM field_farms f,json_each(f.document,'$.plots') p
  WHERE f.id=s.farm_id AND json_extract(p.value,'$.id')=s.plot_id AND ${eligibleSample('p.value')})`;

// An older installation has observation times but no trustworthy arrival times.
// Only simultaneous evidence can establish an existing contradiction at upgrade.
export async function ensureFieldCareAudit(db) {
  if (initialized.has(db)) return;
  if (!await db.prepare('SELECT 1 FROM field_schema_backfills WHERE name=?').bind(migration).first()) {
    const mark = db.prepare('INSERT OR IGNORE INTO field_schema_backfills(name) VALUES (?)').bind(migration);
    if (await db.prepare('SELECT 1 FROM field_recovery_criteria LIMIT 1').first()) {
      const recover = db.prepare(`INSERT OR IGNORE INTO field_task_review_events
        (task_id,record_id,field,source,sampled_at,value_json,reason,reported_at)
        SELECT c.task_id,c.record_id,s.field,s.source,s.sampled_at,${rawValue},
          CASE WHEN s.sampled_at=c.resolved_at THEN '恢复时刻收到相反观测，请核对原结案依据。'
               ELSE '触发时刻收到未低于缺水阈值的观测，请核对原始告警。' END,strftime('%Y-%m-%dT%H:%M:%fZ','now')
        FROM field_recovery_criteria c JOIN field_samples s ON s.farm_id=c.farm_id AND s.plot_id=c.plot_id
          AND s.field=c.field AND s.sampled_at IN (c.triggered_at,c.resolved_at)
        WHERE ((s.sampled_at=c.resolved_at AND ((s.field='moisture' AND json_extract(${rawValue},'$') < c.recovery_threshold)
              OR (s.field='pest' AND json_extract(s.value_json,'$.status') IN ('suspected','confirmed'))))
            OR (s.sampled_at=c.triggered_at AND s.field='moisture' AND c.trigger_source IS NOT NULL
              AND json_extract(${rawValue},'$') >= c.trigger_threshold))
          AND (${eligibleAtPlot} OR (EXISTS (SELECT 1 FROM field_retired_plots r WHERE r.farm_id=s.farm_id AND r.plot_id=s.plot_id)
            AND (s.field='pest' OR s.source=CASE WHEN s.sampled_at=c.resolved_at THEN c.resolved_source ELSE c.trigger_source END)))`);
      if (db.batch) await db.batch([recover,mark]);
      else { await recover.run(); await mark.run(); }
    } else await mark.run();
  }
  initialized.add(db);
}

// The original immutable sample stays in place. Only record a rejected proposal
// that contradicted an automatic closure and still belongs to the same probe generation.
export async function auditRejectedCorrection(db, farmId, plotId, source, at, epoch, entries, now) {
  for (const [field,value] of entries) {
    if (field !== 'moisture' && field !== 'pest') continue;
    const proposed = JSON.stringify(value);
    await db.prepare(`INSERT OR IGNORE INTO field_task_review_events
        (task_id,record_id,field,source,sampled_at,value_json,original_json,reason,reported_at)
      SELECT c.task_id,c.record_id,s.field,s.source,s.sampled_at,?,${rawValue},
        CASE WHEN s.sampled_at=c.resolved_at THEN '同一来源提交了结案依据的更正值，原采样已保留。'
             ELSE '同一来源提交了原始告警依据的更正值，原采样已保留。' END,?
      FROM field_samples s JOIN field_recovery_criteria c ON c.farm_id=s.farm_id AND c.plot_id=s.plot_id AND c.field=s.field
      WHERE s.farm_id=? AND s.plot_id=? AND s.field=? AND s.source=? AND s.sampled_at=?
        AND s.sampled_at IN (c.triggered_at,c.resolved_at) AND ${eligibleAtPlot}
        AND json_extract(s.value_json,'$.epoch') IS ? AND CAST(${rawValue} AS TEXT)<>?
        AND ((s.sampled_at=c.resolved_at AND (s.source=c.resolved_source
              OR (s.field='moisture' AND json_extract(?,'$')<c.recovery_threshold)
              OR (s.field='pest' AND json_extract(?,'$.status') IN ('suspected','confirmed'))))
          OR (s.sampled_at=c.triggered_at AND (s.source=c.trigger_source OR
              (s.field='moisture' AND c.trigger_source IS NOT NULL AND json_extract(?,'$')>=c.trigger_threshold))))`)
      .bind(proposed,new Date(now).toISOString(),farmId,plotId,field,source,at,field === 'moisture' ? epoch : null,
        proposed,proposed,proposed,proposed).run();
  }
}
