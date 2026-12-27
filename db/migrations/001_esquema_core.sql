-- QAFlow 360 · esquema core (core-api). ADR-009: PostgreSQL con multi-tenant por proyecto y RLS.
--
-- Convenciones:
--   - Los ids son texto (UUID generados por la API; los roles del sistema usan 'admin_proyecto' y 'qa').
--   - Columnas en snake_case; la API las expone en camelCase (src/repositories/base.repository.js).
--   - Lo anidado (pasos, criterios, historial, autor {id, nombre}...) va en jsonb.
--   - Toda tabla hija lleva proyecto_id: es la columna que usa el RLS para aislar los proyectos.

-- ---------- Contexto de la petición (lo fija src/config/db.js en cada transacción) ----------
-- app.proyecto_id: tenant de la petición (/t/{slug}). Solo se ven y escriben filas de ese proyecto.
-- app.sistema = 'on': operaciones fuera de un tenant (login, cuentas, plataforma, migraciones);
--                    la autorización la hace la API (access.service.js).
-- Sin ninguno de los dos, las tablas con RLS no devuelven filas (seguro por defecto).
CREATE OR REPLACE FUNCTION core.tenant_actual() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.proyecto_id', true), '') $$;

CREATE OR REPLACE FUNCTION core.es_sistema() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.sistema', true), '') = 'on' $$;

-- ---------- Cuentas (globales: sin RLS) ----------
CREATE TABLE core.usuarios (
  id              text PRIMARY KEY,
  nombre          text NOT NULL,
  correo          text NOT NULL,
  password_hash   text NOT NULL,
  rol             text NOT NULL CHECK (rol IN ('admin', 'qa')),
  activo          boolean NOT NULL DEFAULT true,
  token_version   integer NOT NULL DEFAULT 0,
  creado_en       timestamptz NOT NULL,
  actualizado_en  timestamptz NOT NULL,
  CONSTRAINT usuarios_correo_key UNIQUE (correo)
);
CREATE INDEX usuarios_listado_idx ON core.usuarios (creado_en, id);

-- ---------- Proyectos (el tenant) ----------
CREATE TABLE core.proyectos (
  id              text PRIMARY KEY,
  nombre          text NOT NULL,
  descripcion     text,
  slug            text NOT NULL,
  responsable_id  text REFERENCES core.usuarios (id),
  -- Contadores de los códigos legibles (HU-1, CP-1...): src/services/codigos.service.js.
  contadores      jsonb NOT NULL DEFAULT '{}',
  creado_por      text,
  creado_en       timestamptz NOT NULL,
  actualizado_en  timestamptz NOT NULL,
  CONSTRAINT proyectos_slug_key UNIQUE (slug)
);
CREATE INDEX proyectos_responsable_idx ON core.proyectos (responsable_id);

CREATE TABLE core.proyecto_miembros (
  proyecto_id   text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  usuario_id    text NOT NULL REFERENCES core.usuarios (id),
  rol           text NOT NULL, -- id del rol: admin_proyecto, qa o uno de core.roles
  agregado_por  text,
  agregado_en   timestamptz NOT NULL,
  PRIMARY KEY (proyecto_id, usuario_id)
);
CREATE INDEX proyecto_miembros_usuario_idx ON core.proyecto_miembros (usuario_id);

-- ---------- RBAC (ADR-006) ----------
-- proyecto_id: '_global' (roles globales), '_sistema' (permisos editados del rol QA) o el id del proyecto.
CREATE TABLE core.roles (
  id              text PRIMARY KEY,
  proyecto_id     text NOT NULL,
  nombre          text,
  descripcion     text,
  permisos        jsonb NOT NULL DEFAULT '[]',
  creado_en       timestamptz,
  actualizado_en  timestamptz
);
CREATE INDEX roles_proyecto_idx ON core.roles (proyecto_id);

-- Catálogo sincronizado desde los endpoints (npm run permisos:sync). Global: sin RLS.
CREATE TABLE core.permisos (
  clave           text PRIMARY KEY,
  modulo          text NOT NULL,
  accion          text NOT NULL,
  descripcion     text,
  endpoints       jsonb NOT NULL DEFAULT '[]',
  orden           integer NOT NULL DEFAULT 0,
  creado_en       timestamptz,
  actualizado_en  timestamptz
);

