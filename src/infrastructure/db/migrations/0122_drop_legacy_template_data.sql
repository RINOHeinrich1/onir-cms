-- ADR 0165, lot 08.F. Suppression du runtime SQL legacy des templates.
-- Tables vides vérifiées en préprod avant application.
DROP TABLE IF EXISTS chat_link_data_bindings CASCADE;
DROP TABLE IF EXISTS template_data_bindings CASCADE;
DROP TABLE IF EXISTS template_reader_credentials CASCADE;
DROP SCHEMA IF EXISTS template_read CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'template_reader_login') THEN
    EXECUTE 'DROP OWNED BY template_reader_login';
    EXECUTE 'DROP ROLE template_reader_login';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'template_reader') THEN
    EXECUTE 'DROP OWNED BY template_reader';
    EXECUTE 'DROP ROLE template_reader';
  END IF;
END $$;
