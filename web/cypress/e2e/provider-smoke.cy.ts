/// <reference types="cypress" />

/**
 * Provider-tree smoke for routes that depend on Convex / Wagmi / tRPC providers.
 *
 * Locks the regression we hit on 2026-04-26: the ClientWeb3Wrapper returned
 * bare `{children}` on first render, so any descendant using a wagmi hook
 * crashed before the deferring `useEffect` could swap in the provider.
 * `/sign-in` (Web3WalletLogin → useAccount), `/workspace` (UserMenu →
 * useConnectModal), and `/pricing` (Convex useQuery) all dumped into the
 * global error boundary on hydration. SSR returned 200 because client
 * components don't always run server-side, so curl looked fine — the bug
 * only showed in a real browser session.
 *
 * This spec exercises both paths:
 *   - SSR via `cy.request` to assert provider error names never leak into
 *     the rendered HTML (catches "throw at render" cases that DO run on
 *     the server, like Web3WalletLogin's `useAccount` did).
 *   - Hydration via `cy.visit` + `cy.waitForHydration` + `cy.assertNoCrash`
 *     to catch client-only failures the server pass would miss.
 *
 * If this spec is failing, the most likely cause is a provider gate that
 * drops context before the children render. See
 * `web/eslint-rules/no-provider-bypass.js` for the static-analysis backstop.
 */

const PROVIDER_ROUTES: Array<{ path: string; needs: string }> = [
  { path: '/', needs: 'marketing — even if no provider hook is in the tree, this catches future regressions' },
  { path: '/pricing', needs: 'Convex useQuery on admin.pricingConfig' },
  { path: '/workspace', needs: 'UserMenu uses tRPC + Convex + RainbowKit (via Header)' },
  { path: '/sign-in', needs: 'Web3WalletLogin uses wagmi useAccount on first render' },
];

const PROVIDER_ERROR_FINGERPRINTS = [
  'WagmiProviderNotFoundError',
  'Could not find Convex client',
  'Unable to find tRPC Context',
  'must be used within',
];

describe('Provider-tree smoke', () => {
  PROVIDER_ROUTES.forEach(({ path, needs }) => {
    describe(`${path}  (${needs})`, () => {
      it(`SSR: ${path} returns 2xx and the body has no provider error fingerprint`, () => {
        cy.request({ url: path, failOnStatusCode: false }).then((res) => {
          expect(res.status, `HTTP status for ${path}`).to.be.lessThan(400);
          PROVIDER_ERROR_FINGERPRINTS.forEach((fingerprint) => {
            expect(
              res.body,
              `${path} SSR body should not contain "${fingerprint}"`,
            ).not.to.include(fingerprint);
          });
        });
      });

      it(`hydration: ${path} mounts without tripping the global error boundary`, () => {
        cy.visit(path);
        cy.waitForHydration();
        cy.assertNoCrash();
      });
    });
  });
});
