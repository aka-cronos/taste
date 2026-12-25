import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const ISOLATED_NODE_TESTS = [
  'src/lib/queries.test.ts',
  'src/lib/query-client.test.ts',
  'src/lib/mcp/agents-server.test.ts',
]

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          environment: 'node',
          exclude: [
            'src/lib/theme.test.ts',
            'src/test/isolate/**',
            ...ISOLATED_NODE_TESTS,
          ],
          include: [
            'src/**/*.test.ts',
            'scripts/**/*.test.ts',
            'tests/support/**/*.test.ts',
          ],
          isolate: false,
          name: 'node',
          setupFiles: ['src/test/node-setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          environment: 'node',
          include: ISOLATED_NODE_TESTS,
          isolate: true,
          name: 'node-isolated',
        },
      },
      {
        extends: true,
        plugins: [viteReact()],
        test: {
          environment: 'jsdom',
          include: ['src/**/*.test.tsx', 'src/lib/theme.test.ts'],
          name: 'dom',
          setupFiles: ['src/test/setup.ts'],
        },
      },
    ],
  },
})
