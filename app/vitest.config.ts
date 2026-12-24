import { defineConfig } from 'vitest/config';
export default defineConfig({
  test:{
    include:['tests/**/*.test.ts'],
    // Windows integration suites share native process, file-lock and volume-inspection deadlines.
    ...(process.platform==='win32'?{maxWorkers:2}:{}),
  },
});
