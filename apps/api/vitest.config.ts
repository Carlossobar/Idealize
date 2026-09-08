import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // La matriz de autorización corre contra una base real y siembra usuarios y
    // proyectos: dos archivos en paralelo se pisarían.
    fileParallelism: false,
    coverage: { provider: 'v8', reporter: ['text', 'lcov'] },
  },
});
