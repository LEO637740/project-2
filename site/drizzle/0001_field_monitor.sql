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
