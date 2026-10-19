-- Revierte 0003_artefactos.

DELETE FROM audit_log WHERE entity_type = 'artifact';
ALTER TABLE audit_log DROP CONSTRAINT audit_log_entity_type_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_entity_type_check CHECK (entity_type IN (
  'user', 'project', 'membership', 'stage_approval', 'run'
));

DROP TRIGGER IF EXISTS artifacts_updated_at ON artifacts;
DROP TABLE IF EXISTS artifacts;