-- ---------- Dominio QA (M02–M06) ----------
CREATE TABLE core.versiones (
  id              text PRIMARY KEY,
  proyecto_id     text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  nombre          text NOT NULL,
  descripcion     text,
  estado          text NOT NULL CHECK (estado IN ('planificada', 'en_pruebas', 'liberada')),
  fecha_objetivo  timestamptz,
  creado_por      text,
  creado_en       timestamptz NOT NULL,
  actualizado_en  timestamptz NOT NULL
);
CREATE INDEX versiones_proyecto_idx ON core.versiones (proyecto_id);

CREATE TABLE core.requerimientos (
  id              text PRIMARY KEY,
  proyecto_id     text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  version_id      text REFERENCES core.versiones (id),
  codigo          text NOT NULL,
  titulo          text NOT NULL,
  historia        text,
  criterios       jsonb NOT NULL DEFAULT '[]',
  prioridad       text CHECK (prioridad IN ('alta', 'media', 'baja')),
  -- Revisión del QA sobre los hallazgos del auditor (RF03).
  revision        jsonb,
  creado_por      text,
  creado_en       timestamptz NOT NULL,
  actualizado_en  timestamptz NOT NULL,
  CONSTRAINT requerimientos_codigo_key UNIQUE (proyecto_id, codigo)
);
CREATE INDEX requerimientos_proyecto_idx ON core.requerimientos (proyecto_id);
CREATE INDEX requerimientos_version_idx ON core.requerimientos (version_id);

CREATE TABLE core.casos_prueba (
  id                  text PRIMARY KEY,
  proyecto_id         text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  requerimiento_id    text NOT NULL REFERENCES core.requerimientos (id),
  codigo              text NOT NULL,
  titulo              text NOT NULL,
  precondiciones      text,
  pasos               jsonb NOT NULL DEFAULT '[]',
  resultado_esperado  text,
  prioridad           text CHECK (prioridad IN ('alta', 'media', 'baja')),
  creado_por          text,
  creado_en           timestamptz NOT NULL,
  actualizado_en      timestamptz NOT NULL,
  CONSTRAINT casos_prueba_codigo_key UNIQUE (proyecto_id, codigo)
);
CREATE INDEX casos_prueba_proyecto_idx ON core.casos_prueba (proyecto_id);
CREATE INDEX casos_prueba_requerimiento_idx ON core.casos_prueba (requerimiento_id);

CREATE TABLE core.ejecuciones (
  id                text PRIMARY KEY,
  proyecto_id       text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  caso_prueba_id    text NOT NULL REFERENCES core.casos_prueba (id),
  requerimiento_id  text REFERENCES core.requerimientos (id),
  version_id        text NOT NULL REFERENCES core.versiones (id),
  codigo            text NOT NULL,
  resultado         text NOT NULL CHECK (resultado IN ('aprobado', 'fallido', 'bloqueado')),
  fecha             timestamptz NOT NULL,
  observaciones     text,
  ejecutado_por     jsonb, -- { id, nombre }
  creado_en         timestamptz NOT NULL,
  CONSTRAINT ejecuciones_codigo_key UNIQUE (proyecto_id, codigo)
);
CREATE INDEX ejecuciones_proyecto_idx ON core.ejecuciones (proyecto_id);
CREATE INDEX ejecuciones_caso_idx ON core.ejecuciones (caso_prueba_id);
CREATE INDEX ejecuciones_version_idx ON core.ejecuciones (version_id);

CREATE TABLE core.evidencias (
  id            text PRIMARY KEY,
  proyecto_id   text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  ejecucion_id  text NOT NULL REFERENCES core.ejecuciones (id),
  tipo          text NOT NULL CHECK (tipo IN ('texto', 'enlace', 'imagen')),
  contenido     text NOT NULL, -- texto, URL o id de core.imagenes
  creado_por    jsonb,         -- { id, nombre }
  creado_en     timestamptz NOT NULL
);
CREATE INDEX evidencias_proyecto_idx ON core.evidencias (proyecto_id);
CREATE INDEX evidencias_ejecucion_idx ON core.evidencias (ejecucion_id);

