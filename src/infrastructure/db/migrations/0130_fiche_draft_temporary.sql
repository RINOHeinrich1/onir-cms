-- Temporary records created by the chatbot wizard. Existing archived records
-- are deliberately not inferred to be drafts.
ALTER TABLE fiches ADD COLUMN draft_temporary boolean NOT NULL DEFAULT false;
