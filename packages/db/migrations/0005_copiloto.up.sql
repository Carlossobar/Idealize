-- Historial del Copiloto (C1) por proyecto.
--
-- Es una conversación compartida: cualquier miembro ve lo que preguntaron los
-- demás, igual que ve los artefactos. Por eso cuelga del proyecto y no de la
-- persona. La sugerencia se guarda junto a la respuesta para que quien la lea
-- después pueda devolverla al agente sin volver a preguntar.

CREATE TABLE copilot_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  -- Quién preguntó. Null en las respuestas del copiloto; si la cuenta se
  -- borra, la conversación sigue teniendo sentido para el resto del equipo.
  author_id   uuid REFERENCES users (id) ON DELETE SET NULL,
  role        text NOT NULL CHECK (role IN ('user', 'assistant')),
  -- Etapa que la persona estaba mirando. Texto libre a propósito: el enum de
  -- etapas vive en el código y no conviene duplicarlo como CHECK.
  stage       text,
  content     text NOT NULL CHECK (length(trim(content)) > 0),
  suggestion  jsonb,
  follow_ups  jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX copilot_messages_por_proyecto ON copilot_messages (project_id, created_at);
