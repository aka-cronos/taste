import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: 'node',
    globalSetup: ['src/test/isolate/start.ts'],
    include: ['src/test/isolate/*.test.ts'],
  },
})
