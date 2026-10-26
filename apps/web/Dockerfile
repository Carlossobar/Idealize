# Web de Idealize (ID-194): build estático servido por nginx.
#
# En dos etapas: la imagen final no trae Node, pnpm ni el código fuente, solo
# los archivos que el navegador descarga.
FROM node:22-alpine AS build
WORKDIR /app

# El monorepo entero: la web importa @idealize/schemas del workspace.
COPY . /app
RUN corepack enable && corepack prepare --activate
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @idealize/web... build

FROM nginx:1.27-alpine AS runtime

# nginx sustituye las variables de los templates al arrancar: la misma imagen
# sirve en local (API en el servicio "api") y en Azure (API en otro host).
ENV API_UPSTREAM=http://api:3000
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80
