-- Modelo de datos de la plataforma (ID-26).
--
-- Tres reglas sostienen todo lo demás:
--
-- 1. Los proyectos son privados por defecto. No hay columna "público": el
--    acceso existe solo si hay una fila en `memberships`. Un proyecto sin
--    membresías no lo ve nadie, ni siquiera conociendo su id.
-- 2. Todo lo editable lleva `version` para bloqueo optimista. Dos personas
--    editando la misma etapa no se pisan en silencio: la segunda escritura
--    falla y la interfaz decide qué hacer.
-- 3. Nada que tenga rastro se borra en cascada. Un usuario con historial no se
--    puede eliminar (`restrict`), porque la trazabilidad de quién hizo qué es
--    un requisito del producto, no un detalle.

CREATE TABLE users (
  id               uuid PRIMARY KEY,
  email            text NOT NULL,
  display_name     text NOT NULL CHECK (length(trim(display_name)) > 0),

  -- Credencial local. Null cuando la cuenta solo entra por SSO.
  password_hash    text,

  -- Identidad federada. El par (proveedor, subject) es lo que el IdP garantiza
  -- estable; el correo no lo es, porque cambia.
  external_provider text,
  external_subject  text,

  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  version          integer NOT NULL DEFAULT 1 CHECK (version > 0),

  -- Una cuenta sin ninguna forma de autenticarse no sirve para nada.
  CONSTRAINT users_tiene_alguna_credencial CHECK (
    password_hash IS NOT NULL OR (external_provider IS NOT NULL AND external_subject IS NOT NULL)
  ),
  -- O están los dos campos del IdP, o no está ninguno.
  CONSTRAINT users_identidad_federada_completa CHECK (
    (external_provider IS NULL) = (external_subject IS NULL)
  )
);

-- El correo distingue cuentas sin distinguir mayúsculas: dos personas no pueden
-- registrarse con el mismo buzón escrito distinto.
CREATE UNIQUE INDEX users_email_unico ON users (lower(email));

CREATE UNIQUE INDEX users_identidad_federada_unica
  ON users (external_provider, external_subject)
  WHERE external_provider IS NOT NULL;

CREATE TABLE projects (
  id             uuid PRIMARY KEY,
  title          text NOT NULL CHECK (length(trim(title)) > 0),
  raw_idea       text NOT NULL CHECK (length(trim(raw_idea)) > 0),

  -- El dueño no se borra mientras tenga proyectos: primero se transfiere.
  owner_id       uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,

  current_stage  text NOT NULL DEFAULT 'problem-definition' CHECK (current_stage IN (
    'problem-definition', 'target-users', 'mvp-scope', 'data-model',
    'api-design', 'frontend-design', 'architecture', 'final-review'
  )),

  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  version        integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE INDEX projects_por_dueno ON projects (owner_id);

-- Quién participa en qué proyecto y con qué permiso. Es la única fuente de
-- verdad de la autorización: el backend la consulta en cada petición.
CREATE TABLE memberships (
  project_id   uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),

  -- Quién invitó a quién. El acceso siempre es por invitación explícita.
  invited_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (project_id, user_id)
);

CREATE INDEX memberships_por_usuario ON memberships (user_id);

-- Un proyecto tiene exactamente un dueño: el rol `owner` es único por proyecto.
CREATE UNIQUE INDEX memberships_un_solo_owner
  ON memberships (project_id)
  WHERE role = 'owner';

-- Historial de los gates humanos: qué etapa se aprobó o rechazó, quién y cuándo.
-- Es un registro de eventos, no un estado: se acumula, no se actualiza.
CREATE TABLE stage_approvals (
  id             uuid PRIMARY KEY,
  project_id     uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  run_id         uuid NOT NULL,
  stage          text NOT NULL CHECK (stage IN (
    'problem-definition', 'target-users', 'mvp-scope', 'data-model',
    'api-design', 'frontend-design', 'architecture', 'final-review'
  )),
  decision       text NOT NULL CHECK (decision IN ('approved', 'rejected')),

  -- Quien aprobó no se borra: sin él, la aprobación no significa nada.
  decided_by     uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  decided_at     timestamptz NOT NULL DEFAULT now(),
  comment        text,

  -- Comentarios del rechazo, que se reinyectan al agente en el reintento.
  rejection_notes text[] NOT NULL DEFAULT '{}',

  CONSTRAINT stage_approvals_rechazo_con_motivo CHECK (
    decision <> 'rejected' OR cardinality(rejection_notes) > 0
  )
);

CREATE INDEX stage_approvals_por_proyecto ON stage_approvals (project_id, decided_at DESC);
CREATE INDEX stage_approvals_por_corrida ON stage_approvals (run_id);

-- Bitácora de cambios relevantes. Responde "quién tocó esto y cuándo" sin
-- depender de que la aplicación se acuerde de contarlo en otro lado.
CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),

  -- Null solo para acciones del propio sistema (migraciones, tareas de fondo).
  actor_id     uuid REFERENCES users (id) ON DELETE RESTRICT,

  action       text NOT NULL CHECK (length(trim(action)) > 0),
  entity_type  text NOT NULL CHECK (entity_type IN (
    'user', 'project', 'membership', 'stage_approval', 'run'
  )),
  entity_id    text,

  -- Se guarda para poder filtrar la bitácora de un proyecto sin recorrerla toda.
  project_id   uuid REFERENCES projects (id) ON DELETE CASCADE,
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX audit_log_por_proyecto ON audit_log (project_id, at DESC);
CREATE INDEX audit_log_por_actor ON audit_log (actor_id, at DESC);

-- `updated_at` lo mantiene la base, no la aplicación: un olvido en una ruta no
-- puede dejar una fila mintiendo sobre cuándo se tocó.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER projects_updated_at BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
