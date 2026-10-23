# Contexto del proyecto — Idealize

> Documento de referencia para dar contexto a cualquier agente de IA (Claude, ChatGPT, Copilot, etc.) que trabaje en este proyecto. Pégalo al inicio de una conversación nueva o súbelo como archivo de contexto.

## 1. Qué es el proyecto

**Idealize** es el proyecto semestral del curso Programación Profesional (TICS420-2-2026, Universidad Adolfo Ibáñez). Es una aplicación multiusuario que ayuda a transformar una idea de producto informal en una especificación técnica completa (modelo de datos, API, frontend, arquitectura) mediante un proceso guiado de agentes de IA. El objetivo final es que los dos documentos Markdown que Idealize genera (`especificacion-producto.md` y `arquitectura.md`) sean suficientes para que **otra IA externa**, sin contexto previo, pueda implementar el producto con la menor cantidad posible de decisiones adicionales.

Idealize en sí misma será usada como herramienta de definición para el proyecto de Expo Pro (examen final del curso).

## 2. Evaluación del curso (reglas fijas del enunciado)

```
Nota de presentación = 40% Prueba 1 + 40% Prueba 2 + 20% Proyecto semestral
Proyecto semestral    = 80% Ideator (Idealize) + 20% Jira y GitHub
Nota final             = 70% Nota de presentación + 30% Expo Pro
```

Duración: 10 semanas, sprints semanales (Scrum). Equipo: 3 personas (Carlos, Valentín y Aníbal, que se sumó en la semana 6).

Criterios de evaluación del proyecto: calidad de las preguntas que hace la app, detección de ambigüedades y preguntas bloqueantes, consistencia entre etapas, y — sobre todo — si una IA externa puede implementar correctamente el producto usando solo los `.md` generados, sin inventar decisiones ni quedarse corta de información.

## 3. Requisitos funcionales clave de Idealize (del enunciado)

- Multiusuario, con autenticación tradicional **y** SSO (proveedor de identidad externo).
- Proyectos privados por defecto; acceso solo por invitación explícita; autorización **siempre validada en backend**, nunca solo en la interfaz.
- Trazabilidad: quién creó el proyecto, quién participa, quién hizo cada cambio.
- Proceso progresivo por etapas: definición del problema → usuarios objetivo → alcance del MVP → modelo de datos → backend/API → frontend → arquitectura → revisión y generación final.
- Debe detectar **preguntas bloqueantes** (decisiones sin las cuales no se puede avanzar coherentemente) y no debe asumir información crítica arbitrariamente.
- Modelo de datos, API y frontend deben ser editables/revisables por los usuarios del proyecto antes de aprobarse, y quedar como referencia vinculante para las etapas siguientes.
- Debe soportar 5 arquitecturas base (ver sección 6).
- Debe generar al menos 2 archivos Markdown finales, autocontenidos, sin depender de contexto implícito.
- Pruebas unitarias y funcionales del propio Idealize (no del producto que el usuario está definiendo).

## 4. Stack técnico

- **Backend:** Node.js + Express
- **Frontend:** React
- **Orquestación de agentes:** LangGraph.js — grafo con estado único (`ProjectState`, tipado con Zod), checkpointer en Postgres, `interrupt()` entre etapas para gates de aprobación humana (permite pausar y reanudar sin perder estado).
- **Agentes LLM:** cada agente de Idealize (A1–A6, V1, V2 y el copiloto C1) está **publicado en Microsoft Foundry Agent Service** (tipo *prompt*) en el proyecto `idialize` del recurso `idialize-resource` (eastus2), con su modelo Claude (Sonnet 5.5 u Opus 5.5), sus instrucciones, su esfuerzo y su esquema de salida. Las definiciones viven en el repo y se publican con `foundry:publish`, que es idempotente. **La app no los invoca por esa vía:** llama directo a los despliegues de Claude del mismo recurso con `FoundryTransport` (Messages API, `LLM_PROVIDER=foundry`) e identidad administrada, porque por la vía de agentes el esquema de salida no es obligatorio y no hay caché de prompt. Los agentes publicados quedan como registro versionado (plan C del ADR 0004). LangGraph sigue orquestando gates, checkpoints y reintentos. El modo demo y `AnthropicTransport` quedan como respaldo.
- **Persistencia:** PostgreSQL Flexible Server (Azure).
- **Despliegue:** Azure — Container Apps (api/worker), App Service for Containers (web), Container Apps Job (worker de agentes con cola), Azure Functions (contenedorizadas, sobre el mismo entorno de Container Apps o Premium EP1 — decisión pendiente), Key Vault, Application Insights, ACR. **Docker obligatorio en todo el stack.** AKS explícitamente descartado.
- **IaC:** Bicep.
- **CI/CD:** GitHub Actions con OIDC federado hacia Azure (sin secretos de larga vida).
- **Gestión:** Jira (Scrum, team-managed) + GitHub.

