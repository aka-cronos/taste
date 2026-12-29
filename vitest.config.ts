import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Packages split into hundreds of small files. Bundling them once saves every
// worker from resolving each file. React stays out: the packages left unbundled
// need the same copy. List every `@base-ui/react/*` import in
// `src/components/ui`: a missing one loads a second copy of Base UI, and the
// two do not share context.
const BUNDLED_DEPENDENCIES = [
  '@base-ui/react/alert-dialog',
  '@base-ui/react/button',
  '@base-ui/react/checkbox',
  '@base-ui/react/combobox',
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
    // The app shows days in the local time zone; expect the same ones anywhere.
    env: { TZ: 'UTC' },
    projects: [
      {
        extends: true,
        test: {
          environment: 'node',
          exclude: ['src/lib/theme.test.ts', 'src/test/isolate/**'],
          include: [
            'src/**/*.test.ts',
            'scripts/**/*.test.ts',
            'tests/support/**/*.test.ts',
          ],
          isolate: false,
          name: 'node',
          setupFiles: [
            'src/test/reset-app-modules.ts',
            'src/test/node-setup.ts',
          ],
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
          setupFiles: ['src/test/reset-app-modules.ts', 'src/test/setup.ts'],
        },
      },
    ],
  },
})
