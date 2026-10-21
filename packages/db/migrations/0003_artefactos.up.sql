-- Artefactos aprobados (ID-95).
--
-- El estado de trabajo de una corrida vive en el checkpointer de LangGraph,
-- atado a su thread. Lo que una persona aprobó tiene que sobrevivir a la
-- corrida: es lo que la app muestra, lo que se edita (ID-148) y lo que las
-- etapas siguientes toman como vinculante.
--
-- Una fila por proyecto y sección, con la versión vigente. El historial de
-- versiones es otra tabla (ID-157): esta responde "qué vale hoy", esa "cómo
-- llegó a valer eso".

CREATE TABLE artifacts (
  project_id      uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  section         text NOT NULL CHECK (section IN (
    'discovery', 'dataModel', 'apiSpec', 'uxSpec', 'architecture', 'documents'
  )),
  content         jsonb NOT NULL,

  -- Crece con cada cambio de contenido. La edición manual la usa como
  -- If-Match: dos personas editando lo mismo no se pisan en silencio.
  version         integer NOT NULL DEFAULT 1 CHECK (version > 0),

  -- Procedencia: qué agente lo produjo, en qué corrida, y quién lo aprobó.
  produced_by     text NOT NULL CHECK (length(trim(produced_by)) > 0),
  run_id          uuid NOT NULL,
  approved_by     uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  approved_at     timestamptz NOT NULL,
  edited_by_human boolean NOT NULL DEFAULT false,
  edited_by       uuid REFERENCES users (id) ON DELETE RESTRICT,

  updated_at      timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (project_id, section),

  -- Una edición humana dice quién la hizo; una sin edición, no.
  CONSTRAINT artifacts_edicion_con_autor CHECK (edited_by_human = (edited_by IS NOT NULL))
);

CREATE TRIGGER artifacts_updated_at BEFORE UPDATE ON artifacts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- La bitácora registra también los artefactos.
ALTER TABLE audit_log DROP CONSTRAINT audit_log_entity_type_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_entity_type_check CHECK (entity_type IN (
  'user', 'project', 'membership', 'stage_approval', 'run', 'artifact'
));
