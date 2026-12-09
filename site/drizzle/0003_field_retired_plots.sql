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
