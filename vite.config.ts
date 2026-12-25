import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  environments: {
    ssr: {
      // TanStack keeps the promises of its dynamic imports for the whole
      // isolate. In one bundle an import settles before the request can end;
      // from a separate chunk it may not, and a canceled first request would
      // break every later one.
      build: { rolldownOptions: { output: { codeSplitting: false } } },
    },
  },
  plugins: [
    tailwindcss(),
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
    tanstackStart(),
    viteReact(),
  ],
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    port: 3000,
  },
})
