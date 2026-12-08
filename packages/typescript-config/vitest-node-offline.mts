// The same for a package whose tests must not leave this machine:
//   export { default } from '@repo/typescript-config/vitest/node-offline'
export default {
  test: {
    // Refuses a connection or a name lookup outside this machine (see the guard's header).
    setupFiles: ['@repo/app-bootstrap/testing/network-guard-setup'],
    environment: 'node',
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
  },
}
