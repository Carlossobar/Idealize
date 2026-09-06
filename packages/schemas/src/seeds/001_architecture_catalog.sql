-- 001_architecture_catalog.sql
-- Catálogo semilla de las 5 arquitecturas base para Idealize en PostgreSQL.

CREATE TABLE IF NOT EXISTS architecture_catalog (
  id VARCHAR(64) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  name VARCHAR(128) NOT NULL,
  topology VARCHAR(32) NOT NULL CHECK (topology IN ('monolitica', 'desacoplada', 'distribuida')),
  deployment_model VARCHAR(32) NOT NULL CHECK (deployment_model IN ('servidor-gestionado', 'gestionado-por-proveedor', 'contenedores')),
  summary TEXT NOT NULL,
  scores JSONB NOT NULL,
  antipatterns JSONB NOT NULL,
  tradeoffs JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, version)
);

-- Inserción / Actualización idempotente del catálogo versión 1
INSERT INTO architecture_catalog (id, version, name, topology, deployment_model, summary, scores, antipatterns, tradeoffs)
VALUES
(
  'monolito-tradicional',
  1,
  'Monolito Tradicional',
  'monolitica',
  'servidor-gestionado',
  'Aplicación monolítica donde frontend y backend (o vistas renderizadas en servidor) residen en una sola base de código desplegada en un servidor gestionado.',
  '{"escala-esperada": 2, "complejidad-de-dominio": 2, "cargas-asincronas": 2, "madurez-operacional": 5, "sensibilidad-a-costo": 5, "portabilidad": 3}'::jsonb,
  '["Múltiples equipos grandes trabajando sobre el mismo repositorio requiriendo ciclos de despliegue independientes.", "Componentes individuales con requerimientos extremos de escalabilidad asimétrica frente al resto del sistema.", "Requisitos estrictos de desacoplamiento tecnológico por módulo."]'::jsonb,
  '["Ventajas: Máxima simplicidad de desarrollo inicial, mínima complejidad operacional y bajo costo de infraestructura.", "Desventajas: Escalabilidad principalmente vertical, mayor acoplamiento de código y despliegue indivisible."]'::jsonb
),
(
  'cliente-servidor-desacoplado',
  1,
  'Cliente-Servidor Desacoplado',
  'desacoplada',
  'servidor-gestionado',
  'Arquitectura desacoplada donde una interfaz de cliente (SPA/Web/Móvil) consume una API backend centralizada ejecutada en un servidor gestionado. Caso por defecto para la mayoría de productos web.',
  '{"escala-esperada": 3, "complejidad-de-dominio": 3, "cargas-asincronas": 3, "madurez-operacional": 4, "sensibilidad-a-costo": 4, "portabilidad": 4}'::jsonb,
  '["Dominios distribuidos de alta complejidad que demandan escalamiento y bases de datos independientes por módulo.", "Sistemas ultra-simples donde la sobrecarga de coordinar contratos cliente/servidor supera el beneficio."]'::jsonb,
  '["Ventajas: Separación limpia de frontend y backend, reutilización de la misma API para múltiples clientes.", "Desventajas: Necesidad de versionar y coordinar contratos de API y despliegues sincronizados."]'::jsonb
),
(
  'microservicios',
  1,
  'Arquitectura de Microservicios',
  'distribuida',
  'contenedores',
  'Conjunto de servicios autónomos e independientes centrados en capacidades de negocio, comunicados mediante API Gateway y mensajería asíncrona con bases de datos desacopladas.',
  '{"escala-esperada": 5, "complejidad-de-dominio": 5, "cargas-asincronas": 5, "madurez-operacional": 1, "sensibilidad-a-costo": 1, "portabilidad": 5}'::jsonb,
  '["Proyectos MVP o dominios con menos de 10 entidades y un único equipo pequeño (antipatrón de microservicios prematuros).", "Equipos sin madurez operacional ni herramientas de observabilidad distribuida y CI/CD automatizado.", "Bases de datos compartidas entre múltiples servicios o transacciones distribuidas como patrón habitual."]'::jsonb,
  '["Ventajas: Escalabilidad independiente, despliegues autónomos por servicio y flexibilidad tecnológica.", "Desventajas: Alta sobrecarga operacional, complejidad en consistencia de datos eventual y latencia de red."]'::jsonb
),
(
  'serverless-baas',
  1,
  'Serverless / BaaS',
  'desacoplada',
  'gestionado-por-proveedor',
  'Arquitectura orientada a eventos basada en funciones efímeras (FaaS) y servicios gestionados por el proveedor de nube (BaaS), con escalado automático a cero.',
  '{"escala-esperada": 4, "complejidad-de-dominio": 2, "cargas-asincronas": 5, "madurez-operacional": 4, "sensibilidad-a-costo": 4, "portabilidad": 1}'::jsonb,
  '["Cargas de trabajo continuas con conexiones persistentes de larga duración (WebSockets prolongados o tareas batch de horas).", "Requisito estricto de portabilidad multinube o despliegue en infraestructura on-premise sin vendor lock-in.", "Sistemas sensibles a latencias de arranque en frío (cold starts)."]'::jsonb,
  '["Ventajas: Facturación exclusivamente por uso, escalado automático a cero y cero administración de servidores.", "Desventajas: Fuerte dependencia del proveedor (vendor lock-in), limitaciones de tiempo de ejecución y cold starts."]'::jsonb
),
(
  'contenedores-gestionados',
  1,
  'Contenedores Gestionados en la Nube',
  'desacoplada',
  'contenedores',
  'Servicios empaquetados en contenedores Docker y desplegados en entornos gestionados de nube (Azure Container Apps, Cloud Run, ECS), combinando portabilidad y bajo mantenimiento. Es la arquitectura sobre la que se construye Idealize.',
  '{"escala-esperada": 4, "complejidad-de-dominio": 4, "cargas-asincronas": 4, "madurez-operacional": 3, "sensibilidad-a-costo": 3, "portabilidad": 5}'::jsonb,
  '["Aplicaciones no contenedorizables o que requieren acceso a hardware especializado directo.", "Restricciones de presupuesto donde el costo mínimo mensual de instancias contenedoras excede el presupuesto disponible."]'::jsonb,
  '["Ventajas: Máxima portabilidad basada en estándares Docker/OCI, escalado elástico gestionado y paridad dev/prod.", "Desventajas: Requiere pipeline de construcción de imágenes y configuración de registros de contenedores."]'::jsonb
)
ON CONFLICT (id, version) DO UPDATE SET
  name = EXCLUDED.name,
  topology = EXCLUDED.topology,
  deployment_model = EXCLUDED.deployment_model,
  summary = EXCLUDED.summary,
  scores = EXCLUDED.scores,
  antipatterns = EXCLUDED.antipatterns,
  tradeoffs = EXCLUDED.tradeoffs;
