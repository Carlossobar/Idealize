<!--
Título: "ID-XXX: qué hace", igual que los commits.
Si este PR va sobre la rama de otro PR, dilo en la primera línea: "Apilado sobre #N".
-->

## Qué y por qué
<!-- Historias de Jira (ID-XXX) y el problema que resuelve. -->

## Cómo se probó
<!-- Tests nuevos, comandos que corriste, qué viste. -->

## Checklist
- [ ] `pnpm lint`, `pnpm build`, `pnpm typecheck` y `pnpm test` pasan en local (con `DATABASE_URL`).
- [ ] Si agrega variables de entorno: están en `.env.example` y, si van a Azure, en `infra/`.
- [ ] Si cambia el esquema: hay migración `up` y `down` en `packages/db/migrations/`.
- [ ] Si toma una decisión de arquitectura: hay ADR en `docs/adr/`.
- [ ] La historia en Jira está en "En revisión".

## Para revisar
<!-- Dónde quieres más ojos, decisiones abiertas, lo que queda fuera. -->
