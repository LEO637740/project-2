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
