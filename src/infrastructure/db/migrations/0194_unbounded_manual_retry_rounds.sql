ALTER TABLE project_brief_framings
  DROP CONSTRAINT IF EXISTS project_brief_framings_repair_round_check,
  ADD CONSTRAINT project_brief_framings_repair_round_check CHECK (repair_round >= 0);
ALTER TABLE project_spec_generations
  DROP CONSTRAINT IF EXISTS project_spec_generations_repair_round_check,
  ADD CONSTRAINT project_spec_generations_repair_round_check CHECK (repair_round >= 0);
ALTER TABLE project_ai_repair_runs
  DROP CONSTRAINT IF EXISTS project_ai_repair_runs_repair_round_check,
  ADD CONSTRAINT project_ai_repair_runs_repair_round_check CHECK (repair_round >= 0);
