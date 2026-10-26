-- Documentos que describen el proyecto (ID-196).
--
-- Se guarda el archivo original —para poder descargarlo y volver a extraer si
-- mejora el extractor— y el texto ya extraído, que es lo que lee A1. Extraer
-- una vez al subir, y no en cada corrida, hace que un PDF ilegible se rechace
-- en el momento, con la persona todavía mirando.

CREATE TABLE project_documents (
  id             uuid PRIMARY KEY,
  project_id     uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name           text NOT NULL CHECK (length(trim(name)) > 0),
  media_type     text NOT NULL CHECK (media_type IN (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/markdown',
    'text/plain'
  )),
  -- El tope es del producto, no de Postgres: un archivo más grande no es una
  -- descripción, es un anexo que A1 no podría leer entero.
  size_bytes     integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  content        bytea NOT NULL,
  extracted_text text NOT NULL CHECK (length(trim(extracted_text)) > 0),

  uploaded_by    uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  uploaded_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX project_documents_por_proyecto ON project_documents (project_id, uploaded_at);
