/**
 * The checkbox reload probe must re-find the checkbox it toggled. Todo lists
 * give every row's checkbox the same name, so matching by name first found an
 * already-checked sibling and passed an app that persisted nothing.
 */
import { describe, expect, it } from 'vitest';
import { exerciseRequestedReloadPersistence } from '../agent/previewSmoke/reloadPersistence.js';

async function withServedPage(html: string, run: (page: any) => Promise<void>) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    // Serve the same markup on every load, so nothing the probe did survives
    // a reload unless the page itself persisted it.
    await page.route('**/*', (route: any) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    await page.goto('http://qa.test/');
    await run(page);
  } finally {
    await browser.close();
  }
}

describe('reload persistence checkbox probe', () => {
  it('fails when the toggled checkbox was not persisted, even if a same-name sibling is checked', async () => {
    await withServedPage(`
      <ul>
        <li><label><input type="checkbox" name="done" checked /> Buy milk</label></li>
        <li><label><input type="checkbox" name="done" /> Walk dog</label></li>
      </ul>
    `, async (page) => {
      const result = await exerciseRequestedReloadPersistence(page);
      expect(result.actions).toEqual(['reload-persistence:checkbox']);
      expect(result.errors).toEqual(['requested persisted checkbox state was lost after reload']);
    });
  }, 20_000);

  it('passes when the toggled checkbox itself persisted', async () => {
    await withServedPage(`
      <ul>
        <li><label><input type="checkbox" name="done" id="a" /> Buy milk</label></li>
      </ul>
      <script>
        const box = document.getElementById('a');
        box.checked = localStorage.getItem('a') === '1';
        box.addEventListener('change', () => localStorage.setItem('a', box.checked ? '1' : '0'));
      </script>
    `, async (page) => {
      const result = await exerciseRequestedReloadPersistence(page);
      expect(result.errors).toEqual([]);
    });
  }, 20_000);
});
