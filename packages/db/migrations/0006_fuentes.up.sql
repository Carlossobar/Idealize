-- Fuentes de referencia del proyecto: enlaces y brief (S1).
--
-- Los documentos ya viven en project_documents (0004). Un enlace es la otra
-- clase de fuente: se guarda la URL y el texto que se leyó de la página al
-- agregarlo, para que el brief y las corridas no dependan de que la página
-- siga en línea ni cambie después.

CREATE TABLE project_links (
  id             uuid PRIMARY KEY,
  project_id     uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  url            text NOT NULL CHECK (url ~* '^https?://'),
  title          text NOT NULL CHECK (length(trim(title)) > 0),
  description    text,
  extracted_text text NOT NULL CHECK (length(trim(extracted_text)) > 0),
  added_by       uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  added_at       timestamptz NOT NULL DEFAULT now(),
  -- La misma página dos veces no aporta: se citaría con dos números.
  UNIQUE (project_id, url)
);

CREATE INDEX project_links_por_proyecto ON project_links (project_id, added_at);

-- Brief de fuentes vigente, uno por proyecto. `sources` guarda la lista
-- numerada que leyó el agente: las citas [n] se resuelven contra ella aunque
-- después se agreguen o borren fuentes.
CREATE TABLE source_briefs (
  project_id    uuid PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
  content       jsonb NOT NULL,
  sources       jsonb NOT NULL,
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  generated_by  uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  generated_at  timestamptz NOT NULL DEFAULT now()
);
