// The Vitest config of a package of plain Node code. Its vitest.config.ts is one line:
//   export { default } from '@repo/typescript-config/vitest/node'
export default {
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
  },
}