## 5. Arquitectura de agentes

Dos familias, que **no se mezclan**. Las de runtime (5.1) y el copiloto C1 están publicadas como agentes en Foundry Agent Service, como registro, y se ejecutan contra los despliegues de Claude (ADR 0004, plan C); las de desarrollo (5.2) no:

### 5.1 Agentes especialistas y validadores de runtime (nodos del grafo LangGraph, corren en cada sesión de usuario)

| Agente | Rol | Modelo Claude sugerido |
|---|---|---|
| A1 Discovery | Problema, usuarios objetivo, alcance MVP, recorrido principal, requisitos, reglas de negocio, casos borde | Sonnet 5 |
| A2 DataModel | Modelo físico de base de datos: entidades, atributos, tipos, PK/FK, índices, cardinalidades | Sonnet 5 |
| A3 ApiDesigner | Especificación de endpoints: método, ruta, params, body, respuestas 2xx/4xx/5xx | Sonnet 5 |
| A4 UxDesigner | Inventario de pantallas, mapa de navegación, wireframes de baja fidelidad, visibilidad por rol | Sonnet 5 |
| A5 Architect | Selecciona y justifica una de las 5 arquitecturas base contra un catálogo versionado en BD | Opus 5 |
| A6 DocWriter | Redacta el resumen, el plan de implementación, la estrategia de testing y las notas de arquitectura; una plantilla vuelca lo aprobado y arma los dos `.md` finales | Opus 5 |
| V1 ConsistencyValidator | Detecta contradicciones entre etapas. **≥70% código determinista** (recorre el grafo), solo el residuo semántico va al LLM | Haiku 4.5 |
| V2 BlockingGate | Clasifica huecos de información en bloqueante vs. diferible; bloquea el avance si hay bloqueantes sin resolver | Sonnet 5 |

Patrón: cada especialista pasa por su validador antes del gate humano. Si falla, reintenta con los `findings` inyectados (máx. 2 ciclos), luego escala como pregunta al usuario.

### 5.2 Agentes de prueba de tiempo de desarrollo (NO son nodos del grafo; testean Idealize, no el producto del usuario)

| Agente | Alcance | Stack |
|---|---|---|
| T1 UnitTest | Lógica de negocio de Idealize: permisos, transiciones de grafo, validaciones Zod, chequeos deterministas de V1 | Vitest |
| T2 ApiTest | Matriz rol × endpoint × proyecto ajeno: 401/403/404 | Supertest |
| T3 E2E | Flujos completos: login, crear proyecto, invitar, avanzar etapas, descargar `.md` | Playwright |
| T4 AgentEval | Evalúa la calidad de las salidas de los agentes LLM contra un golden set, con rúbrica y juez LLM | Runner propio + Batch API |

**Reglas de seguridad para T1–T4:** sin permiso de escritura sobre `src/`; todo test generado se valida contra un build deliberadamente roto antes de aceptarse; todo test generado pasa por PR revisado por la otra persona.

## 6. Catálogo de las 5 arquitecturas base

Definidas con dos ejes (topología de aplicación vs. modelo de despliegue) para que A5 no las trate como opciones planas incompatibles entre sí:

1. **Monolito Tradicional** — topología monolítica, servidor gestionado.
2. **Cliente-Servidor Desacoplado** — topología desacoplada (API REST/GraphQL + SPA), servidor gestionado. Caso por defecto.
3. **Arquitectura de Microservicios** — topología distribuida, servicios independientes + gateway.
4. **Serverless / BaaS** — topología desacoplada, gestionado por proveedor (Functions + servicios gestionados tipo Firestore/Supabase).
5. **Contenedores Gestionados en la Nube** — topología desacoplada, despliegue en contenedores. **Es la arquitectura sobre la que se construye Idealize misma** (Azure Container Apps + App Service + Functions).

