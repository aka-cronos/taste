import { vi } from 'vitest'

// `isolate: false` keeps a worker's modules between files. Dropping the app's
// modules here gives every file its own state and its own `vi.mock` results,
// while its dependencies, such as React and Better Auth, stay loaded.
vi.resetModules()
