-- Revierte 0007_etapa_tests_unitarios.
--
-- Lo de la etapa 8 se borra antes de volver a las restricciones anteriores:
-- con esas filas presentes, el CHECK no se podría agregar.

DELETE FROM artifacts WHERE section = 'unitTests';
DELETE FROM stage_approvals WHERE stage = 'unit-tests';
UPDATE projects SET current_stage = 'final-review' WHERE current_stage = 'unit-tests';

ALTER TABLE artifacts DROP CONSTRAINT artifacts_section_check;
ALTER TABLE artifacts ADD CONSTRAINT artifacts_section_check CHECK (section IN (
  'discovery', 'dataModel', 'apiSpec', 'uxSpec', 'architecture', 'documents'
));

ALTER TABLE stage_approvals DROP CONSTRAINT stage_approvals_stage_check;
ALTER TABLE stage_approvals ADD CONSTRAINT stage_approvals_stage_check CHECK (stage IN (
  'problem-definition', 'target-users', 'mvp-scope', 'data-model',
  'api-design', 'frontend-design', 'architecture', 'final-review'
));

ALTER TABLE projects DROP CONSTRAINT projects_current_stage_check;
ALTER TABLE projects ADD CONSTRAINT projects_current_stage_check CHECK (current_stage IN (
  'problem-definition', 'target-users', 'mvp-scope', 'data-model',
  'api-design', 'frontend-design', 'architecture', 'final-review'
));
