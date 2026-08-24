const tseslint = require('typescript-eslint');
const prettier = require('eslint-config-prettier');

module.exports = [
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/build/**', '**/*.d.ts'],
  },
  // Reglas base para el JavaScript que queda (config de Vite, scripts sueltos).
  {
    files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
    rules: {
      'no-unused-vars': 'warn',
    },
  },
  // TypeScript de los paquetes y de la API.
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ['**/*.ts', '**/*.tsx'],
  })),
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      // Los argumentos con guion bajo son intencionalmente no usados.
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
  // Prettier va al final para desactivar las reglas de formato que chocan.
  prettier,
];
