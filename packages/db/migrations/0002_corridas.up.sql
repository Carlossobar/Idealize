-- Corridas del grafo (ID-174).
--
-- Una corrida es una ejecución del proceso progresivo sobre un proyecto. Su
-- id es también el `thread_id` del checkpointer de LangGraph: el estado del
-- proyecto vive allá, y esta tabla solo dice en qué anda la corrida para que
-- la API la pueda listar y autorizar sin abrir el checkpointer.

CREATE TABLE runs (
  id           uuid PRIMARY KEY,
  project_id   uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'running', 'waiting', 'completed', 'failed'
  )),

  -- Quien la lanzó no se borra: es parte de la trazabilidad.
  started_by   uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX runs_por_proyecto ON runs (project_id, created_at DESC);

-- Una sola corrida viva por proyecto. Dos corridas en paralelo sobre el mismo
-- proyecto producirían dos versiones de la especificación que nadie podría
-- reconciliar.
CREATE UNIQUE INDEX runs_una_activa_por_proyecto ON runs (project_id)
  WHERE status IN ('queued', 'running', 'waiting');

CREATE TRIGGER runs_updated_at BEFORE UPDATE ON runs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
