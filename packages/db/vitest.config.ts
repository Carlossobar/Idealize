import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Las migraciones corren contra una base de verdad: sin paralelismo, para
    // que dos archivos no se pisen creando y borrando las mismas tablas.
    fileParallelism: false,
    coverage: { provider: 'v8', reporter: ['text', 'lcov'] },
  },
});
