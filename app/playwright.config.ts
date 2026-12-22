import { defineConfig, devices } from '@playwright/test'

// Testy zbudowanej aplikacji (`npm run build`), bez sieci: zapytania na zewnątrz są blokowane w tests/app.ts.
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  snapshotPathTemplate: '{testDir}/golden/{arg}{ext}',
  use: {
    baseURL: 'http://localhost:4174',
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    trace: 'retain-on-failure',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  projects: [
    { name: 'komputer', testIgnore: /telefon/, use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 850 } } },
    { name: 'telefon', testMatch: /telefon/, use: { ...devices['Pixel 7'] } },
  ],
  webServer: { command: 'npx vite preview --port 4174 --strictPort', port: 4174, reuseExistingServer: false },
})
