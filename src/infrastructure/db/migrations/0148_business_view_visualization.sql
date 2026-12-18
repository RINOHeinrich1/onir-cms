-- 0148_business_view_visualization.sql
ALTER TABLE business_views
  ADD COLUMN IF NOT EXISTS visualization jsonb,
  ADD COLUMN IF NOT EXISTS visualization_source text NOT NULL DEFAULT 'table';
