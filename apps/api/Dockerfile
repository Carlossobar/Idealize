# Imagen de la API. En dos etapas para que lo que se despliega no arrastre el
# compilador ni las dependencias de desarrollo: la imagen final solo trae lo
# necesario para ejecutar.
FROM node:22-alpine AS build
WORKDIR /app

# El monorepo se copia entero: pnpm necesita el workspace para resolver los
# paquetes internos (@idealize/db, @idealize/schemas) que la API importa.
COPY . /app
RUN corepack enable && corepack prepare --activate
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @idealize/api... build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app /app
RUN corepack enable && corepack prepare --activate && pnpm install --frozen-lockfile --prod

# Node corre como root por defecto en esta imagen; bajarlo a un usuario sin
# privilegios limita el daño si alguien logra ejecutar algo dentro.
USER node
EXPOSE 3000

# Las migraciones corren en un job aparte del despliegue (ID-29), no en el
# arranque del contenedor: si dos réplicas arrancan a la vez, dos migradores
# compitiendo sobre el mismo esquema es un problema que no hace falta tener.
CMD ["node", "apps/api/dist/server.js"]
