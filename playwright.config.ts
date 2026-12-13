import { defineConfig } from '@playwright/test'
export default defineConfig({
  fullyParallel: true,
  workers: 3,
  testDir: 'e2e',
  use: { screenshot: 'only-on-failure', contextOptions: { reducedMotion: 'reduce' } },
  timeout: 30000,
  reporter: 'list',
})
