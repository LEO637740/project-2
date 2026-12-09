const initialized = new WeakSet();
const migration = 'retired-plots-v1';

// Hosted migrations only change the schema. The first authorized field request
// upgrades data before any old client can reuse an orphan ID. Each query is
// idempotent and the completion marker is written last, including on SQLite.
export async function ensureRetiredPlotArchive(db) {
  if (initialized.has(db)) return;
  const applied = await db.prepare('SELECT 1 FROM field_schema_backfills WHERE name=?').bind(migration).first();
  if (!applied) {
    const reserve = db.prepare(`WITH known(farm_id,plot_id) AS (
        SELECT farm_id,plot_id FROM field_samples
        UNION SELECT farm_id,plot_id FROM field_tasks
        UNION SELECT farm_id,plot_id FROM field_records
      )
      INSERT OR IGNORE INTO field_retired_plots (farm_id,plot_id,farm_name,plot_name)
      SELECT k.farm_id,k.plot_id,json_extract(f.document,'$.name'),
        (SELECT CASE WHEN t.trigger_metric='moisture' THEN substr(t.title,1,length(t.title)-length(' 需补水'))
                     ELSE substr(t.title,1,length(t.title)-length(' 需病虫害排查/打药')) END
         FROM field_tasks t WHERE t.farm_id=k.farm_id AND t.plot_id=k.plot_id
           AND ((t.kind='water' AND t.trigger_metric='moisture' AND t.title LIKE '_% 需补水')
             OR (t.kind='spray' AND t.trigger_metric='pest' AND t.title LIKE '_% 需病虫害排查/打药'))
         ORDER BY t.triggered_at DESC,t.id LIMIT 1)
      FROM known k JOIN field_farms f ON k.farm_id=f.id
      WHERE NOT EXISTS (
        SELECT 1 FROM json_each(f.document,'$.plots') p WHERE json_extract(p.value,'$.id')=k.plot_id
      )`);
    const cancel = db.prepare(`UPDATE field_tasks SET status='cancelled',resolution_note='升级时确认该地块已退役',
        resolved_at=max(updated_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at=max(updated_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      WHERE status='open' AND EXISTS (
        SELECT 1 FROM field_retired_plots r WHERE r.farm_id=field_tasks.farm_id AND r.plot_id=field_tasks.plot_id
      )`);
    const mark = db.prepare('INSERT OR IGNORE INTO field_schema_backfills(name) VALUES (?)').bind(migration);
    if (db.batch) await db.batch([reserve, cancel, mark]);
    else {
      await reserve.run();
      await cancel.run();
      await mark.run();
    }
  }
  initialized.add(db);
}
