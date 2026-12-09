CREATE TABLE IF NOT EXISTS field_farms (
  id TEXT PRIMARY KEY,
  document TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS field_samples (
  farm_id TEXT NOT NULL REFERENCES field_farms(id),
  plot_id TEXT NOT NULL,
  field TEXT NOT NULL,
  sampled_at TEXT NOT NULL,
  source TEXT NOT NULL,
  value_json TEXT NOT NULL,
  PRIMARY KEY (farm_id, plot_id, field, sampled_at, source)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS field_tasks (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES field_farms(id),
  plot_id TEXT NOT NULL,
  crop TEXT NOT NULL CHECK (crop IN ('coffee', 'tea', 'macadamia')),
  kind TEXT NOT NULL CHECK (kind IN ('water', 'spray', 'inspect')),
  status TEXT NOT NULL CHECK (status IN ('open', 'resolved_auto', 'resolved_manual', 'cancelled')),
  title TEXT NOT NULL,
  reason TEXT NOT NULL,
  trigger_metric TEXT,
  trigger_value REAL,
  threshold_value REAL,
  trigger_source TEXT,
  triggered_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_value REAL,
  resolved_source TEXT,
  resolution_note TEXT,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_tasks_farm_plot_status
  ON field_tasks (farm_id, plot_id, kind, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_tasks_crop_status
  ON field_tasks (crop, status, triggered_at);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_field_tasks_open_care
  ON field_tasks (farm_id, plot_id, kind) WHERE status = 'open' AND kind IN ('water', 'spray');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS field_records (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES field_farms(id),
  plot_id TEXT NOT NULL,
  crop TEXT NOT NULL CHECK (crop IN ('coffee', 'tea', 'macadamia')),
  task_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('water', 'spray', 'inspect', 'system')),
  mode TEXT NOT NULL CHECK (mode IN ('auto_recovery', 'manual_complete', 'manual_report')),
  summary TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_records_crop_time ON field_records (crop, recorded_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_records_farm_plot_time ON field_records (farm_id, plot_id, recorded_at DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_field_records_task_resolution
  ON field_records (task_id) WHERE mode IN ('auto_recovery', 'manual_complete');
--> statement-breakpoint
-- Closing the task and recording the observation commit in the same D1 statement.
CREATE TRIGGER IF NOT EXISTS field_records_close_task
AFTER INSERT ON field_records WHEN NEW.mode IN ('auto_recovery', 'manual_complete')
BEGIN
  UPDATE field_tasks SET
    status = CASE NEW.mode WHEN 'auto_recovery' THEN 'resolved_auto' ELSE 'resolved_manual' END,
    resolved_at = NEW.recorded_at,
    resolved_value = json_extract(NEW.detail_json, '$.value'),
    resolved_source = json_extract(NEW.detail_json, '$.source'),
    resolution_note = json_extract(NEW.detail_json, '$.note'),
    updated_at = NEW.recorded_at
  WHERE id = NEW.task_id AND status = 'open';
END;
--> statement-breakpoint
-- Farm edits also reach the legacy whole-document endpoint. Keep only current plots actionable.
CREATE TRIGGER IF NOT EXISTS field_farms_update_tasks
AFTER UPDATE OF document ON field_farms
WHEN json_extract(NEW.document, '$.plots') <> json_extract(OLD.document, '$.plots')
  OR json_extract(NEW.document, '$.crop') <> json_extract(OLD.document, '$.crop')
BEGIN
  UPDATE field_tasks SET status = 'cancelled',
    resolved_at = max(updated_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at = max(updated_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    resolution_note = '地块已从基地档案移除'
  WHERE farm_id = NEW.id AND status = 'open' AND NOT EXISTS (
    SELECT 1 FROM json_each(NEW.document, '$.plots') plot WHERE json_extract(plot.value, '$.id') = field_tasks.plot_id
  );
  UPDATE field_tasks SET crop = json_extract(NEW.document, '$.crop'),
    updated_at = max(updated_at, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  WHERE farm_id = NEW.id AND status = 'open' AND crop <> json_extract(NEW.document, '$.crop');
END;
--> statement-breakpoint
-- plantCount, plantUnit and soilNote are optional, nullable properties in each plot's JSON document.
-- Keep retired identities outside that document so older whole-farm imports cannot erase them.
CREATE TABLE IF NOT EXISTS field_retired_plots (
  farm_id TEXT NOT NULL REFERENCES field_farms(id),
  plot_id TEXT NOT NULL,
  farm_name TEXT NOT NULL,
  plot_name TEXT,
  retired_at TEXT,
  PRIMARY KEY (farm_id, plot_id)
) WITHOUT ROWID;
--> statement-breakpoint
-- The field service records completed data backfills separately from schema migrations.
CREATE TABLE IF NOT EXISTS field_schema_backfills (name TEXT PRIMARY KEY) WITHOUT ROWID;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS field_archive_removed_plots
AFTER UPDATE OF document ON field_farms
WHEN json_extract(OLD.document, '$.plots') <> json_extract(NEW.document, '$.plots')
BEGIN
  INSERT INTO field_retired_plots (farm_id, plot_id, farm_name, plot_name, retired_at)
  SELECT OLD.id, json_extract(old_plot.value, '$.id'), json_extract(OLD.document, '$.name'),
         json_extract(old_plot.value, '$.name'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
  FROM json_each(OLD.document, '$.plots') old_plot
  WHERE NOT EXISTS (
    SELECT 1 FROM json_each(NEW.document, '$.plots') kept
    WHERE json_extract(kept.value, '$.id') = json_extract(old_plot.value, '$.id')
  );
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS field_prevent_retired_plot_reuse
BEFORE UPDATE OF document ON field_farms
WHEN EXISTS (
  SELECT 1 FROM json_each(NEW.document, '$.plots') p
  JOIN field_retired_plots r ON r.farm_id = NEW.id AND r.plot_id = json_extract(p.value, '$.id')
)
-- During a rolling upgrade, the old server may still receive an import before
-- the first new request has performed the backfill. Protect its historic IDs too.
OR (NOT EXISTS (SELECT 1 FROM field_schema_backfills WHERE name='retired-plots-v1') AND EXISTS (
  SELECT 1 FROM json_each(NEW.document, '$.plots') p
  WHERE NOT EXISTS (
    SELECT 1 FROM json_each(OLD.document, '$.plots') live WHERE json_extract(live.value,'$.id')=json_extract(p.value,'$.id')
  ) AND (
    EXISTS (SELECT 1 FROM field_samples s WHERE s.farm_id=NEW.id AND s.plot_id=json_extract(p.value,'$.id'))
    OR EXISTS (SELECT 1 FROM field_tasks t WHERE t.farm_id=NEW.id AND t.plot_id=json_extract(p.value,'$.id'))
    OR EXISTS (SELECT 1 FROM field_records r WHERE r.farm_id=NEW.id AND r.plot_id=json_extract(p.value,'$.id'))
  )
))
BEGIN
  SELECT RAISE(ABORT, 'FIELD_PLOT_RETIRED');
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS field_task_policies (
  task_id TEXT PRIMARY KEY REFERENCES field_tasks(id),
  manual_close_only INTEGER NOT NULL CHECK(manual_close_only IN (0,1)),
  recovery_hint TEXT
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS field_task_review_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES field_tasks(id), record_id TEXT NOT NULL REFERENCES field_records(id),
  field TEXT NOT NULL, source TEXT NOT NULL, sampled_at TEXT NOT NULL,
  value_json TEXT NOT NULL, original_json TEXT, reason TEXT NOT NULL, reported_at TEXT NOT NULL,
  reviewed_at TEXT, operator TEXT, note TEXT,
  UNIQUE(task_id,field,source,sampled_at,value_json,reason)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_pending_evidence ON field_task_review_events(task_id,reviewed_at,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_records_task_id ON field_records(task_id,recorded_at,id);
--> statement-breakpoint
CREATE VIEW IF NOT EXISTS field_task_state AS
SELECT t.*, coalesce(p.manual_close_only, t.trigger_metric IS NULL AND t.status<>'resolved_auto') AS manual_close_only,
  CASE WHEN t.status='open' THEN p.recovery_hint END AS recovery_hint,
  CASE WHEN EXISTS (SELECT 1 FROM field_task_review_events e WHERE e.task_id=t.id AND e.reviewed_at IS NULL) THEN 'pending'
       WHEN EXISTS (SELECT 1 FROM field_task_review_events e WHERE e.task_id=t.id) THEN 'reviewed' END AS review_status
FROM field_tasks t LEFT JOIN field_task_policies p ON p.task_id=t.id;
--> statement-breakpoint
CREATE VIEW IF NOT EXISTS field_record_state AS
SELECT r.*, t.title AS task_title,t.status AS task_status,CASE
    WHEN EXISTS (SELECT 1 FROM field_task_review_events e WHERE e.task_id=r.task_id AND e.record_id=r.id AND e.reviewed_at IS NULL) THEN 'pending'
    WHEN EXISTS (SELECT 1 FROM field_task_review_events e WHERE e.task_id=r.task_id AND e.record_id=r.id) THEN 'reviewed' END AS review_status
FROM field_records r LEFT JOIN field_tasks t ON t.id=r.task_id;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS field_manual_closure_guard BEFORE INSERT ON field_records
WHEN NEW.mode='auto_recovery' AND EXISTS (SELECT 1 FROM field_task_state WHERE id=NEW.task_id AND manual_close_only=1)
BEGIN SELECT RAISE(IGNORE); END;
--> statement-breakpoint
CREATE VIEW IF NOT EXISTS field_recovery_criteria AS
SELECT t.id AS task_id,r.id AS record_id,t.farm_id,t.plot_id,
  CASE t.kind WHEN 'water' THEN 'moisture' ELSE 'pest' END AS field,
  t.triggered_at,t.trigger_source,t.threshold_value AS trigger_threshold,t.resolved_at,t.resolved_source,json_extract(r.detail_json,'$.threshold') AS recovery_threshold
FROM field_tasks t JOIN field_records r ON r.task_id=t.id AND r.mode='auto_recovery'
WHERE t.status='resolved_auto' AND t.kind IN ('water','spray');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_task_resolution_time ON field_tasks(farm_id,plot_id,status,resolved_at);
--> statement-breakpoint
-- Only newly accepted observations run this trigger. An identical retry updates the same immutable sample and adds no evidence.
CREATE TRIGGER IF NOT EXISTS field_audit_delayed_observation AFTER INSERT ON field_samples
WHEN NEW.field IN ('moisture','pest')
BEGIN
  INSERT OR IGNORE INTO field_task_review_events(task_id,record_id,field,source,sampled_at,value_json,reason,reported_at)
  SELECT c.task_id,c.record_id,NEW.field,NEW.source,NEW.sampled_at,
    CASE WHEN json_type(NEW.value_json,'$.epoch') IS NULL THEN NEW.value_json ELSE json_extract(NEW.value_json,'$.value') END,
    CASE WHEN NEW.sampled_at=c.resolved_at THEN '恢复时刻收到相反观测，请核对原结案依据。'
         ELSE '触发时刻收到未低于缺水阈值的观测，请核对原始告警。' END,strftime('%Y-%m-%dT%H:%M:%fZ','now')
  FROM field_recovery_criteria c WHERE c.farm_id=NEW.farm_id AND c.plot_id=NEW.plot_id AND c.field=NEW.field
    AND NEW.sampled_at IN (c.triggered_at,c.resolved_at)
    AND (NEW.field='pest' OR EXISTS (
      SELECT 1 FROM field_farms f,json_each(f.document,'$.plots') p
      WHERE f.id=NEW.farm_id AND json_extract(p.value,'$.id')=NEW.plot_id
        AND CASE WHEN json_type(p.value,'$._metricRules') IS NULL THEN
          (json_extract(p.value,'$.sensor.deviceId') IS NULL OR json_extract(p.value,'$.sensor.deviceId')=NEW.source)
          AND json_extract(NEW.value_json,'$.epoch') IS NULL
        ELSE EXISTS (SELECT 1 FROM json_each(p.value,'$._metricRules') rule
          WHERE (json_extract(rule.value,'$.source') IS NULL OR json_extract(rule.value,'$.source')=NEW.source)
            AND (json_extract(rule.value,'$.metrics') IS NULL OR EXISTS
              (SELECT 1 FROM json_each(rule.value,'$.metrics') m WHERE m.value=NEW.field))
            AND json_extract(rule.value,'$.epoch') IS json_extract(NEW.value_json,'$.epoch')) END))
    AND ((NEW.sampled_at=c.resolved_at AND (
      (c.field='moisture' AND coalesce(json_extract(NEW.value_json,'$.value'),json_extract(NEW.value_json,'$')) < c.recovery_threshold)
      OR (c.field='pest' AND json_extract(NEW.value_json,'$.status') IN ('confirmed','suspected'))))
      OR (NEW.sampled_at=c.triggered_at AND c.field='moisture' AND c.trigger_source IS NOT NULL
        AND coalesce(json_extract(NEW.value_json,'$.value'),json_extract(NEW.value_json,'$')) >= c.trigger_threshold));
END;
--> statement-breakpoint
-- Each accepted manual command executes once inside the inserting SQL statement.
-- Persist the original response so retries after a later transition still receive their original receipt.
CREATE TABLE IF NOT EXISTS field_care_requests (
  id TEXT PRIMARY KEY, action TEXT NOT NULL CHECK(action IN ('create','complete','report')), payload TEXT NOT NULL,
  task_key TEXT, record_key TEXT, created_at TEXT NOT NULL, task_snapshot TEXT, record_snapshot TEXT
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS field_apply_care_request AFTER INSERT ON field_care_requests
BEGIN
  SELECT CASE WHEN NEW.action IN ('create','report') AND NOT EXISTS (
    SELECT 1 FROM field_farms f,json_each(f.document,'$.plots') p WHERE f.id=json_extract(NEW.payload,'$.farmId')
      AND json_extract(p.value,'$.id')=json_extract(NEW.payload,'$.plotId')
  ) THEN RAISE(ABORT,'FIELD_CARE_PLOT_MISSING') END;
  SELECT CASE WHEN NEW.action='create' AND EXISTS (
    SELECT 1 FROM field_tasks WHERE farm_id=json_extract(NEW.payload,'$.farmId') AND plot_id=json_extract(NEW.payload,'$.plotId')
      AND kind=json_extract(NEW.payload,'$.kind') AND kind IN ('water','spray') AND status='open'
  ) THEN RAISE(ABORT,'FIELD_CARE_DUPLICATE') END;
  SELECT CASE WHEN NEW.action='complete' AND NOT EXISTS (SELECT 1 FROM field_tasks WHERE id=NEW.task_key)
    THEN RAISE(ABORT,'FIELD_CARE_TASK_MISSING') END;
  SELECT CASE WHEN NEW.action='complete' AND NOT EXISTS (
    SELECT 1 FROM field_tasks WHERE id=NEW.task_key AND status IN ('open','resolved_manual')
  ) THEN RAISE(ABORT,'FIELD_CARE_CLOSED') END;
  SELECT CASE WHEN NEW.action='report' AND NEW.task_key IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM field_tasks WHERE id=NEW.task_key AND farm_id=json_extract(NEW.payload,'$.farmId')
      AND plot_id=json_extract(NEW.payload,'$.plotId') AND kind=json_extract(NEW.payload,'$.kind')
  ) THEN RAISE(ABORT,'FIELD_CARE_LINK_MISMATCH') END;
  INSERT INTO field_tasks(id,farm_id,plot_id,crop,kind,status,title,reason,triggered_at,updated_at)
    SELECT NEW.task_key,f.id,json_extract(NEW.payload,'$.plotId'),json_extract(f.document,'$.crop'),json_extract(NEW.payload,'$.kind'),
      'open',json_extract(NEW.payload,'$.title'),json_extract(NEW.payload,'$.reason'),NEW.created_at,NEW.created_at
    FROM field_farms f WHERE NEW.action='create' AND f.id=json_extract(NEW.payload,'$.farmId');
  INSERT INTO field_task_policies(task_id,manual_close_only)
    SELECT NEW.task_key,json_extract(NEW.payload,'$.manualCloseOnly') WHERE NEW.action='create';
  INSERT INTO field_records(id,farm_id,plot_id,crop,task_id,kind,mode,summary,detail_json,recorded_at)
    SELECT NEW.record_key,t.farm_id,t.plot_id,t.crop,t.id,t.kind,'manual_complete',json_extract(NEW.payload,'$.summary'),
      json_extract(NEW.payload,'$.detail'),NEW.created_at FROM field_tasks t WHERE NEW.action='complete' AND t.id=NEW.task_key AND t.status='open';
  INSERT INTO field_records(id,farm_id,plot_id,crop,task_id,kind,mode,summary,detail_json,recorded_at)
    SELECT NEW.record_key,f.id,json_extract(NEW.payload,'$.plotId'),json_extract(f.document,'$.crop'),NEW.task_key,
      json_extract(NEW.payload,'$.kind'),'manual_report',json_extract(NEW.payload,'$.summary'),json_extract(NEW.payload,'$.detail'),NEW.created_at
    FROM field_farms f WHERE NEW.action='report' AND f.id=json_extract(NEW.payload,'$.farmId');
  UPDATE field_care_requests SET
    task_snapshot=(SELECT json_object('id',id,'farm_id',farm_id,'plot_id',plot_id,'crop',crop,
        'kind',kind,'status',status,'title',title,'reason',reason,
        'trigger_metric',trigger_metric,'trigger_value',trigger_value,'threshold_value',threshold_value,'trigger_source',trigger_source,
        'triggered_at',triggered_at,'resolved_at',resolved_at,'resolved_value',resolved_value,'resolved_source',resolved_source,
        'resolution_note',resolution_note,'updated_at',updated_at,'manual_close_only',manual_close_only,'recovery_hint',recovery_hint,
        'review_status',review_status) FROM field_task_state WHERE id=NEW.task_key AND NEW.action IN ('create','complete')),
    record_snapshot=(SELECT json_object('id',id,'farm_id',farm_id,'plot_id',plot_id,'crop',crop,
        'task_id',task_id,'kind',kind,'mode',mode,'summary',summary,
        'detail_json',detail_json,'recorded_at',recorded_at,'task_title',task_title,'task_status',task_status,
        'review_status',review_status) FROM field_record_state
      WHERE (NEW.action='report' AND id=NEW.record_key) OR (NEW.action='complete' AND task_id=NEW.task_key AND mode='manual_complete'))
    WHERE id=NEW.id;
END;
--> statement-breakpoint
-- These flags contain no destinations or credentials. A configured write arms
-- the outbox for this farm before SQLite commits the source event.
CREATE TABLE IF NOT EXISTS field_notification_optins (
  farm_id TEXT PRIMARY KEY REFERENCES field_farms(id)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS field_notifications (
  id INTEGER PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES field_tasks(id),
  type TEXT NOT NULL CHECK(type IN ('task_created','review_pending')),
  farm_id TEXT NOT NULL, plot_id TEXT NOT NULL, occurred_at TEXT NOT NULL, record_id TEXT,
  delivery_status TEXT CHECK(delivery_status IN ('queued','sending','delivered','failed')),
  attempted_at TEXT, http_status INTEGER, receipt TEXT,
  UNIQUE(task_id,type)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_notifications_farm ON field_notifications(farm_id,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_field_notifications_delivery ON field_notifications(farm_id,delivery_status,id);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS field_notify_new_task AFTER INSERT ON field_tasks WHEN NEW.status='open'
BEGIN
  INSERT INTO field_notifications(task_id,type,farm_id,plot_id,occurred_at,delivery_status)
    VALUES(NEW.id,'task_created',NEW.farm_id,NEW.plot_id,NEW.triggered_at,
      CASE WHEN EXISTS (SELECT 1 FROM field_notification_optins WHERE farm_id=NEW.farm_id) THEN 'queued' END)
    ON CONFLICT(task_id,type) DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS field_notify_review AFTER INSERT ON field_task_review_events WHEN NEW.reviewed_at IS NULL
BEGIN
  INSERT INTO field_notifications(task_id,type,farm_id,plot_id,occurred_at,record_id,delivery_status)
    SELECT t.id,'review_pending',t.farm_id,t.plot_id,NEW.reported_at,NEW.record_id,
      CASE WHEN EXISTS (SELECT 1 FROM field_notification_optins WHERE farm_id=t.farm_id) THEN 'queued' END
    FROM field_tasks t WHERE t.id=NEW.task_id
    ON CONFLICT(task_id,type) DO NOTHING;
END;
