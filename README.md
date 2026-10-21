# Idealize

Plataforma que lleva una idea de software, etapa por etapa, hasta un paquete de
documentos listo para construir: problema, usuarios, alcance del MVP, modelo de
datos, API, frontend y arquitectura. Cada etapa la trabaja un agente
especialista (A1–A6), la revisan dos validadores (V1, V2) y la aprueba una
persona antes de avanzar.

El contexto completo del proyecto (objetivos, rúbrica del curso, plan de sprints
y riesgos) está en [`idealize-contexto-proyecto.md`](idealize-contexto-proyecto.md).
El trabajo se gestiona en Jira, proyecto **ID** (`devready-uai.atlassian.net`).

## Estructura

```
apps/
  api/          API Express: auth (local, Entra ID, Clerk), autorización por proyecto, corridas
  web/          App React (Vite) — en construcción
packages/
  schemas/      Contratos Zod compartidos: dominio, agentes, etapas, plataforma
  db/           Postgres: migraciones, usuarios, proyectos, membresías, bitácora
  agents/       Agentes A1–A6 y validadores V1–V2, con su golden set
  graph/        Grafo de etapas (LangGraph) con checkpointer en Postgres
  runner/       Procesa un comando de la cola de corridas: lo que ejecuta el worker
  llm/          Router de modelos, transporte a Claude, ledger de costo
  testing/      Agentes de prueba T1, T2 y T4
infra/          Bicep de Azure (Container Apps, Postgres, Key Vault, …)
docs/           Guías de puesta en marcha y ADRs (docs/adr/)
```

## Puesta en marcha

Requisitos: Node 22, Docker y pnpm (la versión exacta la fija `packageManager`
en `package.json`; con `corepack enable` se usa sola).

```bash
corepack enable
pnpm install
cp .env.example .env

docker compose up -d db                       # Postgres local
set -a; source .env; set +a
pnpm build                                    # los paquetes se consumen compilados
pnpm --filter @idealize/db migrate up         # esquema de la plataforma
pnpm --filter @idealize/api dev               # API en http://localhost:3000
```

Comprobación rápida: `curl localhost:3000/health` responde `{"status":"ok"}`.

`docker compose up` levanta además la API y la web en contenedores, pero las
migraciones se corren igual a mano (en Azure las corre un job aparte del
despliegue, nunca el arranque de la API).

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
| [`docs/plan-sprints-4-7.html`](docs/plan-sprints-4-7.html) | Plan de los sprints 4 a 7 (los códigos S4-N que citan las historias de Jira) |
| [`docs/adr/`](docs/adr/) | Decisiones de arquitectura |
