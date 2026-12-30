import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        include: ['e2e/**/*.test.js'],
        testTimeout: 30000,
        // Each file reads and writes the same report file.
        fileParallelism: false,
    },
})
