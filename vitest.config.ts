import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['{engine,eval,desktop}/test/**/*.test.ts'], testTimeout: 20000 },
});