El catálogo se implementa como datos versionados en Postgres (no texto fijo en el prompt), con criterios puntuados (escala esperada, complejidad de dominio, cargas asíncronas, madurez operacional, sensibilidad a costo, portabilidad) y antipatrones explícitos por arquitectura.

## 7. Estado actual en Jira

- **Sitio:** `devready-uai.atlassian.net`
- **Proyecto:** clave `ID`, nombre "IdIAlize", tipo Jira Software, **team-managed**
- **Idioma de work types:** español → usar "Historia" (no "Story"), "Epic", "Tarea", "Error", "Función", "Subtarea"

### Epics creadas

| Clave | Nombre |
|---|---|
| ID-2 | Plataforma y Entorno |
| ID-3 | Motor de Agentes |
| ID-4 | Calidad y Validación |
| ID-5 | Identidad y Colaboración |
| ID-6 | Infraestructura y Despliegue |

29 historias creadas (ID-7 a ID-30) repartidas en Sprint 1 y Sprint 2, ya asignadas a sprint y con story points cargados directamente en Jira por el equipo. Sprint 1 quedó intencionalmente sobrecomprometido (todos los agentes A1–A6 debían nacer en el Sprint 1 por requisito del curso); A2, A3 y A4 se crearon como **v0 stub** (schema + prompt mínimo + un test golden) con profundidad completa programada para Sprints 4, 5 y 6 respectivamente.

**Nota técnica de import:** el importador CSV de Jira Cloud no soporta crear vínculos Epic↔Historia en proyectos team-managed (limitación conocida, JSWCLOUD-17758). La API sí lo soporta vía el parámetro `parent` en la creación de la issue — así se crearon las 29 historias.

## 8. Riesgos y decisiones abiertas

1. **Verificar permiso para registrar aplicación en Entra ID** de la universidad — bloqueante para el SSO del Sprint 2. Si no hay permiso, buscar tenant propio o proveedor alternativo.
2. **Hospedaje de Azure Functions:** el plan Consumption no admite imágenes de contenedor propias, y Docker es obligatorio. Decidir entre correr sobre el entorno de Container Apps o plan Premium EP1 (spike con ADR, Sprint 2).
3. **Presupuesto de LLM:** optimizar con ruteo de modelos por agente, prompt caching sobre el prefijo estable compartido, y Batch API para el golden set de regresión (50% descuento). Instrumentar costo por corrida desde el Sprint 1.
4. **Agentes en Foundry Agent Service (ADR 0004, revisado el 2026-10-23):** el spike de ID-203 mostró que un agente *prompt* con Claude responde por Responses API y reporta tokens, pero **no obliga la salida al JSON Schema ni aplica caché de prompt**, y en las corridas de punta a punta eso tumbó etapas. Se adoptó el plan C: ejecución por los despliegues directos (ADR 0002) y agentes publicados como registro. Pendiente: trazas por agente (ID-112) y decidir el modelo de V1 (no hay Haiku desplegado). No hay Batch API en Foundry: el golden set corre síncrono o contra la API de Anthropic.

## 9. Plan de sprints (resumen, 10 semanas)

| Sprint | Foco |
|---|---|
| 1 | Fábrica de agentes: los 9 nodos (A1–A6, V1, V2) + T1, T4 + monorepo + Docker Compose + CI |
| 2 | Fundación Azure (Bicep), SSO Entra ID, autorización backend, CI/CD federado, T2 |
| 3 | Etapa 1 (Discovery) en la app, worker asíncrono con cola |
| 4 | Modelo de datos con ERD editable, A2 a profundidad completa |
| 5 | Backend/API, A3 a profundidad completa |
| 6 | Frontend/UX, A4 a profundidad completa |
| 7 | Arquitectura: catálogo de 5 arquitecturas como seed en BD, A5 completo |
| 8 | Consistencia global, generación final de los `.md`, Functions para empaquetado |
| 9 | Colaboración concurrente, observabilidad, E2E, cobertura ≥70% |
| 10 | Dogfooding: ensayo completo del caso de evaluación, ajuste de prompts, congelamiento |

---
*Generado a partir de las conversaciones del proyecto Idealize. Última actualización: ver historial de Jira para el estado más reciente de sprints y story points.*
