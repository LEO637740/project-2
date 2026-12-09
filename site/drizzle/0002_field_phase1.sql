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
