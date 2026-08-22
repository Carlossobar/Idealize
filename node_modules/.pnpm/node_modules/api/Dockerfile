FROM node:20-alpine
WORKDIR /app
# Como estamos en un monorepo, copiamos la raíz para que pnpm entienda el workspace
COPY . /app
RUN npm install -g pnpm
RUN CI=true pnpm install
EXPOSE 3000
CMD ["pnpm", "--filter", "api", "dev"]
