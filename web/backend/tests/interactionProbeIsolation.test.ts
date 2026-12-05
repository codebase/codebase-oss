/**
 * Each interaction probe fails on its own. A search or sign-in probe that
 * throws must record its error and let the later probes and fallbacks run.
 */
import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import { exerciseSupportedPreviewInteractions } from '../agent/previewSmokeTest.js';

const ROUTE = 'https://example.test/preview/project/';

async function withPage(html: string, run: (page: any) => Promise<void>) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    await run(page);
  } finally {
    await browser.close();
  }
}

// An element parked over `selector`'s box so Playwright's click never lands.
const cover = (id: string) => `
  <script>
    const target = document.getElementById('${id}');
    const r = target.getBoundingClientRect();
    const shield = document.createElement('div');
    Object.assign(shield.style, {
      position: 'fixed', left: (r.left - 4) + 'px', top: (r.top - 4) + 'px',
      width: (r.width + 8) + 'px', height: (r.height + 8) + 'px', zIndex: 10,
    });
    document.body.appendChild(shield);
  </script>`;

describe('interaction probe isolation', () => {
  it('still runs the sign-in probe after the search probe throws', async () => {
    await withPage(`
      <main>
        <input id="q" type="search" aria-label="Search" />
        <form onsubmit="event.preventDefault(); document.body.dataset.signedIn = '1'">
          <input type="email" name="email" value="demo@example.com" />
          <input type="password" name="password" value="demo-password" />
          <button type="submit">Sign in</button>
        </form>
      </main>
      ${cover('q')}
    `, async (page) => {
      const result = await exerciseSupportedPreviewInteractions(page, ROUTE);
      expect(result.errors.join('\n')).toContain('search interaction could not be exercised');
      expect(result.actions).toContain('form-submit:Sign in');
    });
  }, 20_000);

  it('still runs the account-chooser fallback after the sign-in submit throws', async () => {
    await withPage(`
      <main>
        <p>Choose a demo account to sign in</p>
        <form onsubmit="event.preventDefault()">
          <input type="email" name="email" value="demo@example.com" />
          <input type="password" name="password" value="demo-password" />
          <button id="submit" type="submit">Sign in</button>
        </form>
        <button type="button">Alex Rivera</button>
      </main>
      ${cover('submit')}
    `, async (page) => {
      const result = await exerciseSupportedPreviewInteractions(page, ROUTE);
      expect(result.errors.join('\n')).toContain('Sign in interaction could not be exercised');
      expect(result.actions).toContain('button:Alex Rivera');
    });
  }, 20_000);
});
