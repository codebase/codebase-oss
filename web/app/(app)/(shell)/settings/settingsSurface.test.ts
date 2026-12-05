/**
 * Settings surface acceptance tests (Q-7).
 *
 * These guard the two exit criteria from .settings/product/priority-queue.md:
 *
 *   - Zero "coming soon" strings on /settings.
 *   - Billing summary reads live Convex balance (not a hardcoded constant).
 *
 * We perform a source-level audit rather than a full component render because
 * the settings page depends on Mantine, Convex, and next-auth providers; the
 * intent of Q-7 is the user-visible contract, which is straightforwardly
 * asserted by scanning the rendered source for banned strings and by
 * verifying that the billing section wires the `settings` payload (returned
 * by `useQuery(api.accountSettings.get)`) into the billing cards.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '@/i18n/messages/en.json';

// Anchored per route group rather than by counting `..` from this file: the
// shell group sits between (app) and the routes inside it, and the surfaces
// referenced below live on both sides of that boundary — workspace stays
// directly under (app), checkout moved into (shell).
const SETTINGS_DIR = path.resolve(__dirname);
const SHELL_DIR = path.resolve(SETTINGS_DIR, '..');
const APP_DIR = path.resolve(SHELL_DIR, '..');
const ROOT_APP_DIR = path.resolve(APP_DIR, '..');
const WEB_DIR = path.resolve(ROOT_APP_DIR, '..');

function collectSources(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectSources(full));
      continue;
    }
    if (full.endsWith('.test.ts') || full.endsWith('.test.tsx')) continue;
    if (/\.(ts|tsx)$/.test(full)) results.push(full);
  }
  return results;
}

// Any source file whose rendered output participates in a settings surface
// (the /settings route itself, or embedded settings panels reachable from
// elsewhere in the product). Extend this list when new settings panels land.
const SETTINGS_SURFACE_FILES = [
  path.join(APP_DIR, 'workspace', 'components', 'ProjectSettingsPanel.tsx'),
];

const SETTINGS_TAB_KEYS = [
  'profile',
  'development',
  'billing',
  'security',
  'team',
  'usage',
  'notifications',
  'privacy',
  'domains',
  'api-keys',
  'credentials',
  'webhooks',
  'referrals',
  'legal',
] as const;

describe('Q-7 settings surface exit criteria', () => {
  const sources = collectSources(SETTINGS_DIR);
  const surfaceSources = [...sources, ...SETTINGS_SURFACE_FILES];

  it('includes at least the page and client shell', () => {
    // No layout.tsx of its own: it existed only to render <AppLayout>, which
    // the (shell) route group now applies to every route inside it. A local
    // one would mount the sidebar and header a second time.
    const relative = sources.map((file) => path.relative(SETTINGS_DIR, file));
    expect(relative).toEqual(expect.arrayContaining([
      'page.tsx',
      'components/SettingsPageClient.tsx',
    ]));
  });

  it('keeps every shipped settings tab backed by translation keys', () => {
    const tabs = messages.settings.tabs as Record<string, Record<string, string>>;
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');

    for (const key of SETTINGS_TAB_KEYS) {
      expect(tabs[key]?.title, `${key}.title`).toBeTruthy();
      expect(tabs[key]?.description, `${key}.description`).toBeTruthy();
      expect(tabs[key]?.pageDescription, `${key}.pageDescription`).toBeTruthy();
      expect(client).toMatch(new RegExp(`tabs\\.${key.replace('-', '\\-')}\\.title`));
      expect(client).toMatch(new RegExp(`tabs\\.${key.replace('-', '\\-')}\\.pageDescription`));
    }

    expect(nav).toMatch(/t\(`\$\{tab\.value\}\.title`\)/);
    expect(nav).toMatch(/t\(`\$\{tab\.value\}\.description`\)/);
    expect(nav).not.toMatch(/tab\.value === 'api-keys'/);
    expect(nav).not.toMatch(/tab\.value === 'domains'/);
  });

  it('keeps every shipped settings tab present in all locale bundles', () => {
    const localeDir = path.join(WEB_DIR, 'i18n', 'messages');
    const localeFiles = readdirSync(localeDir).filter((file) => file.endsWith('.json'));

    for (const file of localeFiles) {
      const localeMessages = JSON.parse(readFileSync(path.join(localeDir, file), 'utf8'));
      const tabs = localeMessages.settings.tabs as Record<string, Record<string, string>>;

      for (const key of SETTINGS_TAB_KEYS) {
        expect(tabs[key]?.title, `${file} ${key}.title`).toBeTruthy();
        expect(tabs[key]?.description, `${file} ${key}.description`).toBeTruthy();
        expect(tabs[key]?.pageDescription, `${file} ${key}.pageDescription`).toBeTruthy();
      }
    }
  });

  it('defaults billing choices to monthly without a scarcity counter', () => {
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');

    expect(client).toMatch(/useState<'monthly' \| 'annual'>\('monthly'\)/);
    expect(client).not.toMatch(/FounderSlotCounter/);
    expect(client).toMatch(/data=\{\[\s*\{ value: 'monthly', label: 'Monthly' \},\s*\{ value: 'annual', label: 'Annual' \}/);
  });

  it.each([
    'coming soon',
    'Coming Soon',
    'COMING SOON',
  ])('never ships the banned placeholder "%s" on any settings surface', (needle) => {
    for (const file of surfaceSources) {
      const body = readFileSync(file, 'utf8');
      expect(
        body.toLowerCase().includes(needle.toLowerCase()),
        `Found banned placeholder "${needle}" in ${path.relative(APP_DIR, file)}`,
      ).toBe(false);
    }
  });

  it('billing summary is derived from the live accountSettings payload', () => {
    const file = path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx');
    const body = readFileSync(file, 'utf8');

    // The billing summary must read from the settings payload's billing
    // object — not a literal — so live Convex balance reaches the UI.
    expect(body).toMatch(/effectiveSettings\.billing\.creditsRemaining/);
    // Credits are the only currency (audit §4): no turn pools in the summary.
    expect(body).not.toMatch(/anyBuildsRemaining|cheapBuildsRemaining|anyTurns|cheapTurns/);
    // The forecast prices builds from live retail rates, not a local $/Mtok table.
    expect(body).not.toMatch(/avgCostPerMtok/);

    // The payload itself must come from the Convex query.
    expect(body).toMatch(/useQuery\(api\.accountSettings\.get/);
  });

  it('renders the billing summary cards by iterating the derived rows', () => {
    const file = path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx');
    const body = readFileSync(file, 'utf8');

    // Rows are rendered via billingSummary.map — confirms the live values
    // are what end up on screen, not hardcoded <Text>5</Text> nodes.
    expect(body).toMatch(/billingSummary\?\.map/);
  });

  it('sends backend bearer auth for hosted Stripe checkout and portal flows', () => {
    const settingsClient = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const checkoutClient = readFileSync(path.join(SHELL_DIR, 'checkout', 'CheckoutClient.tsx'), 'utf8');

    expect(settingsClient).toMatch(/getBackendAuthToken/);
    expect(settingsClient).toMatch(/\/billing\/checkout/);
    expect(settingsClient).toMatch(/\/billing\/portal/);
    expect(settingsClient).toMatch(/credentials: 'include'/);
    expect(settingsClient).toMatch(/Authorization: `Bearer \$\{token\}`/);

    expect(checkoutClient).toMatch(/getBackendAuthToken/);
    expect(checkoutClient).toMatch(/\/billing\/checkout/);
    expect(checkoutClient).not.toMatch(/\/billing\/subscription\/intent/);
    expect(checkoutClient).toMatch(/credentials: 'include'/);
    expect(checkoutClient).toMatch(/Authorization: `Bearer \$\{token\}`/);
  });

  it('tells a buyer returning from a cancelled Stripe checkout that nothing was charged', () => {
    const checkoutClient = readFileSync(path.join(SHELL_DIR, 'checkout', 'CheckoutClient.tsx'), 'utf8');
    expect(checkoutClient).toMatch(/searchParams\?\.get\('billing'\) === 'cancelled'/);
    expect(checkoutClient).toMatch(/No charge was made/);
  });

  it('gates paid settings surfaces from the live billing payload', () => {
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');

    expect(client).toMatch(/paidFeatureState/);
    expect(client).toMatch(/effectiveSettings\?\.billing/);
    expect(client).toMatch(/billing\?\.billingStatus === 'active'/);
    expect(client).toMatch(/billing\.planId !== 'free'/);
    expect(client).toMatch(/Custom domains require an active paid plan/);
    expect(client).toMatch(/Review billing/);
  });

  it('shows the API keys panel to every signed-in account, paid or not', () => {
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    // The backend lets any account create keys; each key spends the owner's
    // credits and can carry its own limit, so there is no plan gate here.
    expect(client).toMatch(/\{tab === 'api-keys' \? \(\s*<ApiKeysPanel /);
    expect(client).not.toMatch(/API access requires/);
    expect(client).not.toMatch(/unlock[^'"]*API access/);
  });

  it('ships a dedicated api-keys settings route backed by the v1 API-key endpoints', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');

    expect(tabRoute).toMatch(/'api-keys'/);
    expect(nav).toMatch(/value: 'api-keys'/);
    expect(client).toMatch(/tab === 'api-keys'/);
    expect(client).toMatch(/ApiKeysPanel/);
    expect(readFileSync(path.join(SETTINGS_DIR, 'components', 'ApiKeysPanel.tsx'), 'utf8')).toMatch(/\/api\/v1\/api-keys/);
  });

  it('ships a dedicated credentials settings route backed by the encrypted credential-vault endpoints', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const credentialsPanel = readFileSync(path.join(SETTINGS_DIR, 'components', 'CredentialsPanel.tsx'), 'utf8');

    expect(tabRoute).toMatch(/'credentials'/);
    expect(nav).toMatch(/value: 'credentials'/);
    expect(client).toMatch(/tab === 'credentials'/);
    expect(client).toMatch(/CredentialsPanel/);
    expect(credentialsPanel).toMatch(/\/api\/credentials/);
    expect(credentialsPanel).toMatch(/Encrypted at rest/);
    expect(credentialsPanel).toMatch(/Custom integration/);
    expect(credentialsPanel).toMatch(/Store credential/);
    expect(credentialsPanel).toMatch(/Delete/);
  });

  it('ships a dedicated domains settings route backed by the stored domain registry and live verify endpoint', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const domainsPanel = readFileSync(path.join(SETTINGS_DIR, 'components', 'DomainsPanel.tsx'), 'utf8');

    expect(tabRoute).toMatch(/'domains'/);
    expect(nav).toMatch(/value: 'domains'/);
    expect(client).toMatch(/tab === 'domains'/);
    expect(client).toMatch(/DomainsPanel/);
    expect(domainsPanel).toMatch(/getBackendHttpBase\(\)\}\/projects/);
    expect(domainsPanel).toMatch(/getBackendHttpBase\(\)\}\/api\/domains/);
    expect(domainsPanel).toMatch(/\/api\/domains\/slug/);
    expect(domainsPanel).toMatch(/\/api\/domains\/cname/);
    expect(domainsPanel).toMatch(/\/api\/domains\/verify\//);
    expect(domainsPanel).toMatch(/method: 'DELETE'/);
    expect(domainsPanel).toMatch(/Delete domain/);
    expect(domainsPanel).toMatch(/Reserve slug/);
    expect(domainsPanel).toMatch(/Register domain/);
    expect(domainsPanel).not.toMatch(/api\.projectDomains\.listByUser/);
    expect(domainsPanel).toMatch(/\/docs\/deploy-secrets/);
  });

  it('ships a dedicated usage settings route backed by the live billing dashboard component', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const operationsPanel = readFileSync(path.join(SETTINGS_DIR, 'components', 'UsageOperationsPanel.tsx'), 'utf8');

    expect(tabRoute).toMatch(/'usage'/);
    expect(nav).toMatch(/value: 'usage'/);
    expect(client).toMatch(/tab === 'usage'/);
    expect(client).toMatch(/BillingDashboard userId=\{externalId\}/);
    expect(client).toMatch(/UsageOperationsPanel/);
    expect(operationsPanel).toMatch(/api\.rateLimits\.usageSummary/);
    expect(operationsPanel).toMatch(/\/api\/settings\/usage-queue/);
    expect(operationsPanel).toMatch(/Rate-limit buckets/);
    expect(operationsPanel).toMatch(/Build queue snapshot/);
  });

  it('ships a dedicated notification preferences route backed by saved account preferences', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const panel = readFileSync(path.join(SETTINGS_DIR, 'components', 'NotificationPreferencesPanel.tsx'), 'utf8');
    const accountSettings = readFileSync(path.join(ROOT_APP_DIR, '..', 'convex', 'accountSettings.ts'), 'utf8');
    const accountRoute = readFileSync(path.join(ROOT_APP_DIR, '..', 'backend', 'routes', 'accountSettings.js'), 'utf8');

    expect(tabRoute).toMatch(/'notifications'/);
    expect(nav).toMatch(/value: 'notifications'/);
    expect(client).toMatch(/tab === 'notifications'/);
    expect(client).toMatch(/NotificationPreferencesPanel/);
    expect(client).toMatch(/notifyDeploySuccess/);
    expect(client).toMatch(/notifyIncidentEmails/);
    expect(panel).toMatch(/Deploy success/);
    expect(panel).toMatch(/Deploy failure/);
    expect(panel).toMatch(/Domain status/);
    expect(panel).toMatch(/Invoice failures/);
    expect(panel).toMatch(/Security alerts/);
    expect(panel).toMatch(/Incident emails/);
    expect(panel).toMatch(/Legally required notices and account-safety messages/);
    expect(accountSettings).toMatch(/notifyInvoiceFailures: prefs\?\.notifyInvoiceFailures \?\? true/);
    expect(accountRoute).toMatch(/notifySecurityAlerts: body\.notifySecurityAlerts !== false/);
  });

  it('ships a dedicated privacy route for data export and reviewed account deletion', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const panel = readFileSync(path.join(SETTINGS_DIR, 'components', 'PrivacyPanel.tsx'), 'utf8');
    const route = readFileSync(path.join(ROOT_APP_DIR, '..', 'backend', 'routes', 'accountSettings.js'), 'utf8');
    const accountSettings = readFileSync(path.join(ROOT_APP_DIR, '..', 'convex', 'accountSettings.ts'), 'utf8');
    const schema = readFileSync(path.join(ROOT_APP_DIR, '..', 'convex', 'schema.ts'), 'utf8');

    expect(tabRoute).toMatch(/'privacy'/);
    expect(nav).toMatch(/value: 'privacy'/);
    expect(client).toMatch(/tab === 'privacy'/);
    expect(client).toMatch(/PrivacyPanel/);
    expect(panel).toMatch(/\/api\/settings\/export/);
    expect(panel).toMatch(/\/api\/settings\/delete-account/);
    expect(panel).toMatch(/Projects and generated app files/);
    expect(panel).toMatch(/billing evidence/);
    expect(panel).toMatch(/referral ledgers/);
    expect(panel).toMatch(/security\/audit records/);
    expect(route).toMatch(/router\.get\(\['\/api\/settings\/export', '\/settings\/export'\]/);
    expect(route).toMatch(/router\.post\(\['\/api\/settings\/delete-account', '\/settings\/delete-account'\]/);
    expect(accountSettings).toMatch(/exportPrivacySnapshot/);
    expect(accountSettings).toMatch(/requestAccountDeletion/);
    expect(accountSettings).toMatch(/privacyRequests/);
    expect(schema).toMatch(/privacyRequests: defineTable/);
    expect(schema).toMatch(/requestType: v\.union\(v\.literal\("export"\), v\.literal\("delete_account"\)\)/);
  });

  it('ships a reserved team settings route for future org controls', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const panel = readFileSync(path.join(SETTINGS_DIR, 'components', 'TeamSettingsPanel.tsx'), 'utf8');

    expect(tabRoute).toMatch(/'team'/);
    expect(nav).toMatch(/value: 'team'/);
    expect(client).toMatch(/tab === 'team'/);
    expect(client).toMatch(/TeamSettingsPanel/);
    expect(panel).toMatch(/Seats and invites/);
    expect(panel).toMatch(/Roles and permissions/);
    expect(panel).toMatch(/Billing owner/);
    expect(panel).toMatch(/Shared credentials/);
    expect(panel).toMatch(/Team API keys/);
    expect(panel).toMatch(/Project ownership transfer/);
    expect(panel).toMatch(/Team accounts are not active yet/);
  });

  it('reserves enterprise SSO controls inside security settings', () => {
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');

    expect(client).toMatch(/Enterprise SSO \/ SAML reservation/);
    expect(client).toMatch(/Requires team accounts first/);
    expect(client).toMatch(/SAML 2\.0 metadata URL/);
    expect(client).toMatch(/OIDC provider connection/);
    expect(client).toMatch(/Verified login domains/);
    expect(client).toMatch(/SCIM user provisioning/);
    expect(client).toMatch(/Role mapping/);
    expect(client).toMatch(/SSO audit logs/);
  });

  it('adds user-facing docs links for sensitive settings areas', () => {
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const apiKeysPanel = readFileSync(path.join(SETTINGS_DIR, 'components', 'ApiKeysPanel.tsx'), 'utf8');
    const credentialsPanel = readFileSync(path.join(SETTINGS_DIR, 'components', 'CredentialsPanel.tsx'), 'utf8');
    const domainsPanel = readFileSync(path.join(SETTINGS_DIR, 'components', 'DomainsPanel.tsx'), 'utf8');

    expect(apiKeysPanel).toMatch(/\/docs\/api/);
    expect(credentialsPanel).toMatch(/\/docs\/deploy-secrets/);
    expect(domainsPanel).toMatch(/\/docs\/deploy-secrets/);
    expect(client).toMatch(/billing: '\/docs'/);
    expect(client).toMatch(/BUILD_LIMITS_URL/);
    expect(client).toMatch(/referrals: '\/docs'/);
    expect(client).toMatch(/privacy: '\/docs'/);
    expect(client).toMatch(/Billing docs/);
    expect(client).toMatch(/Build limits/);
    expect(client).toMatch(/Referral docs/);
    expect(client).toMatch(/Privacy docs/);
  });

  it('applies saved development defaults across shell and workspace consumers', () => {
    const appLayout = readFileSync(path.join(ROOT_APP_DIR, '..', 'components', 'layout', 'AppLayout.tsx'), 'utf8');
    const userMenu = readFileSync(path.join(ROOT_APP_DIR, '..', 'components', 'layout', 'UserMenu.tsx'), 'utf8');
    const workspaceContext = readFileSync(path.join(APP_DIR, 'workspace', 'contexts', 'WorkspaceContext.tsx'), 'utf8');
    const useModels = readFileSync(path.join(APP_DIR, 'workspace', 'hooks', 'useModels.ts'), 'utf8');

    expect(appLayout).toMatch(/api\.accountSettings\.get/);
    expect(appLayout).toMatch(/accountSettings\.preferences\.sidebarCollapsed/);
    expect(workspaceContext).toMatch(/useModels\(accountSettings\?\.preferences\.defaultModel\)/);
    // Saved choice, then the account default, then the server default.
    expect(useModels).toMatch(/\[saved, preferredModel, data\.defaultModel\]/);
    expect(userMenu).toMatch(/\/api\/settings\/preferences/);
    expect(userMenu).toMatch(/getBackendAuthToken/);
    expect(userMenu).not.toMatch(/useMutation\(api\.accountSettings\.updatePreferences\)/);
    expect(userMenu).toMatch(/accountSettings\?\.preferences\.chatPosition/);
    expect(userMenu).toMatch(/accountSettings\?\.preferences\.defaultModel/);
  });

  it('ships a dedicated webhooks settings route that matches the documented delivery contract', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const webhooksPanel = readFileSync(path.join(SETTINGS_DIR, 'components', 'WebhooksPanel.tsx'), 'utf8');

    expect(tabRoute).toMatch(/'webhooks'/);
    expect(nav).toMatch(/value: 'webhooks'/);
    expect(client).toMatch(/tab === 'webhooks'/);
    expect(client).toMatch(/WebhooksPanel/);
    expect(webhooksPanel).toMatch(/build\.completed/);
    expect(webhooksPanel).toMatch(/deploy\.status_changed/);
    expect(webhooksPanel).toMatch(/X-Codebase-Signature/);
    expect(webhooksPanel).toMatch(/X-Codebase-Event-Test/);
    expect(webhooksPanel).toMatch(/Endpoint registration and test-event controls are managed outside this panel today/);
  });

  it('keeps referrals affiliate-gated and composed from the launch referral cards', () => {
    const tabRoute = readFileSync(path.join(SETTINGS_DIR, '[tab]', 'page.tsx'), 'utf8');
    const nav = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsTabNav.tsx'), 'utf8');
    const client = readFileSync(path.join(SETTINGS_DIR, 'components', 'SettingsPageClient.tsx'), 'utf8');
    const referralsPanel = readFileSync(path.join(SETTINGS_DIR, 'components', 'ReferralsPanel.tsx'), 'utf8');

    expect(tabRoute).toMatch(/NEXT_PUBLIC_AFFILIATE_ENABLED/);
    expect(tabRoute).toMatch(/tab === 'referrals' && AFFILIATE_ENABLED/);
    expect(nav).toMatch(/ALL_TABS\.filter\(\(t\) => t\.value !== 'referrals'\)/);
    expect(client).toMatch(/tab === 'referrals' && process\.env\.NEXT_PUBLIC_AFFILIATE_ENABLED === 'true'/);
    expect(referralsPanel).toMatch(/ReferralCodeCard/);
    expect(referralsPanel).toMatch(/ShareCard/);
    expect(referralsPanel).toMatch(/FunnelCounters/);
    expect(referralsPanel).toMatch(/FunnelChart/);
    expect(referralsPanel).toMatch(/NetworkCard/);
    expect(referralsPanel).toMatch(/EventsCard/);
    expect(referralsPanel).toMatch(/RewardsLedger/);
    expect(referralsPanel).toMatch(/TierProgress/);
  });

  it('deep-links downloads to the dedicated api-keys settings route', () => {
    const file = path.join(ROOT_APP_DIR, 'downloads', 'page.tsx');
    const body = readFileSync(file, 'utf8');

    expect(body).toMatch(/const API_KEYS_APP_URL = '\/settings\/api-keys'/);
  });
});
