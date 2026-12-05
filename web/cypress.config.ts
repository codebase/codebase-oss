import { defineConfig } from 'cypress';

export default defineConfig({
  env: {
    devSettingsBypass: process.env.NEXT_PUBLIC_DEV_SETTINGS_BYPASS === 'true',
    affiliateEnabled: process.env.NEXT_PUBLIC_AFFILIATE_ENABLED === 'true',
    realStack: process.env.CYPRESS_REAL_STACK === 'true',
  },
  e2e: {
    baseUrl: process.env.CYPRESS_BASE_URL || 'http://localhost:3333',
    specPattern: 'cypress/e2e/**/*.cy.{ts,tsx}',
    // Real-stack specs require a live ./dev.sh chat stack and skip the mock
    // intercepts that the default UI smoke specs rely on. Opt in with
    // CYPRESS_REAL_STACK=true.
    excludeSpecPattern: process.env.CYPRESS_REAL_STACK === 'true' ? [] : ['**/*.realstack.cy.{ts,tsx}'],
    supportFile: 'cypress/support/e2e.ts',
    viewportWidth: 1440,
    viewportHeight: 900,
    defaultCommandTimeout: 10000,
    video: false,
    screenshotOnRunFailure: true,
    retries: {
      runMode: 1,
      openMode: 0,
    },
    setupNodeEvents(on) {
      on('task', {
        log(message) {
          console.log(JSON.stringify(message, null, 2));
          return null;
        },
      });
    },
  },
});
