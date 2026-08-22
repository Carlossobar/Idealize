FROM node:20-alpine
WORKDIR /app
COPY . /app
RUN npm install -g pnpm
RUN CI=true pnpm install
EXPOSE 5173
CMD ["pnpm", "--filter", "web", "dev", "--", "--host"]
