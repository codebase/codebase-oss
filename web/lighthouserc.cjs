module.exports = {
  ci: {
    collect: {
      startServerCommand: 'VERCEL_ENV=production NEXT_PUBLIC_VERCEL_ENV=production NEXT_PUBLIC_BASE_URL=http://localhost:3333 NEXT_PUBLIC_PUBLIC_PERF_MODE=1 npm run start',
      startServerReadyPattern: 'Ready|started server|Local:',
      startServerReadyTimeout: 90000,
      url: [
        'http://localhost:3333/',
        'http://localhost:3333/pricing',
        'http://localhost:3333/downloads',
      ],
      numberOfRuns: 1,
      settings: {
        preset: 'desktop',
        throttlingMethod: 'simulate',
      },
    },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: 0.9 }],
        'categories:accessibility': ['error', { minScore: 0.95 }],
        'categories:best-practices': ['error', { minScore: 0.95 }],
        'categories:seo': ['error', { minScore: 0.9 }],
        'largest-contentful-paint': ['error', { maxNumericValue: 2500 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
        'total-blocking-time': ['error', { maxNumericValue: 200 }],
      },
    },
    upload: {
      target: 'temporary-public-storage',
    },
  },
};
