-- Etapa 8, «Tests unitarios».
--
-- Entre la arquitectura y la revisión final entra una etapa nueva: A7
-- especifica los casos de prueba unitaria, una persona los aprueba en su gate
-- y A6 los vuelca en la especificación. Sus aprobaciones van al historial de
-- gates como cualquier otra y lo aprobado se guarda como artefacto `unitTests`.

ALTER TABLE projects DROP CONSTRAINT projects_current_stage_check;
ALTER TABLE projects ADD CONSTRAINT projects_current_stage_check CHECK (current_stage IN (
  'problem-definition', 'target-users', 'mvp-scope', 'data-model',
  'api-design', 'frontend-design', 'architecture', 'unit-tests', 'final-review'
));

ALTER TABLE stage_approvals DROP CONSTRAINT stage_approvals_stage_check;
ALTER TABLE stage_approvals ADD CONSTRAINT stage_approvals_stage_check CHECK (stage IN (
  'problem-definition', 'target-users', 'mvp-scope', 'data-model',
  'api-design', 'frontend-design', 'architecture', 'unit-tests', 'final-review'
));

ALTER TABLE artifacts DROP CONSTRAINT artifacts_section_check;
ALTER TABLE artifacts ADD CONSTRAINT artifacts_section_check CHECK (section IN (
  'discovery', 'dataModel', 'apiSpec', 'uxSpec', 'architecture', 'unitTests', 'documents'
));