CREATE TABLE core.defectos (
  id                text PRIMARY KEY,
  proyecto_id       text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  ejecucion_id      text NOT NULL REFERENCES core.ejecuciones (id),
  caso_prueba_id    text NOT NULL REFERENCES core.casos_prueba (id),
  requerimiento_id  text REFERENCES core.requerimientos (id),
  version_id        text REFERENCES core.versiones (id),
  codigo            text NOT NULL,
  titulo            text NOT NULL,
  descripcion       text,
  severidad         text NOT NULL CHECK (severidad IN ('critica', 'alta', 'media', 'baja')),
  prioridad         text CHECK (prioridad IN ('alta', 'media', 'baja')),
  imagenes          jsonb NOT NULL DEFAULT '[]', -- ids de core.imagenes
  estado            text NOT NULL CHECK (estado IN ('abierto', 'en_progreso', 'resuelto', 'cerrado', 'rechazado')),
  historial         jsonb NOT NULL DEFAULT '[]', -- [{ de, a, fecha, por, comentario }]
  reportado_por     jsonb,                       -- { id, nombre }
  creado_en         timestamptz NOT NULL,
  actualizado_en    timestamptz NOT NULL,
  CONSTRAINT defectos_codigo_key UNIQUE (proyecto_id, codigo)
);
CREATE INDEX defectos_proyecto_idx ON core.defectos (proyecto_id);
CREATE INDEX defectos_ejecucion_idx ON core.defectos (ejecucion_id);
CREATE INDEX defectos_caso_idx ON core.defectos (caso_prueba_id);

-- Comparador Excel (M05): solo el resumen y un detalle acotado; los archivos no se guardan.
CREATE TABLE core.validaciones (
  id                 text PRIMARY KEY,
  proyecto_id        text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  caso_prueba_id     text REFERENCES core.casos_prueba (id) ON DELETE SET NULL,
  codigo             text NOT NULL,
  archivo_a          jsonb,
  archivo_b          jsonb,
  resultado          text NOT NULL CHECK (resultado IN ('iguales', 'con_diferencias')),
  resumen            jsonb,
  columnas           jsonb,
  detalle            jsonb,
  detalle_truncado   boolean NOT NULL DEFAULT false,
  ejecutado_por      jsonb,
  creado_en          timestamptz NOT NULL,
  CONSTRAINT validaciones_codigo_key UNIQUE (proyecto_id, codigo)
);
CREATE INDEX validaciones_proyecto_idx ON core.validaciones (proyecto_id);

-- Metadatos de las imágenes; el archivo vive en S3 (ADR-007).
CREATE TABLE core.imagenes (
  id           text PRIMARY KEY,
  proyecto_id  text NOT NULL REFERENCES core.proyectos (id) ON DELETE CASCADE,
  clave        text NOT NULL,
  tipo         text NOT NULL,
  tamano       integer NOT NULL,
  nombre       text,
  creado_por   jsonb,
  creado_en    timestamptz NOT NULL
);
CREATE INDEX imagenes_proyecto_idx ON core.imagenes (proyecto_id);

-- ---------- Row Level Security ----------
-- Las políticas filtran lecturas (USING) y escrituras (WITH CHECK). El usuario de la API no es
-- dueño de las tablas, así que el RLS siempre le aplica; FORCE lo extiende también al dueño.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['proyecto_miembros', 'versiones', 'requerimientos', 'casos_prueba', 'ejecuciones',
                           'evidencias', 'defectos', 'validaciones', 'imagenes'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY aislamiento_proyecto ON core.%I
                      USING (core.es_sistema() OR proyecto_id = core.tenant_actual())
                      WITH CHECK (core.es_sistema() OR proyecto_id = core.tenant_actual())', t);
  END LOOP;
END $$;

ALTER TABLE core.proyectos ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.proyectos FORCE ROW LEVEL SECURITY;
CREATE POLICY aislamiento_proyecto ON core.proyectos
  USING (core.es_sistema() OR id = core.tenant_actual())
  WITH CHECK (core.es_sistema() OR id = core.tenant_actual());

-- Dentro de un proyecto se ven sus roles propios, los globales y los permisos editados del rol QA.
ALTER TABLE core.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
CREATE POLICY aislamiento_proyecto ON core.roles
  USING (core.es_sistema() OR proyecto_id IN ('_global', '_sistema') OR proyecto_id = core.tenant_actual())
  WITH CHECK (core.es_sistema() OR proyecto_id = core.tenant_actual());
