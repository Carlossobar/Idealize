# Idealize

Plataforma que lleva una idea de software, etapa por etapa, hasta un paquete de
documentos listo para construir: problema, usuarios, alcance del MVP, modelo de
datos, API, frontend y arquitectura. Cada etapa la trabaja un agente
especialista (A1–A6), la revisan dos validadores (V1, V2) y la aprueba una
persona antes de avanzar. Un **Copiloto** conversa sobre el proyecto en
cualquier etapa: responde preguntas y sugiere cambios, que solo se aplican si
alguien los aprueba.

El contexto completo del proyecto (objetivos, rúbrica del curso, plan de sprints
y riesgos) está en [`idealize-contexto-proyecto.md`](idealize-contexto-proyecto.md).
El trabajo se gestiona en Jira, proyecto **ID** (`devready-uai.atlassian.net`).

## Estructura

```
apps/
  api/          API Express: auth (local, Entra ID, Clerk), autorización por proyecto, corridas, copiloto
  web/          App React (Vite): proyectos, etapas con sus vistas (diagramas, API, pantallas), aprobaciones y copiloto
packages/
  schemas/      Contratos Zod compartidos: dominio, agentes, etapas, plataforma
  db/           Postgres: migraciones, usuarios, proyectos, membresías, bitácora
  agents/       Agentes A1–A6, validadores V1–V2 y copiloto C1, con su golden set
  graph/        Grafo de etapas (LangGraph) con checkpointer en Postgres
  runner/       Procesa un comando de la cola de corridas: lo que ejecuta el worker
  llm/          Router de modelos, transporte a Claude, ledger de costo
  testing/      Agentes de prueba T1, T2 y T4
infra/          Bicep de Azure (Container Apps, Postgres, Key Vault, …)
docs/           Guías de puesta en marcha, ADRs (docs/adr/) y diseño de la interfaz (docs/diseno/)
```

## Puesta en marcha (MVP local)

Requisitos: Node 22 o superior, Docker y pnpm (la versión exacta la fija
`packageManager` en `package.json`; con `corepack enable` se usa sola).

```bash
corepack enable
pnpm install
cp .env.example .env                          # ajusta PORT si el 3000 está ocupado

docker compose up -d db                       # Postgres local
pnpm build                                    # los paquetes se consumen compilados
pnpm --filter @idealize/db migrate up         # esquema de la plataforma
pnpm dev                                      # API + web
```

Abre **http://localhost:5173**, crea una cuenta y un proyecto, y lanza el
Discovery. La API corre en el `PORT` del `.env` y la web le reenvía `/api`.
Los scripts leen el `.env` de la raíz solos: no hace falta exportarlo.

**Los agentes funcionan sin llave de API.** Sin `ANTHROPIC_API_KEY` corren en
*modo demo*: responden con los casos del golden set, sin costo. Al crear un
proyecto, elige una de las *ideas de ejemplo* para que la respuesta
corresponda a la idea; con una idea propia el flujo funciona igual, pero el
contenido no le corresponde (y de A3 en adelante solo el ejemplo de rotación
de soporte es coherente). Con `ANTHROPIC_API_KEY` en el `.env`, usan Claude.

Para usar Gemini en Google Cloud, configura `LLM_PROVIDER=vertex`,
`GOOGLE_CLOUD_PROJECT` y `GOOGLE_CLOUD_LOCATION` en `.env`; en local autentica
con `gcloud auth application-default login`. Se requiere la API de Vertex AI
habilitada, facturación activa y el rol **Vertex AI User** para la identidad de
la app. La conexión usa Gemini 3.8 Flash y credenciales ADC, sin llaves de
servicio. La ubicación predeterminada `us` limita el procesamiento a EE. UU.
(`us-central1` no ofrece este modelo).

El **Copiloto** (⌘J en la página de un proyecto) usa el mismo proveedor: en
demo responde desde el contexto del proyecto sin modelo detrás; con Anthropic,
Foundry o Vertex usa el modelo configurado (agente `C1_COPILOT`, ruteado y
contabilizado como los demás).

En local, las corridas las procesa la propia API (`InProcessRunQueue`). En
Azure las procesará el worker (ID-155) con la misma `processRunCommand`.

Para entrar con passkey o SSO, configura Clerk (`docs/sso-clerk-passkeys.md`):
la web muestra el botón cuando la API tiene `CLERK_FRONTEND_API_URL`,
`CLERK_AUTHORIZED_PARTIES` y `CLERK_PUBLISHABLE_KEY`.

`docker compose up` levanta todo en contenedores, con la web en
http://localhost:8080 servida por nginx. Las migraciones se corren igual a mano:
en Azure las corre un job aparte del despliegue, nunca el arranque de la API.

## Tests

```bash
pnpm lint && pnpm build && pnpm typecheck && pnpm test
```

Los tests que necesitan Postgres **se omiten en silencio sin `DATABASE_URL`**:
con la base del compose levantada y el `.env` cargado corren todos, que es lo
mismo que hace la CI.

## Cómo trabajamos

- **Una historia de Jira, una rama, un PR.** Ramas `feat/ID-XXX-descripcion`;
  commits y PRs titulados `ID-XXX: qué hace`.
- **PRs apilados.** Si tu trabajo depende de un PR que no se ha mergeado, abre
  el tuyo contra esa rama y dilo en la descripción ("Apilado sobre #N"). Cuando
  el de abajo se mergea, GitHub cambia la base del tuyo a `main`.
- **La CI corre en todos los PRs** (lint, build, typecheck y tests contra
  Postgres). Los que tocan `infra/` además compilan y pasan el linter de Bicep.
- **Decisiones de arquitectura**, con un ADR en `docs/adr/`.
- **Secretos**, nunca en el repositorio: en local van en `.env`, en Azure en Key
  Vault, y en la CI como secretos de GitHub.

## Despliegue

Un merge a `main` despliega en Azure **una vez que la suscripción está
preparada** y la variable `AZURE_DEPLOY_ENABLED` vale `true`. Hasta entonces
solo se valida la infraestructura. Ver [`docs/despliegue-azure.md`](docs/despliegue-azure.md).

## Documentación

| Documento | De qué trata |
|---|---|
| [`docs/despliegue-azure.md`](docs/despliegue-azure.md) | Preparar la suscripción y el despliegue continuo |
| [`docs/sso-entra-id.md`](docs/sso-entra-id.md) | Registrar la aplicación en Entra ID |
| [`docs/sso-clerk-passkeys.md`](docs/sso-clerk-passkeys.md) | Clerk: passkeys y SSO, y el contrato con la app web |
| [`docs/diseno/`](docs/diseno/) | Diseño de la interfaz en Pencil (`idealize.pen`) y sus exportaciones para escritorio, tablet y móvil |
| [`docs/plan-sprints-4-7.html`](docs/plan-sprints-4-7.html) | Plan de los sprints 4 a 7 (los códigos S4-N que citan las historias de Jira) |
| [`docs/adr/`](docs/adr/) | Decisiones de arquitectura |
