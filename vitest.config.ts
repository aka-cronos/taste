import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const ISOLATED_NODE_TESTS = [
  'src/lib/queries.test.ts',
  'src/lib/query-client.test.ts',
  'src/lib/mcp/agents-server.test.ts',
]

// Packages split into hundreds of small files. Bundling them once saves every
// worker from resolving each file. React stays out: the packages left unbundled
// need the same copy.
const BUNDLED_DEPENDENCIES = [
  '@base-ui/react',
  '@base-ui/react/alert-dialog',
  '@base-ui/react/button',
  '@base-ui/react/checkbox',
  '@base-ui/react/drawer',
  '@base-ui/react/input',
  '@base-ui/react/merge-props',
  '@base-ui/react/separator',
  '@base-ui/react/toggle',
  '@base-ui/react/toggle-group',
  '@base-ui/react/use-render',
  'lucide-react',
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
          deps: {
            optimizer: {
              client: {
                enabled: true,
                exclude: ['react', 'react-dom'],
                include: BUNDLED_DEPENDENCIES,
              },
            },
          },
          environment: 'jsdom',
          include: ['src/**/*.test.tsx', 'src/lib/theme.test.ts'],
          isolate: false,
          name: 'dom',
          setupFiles: ['src/test/dom-modules.ts', 'src/test/setup.ts'],
        },
      },
    ],
  },
})
