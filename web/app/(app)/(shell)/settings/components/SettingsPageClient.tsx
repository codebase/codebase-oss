'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Container,
  Drawer,
  Group,
  Loader,
  Modal,
  NumberInput,
  Progress,
  SegmentedControl,
  Select,
  Slider,
  Stack,
  Switch,
  Text,
  TextInput,
  useMantineColorScheme,
} from '@mantine/core';
import { IconCalculator, IconDownload, IconExternalLink, IconMail, IconMenu2 } from '@tabler/icons-react';
import { useBreakpoint } from '@/lib/hooks';
import { notifications } from '@mantine/notifications';
import { useQuery } from 'convex/react';
import { useSession } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '@/convex/_generated/api';
import { isDevSettingsBypassEnabled } from '@/lib/devSettingsBypass';
import { getBackendAuthToken } from '@/lib/backendAuth';
import { CONTACT_EMAIL, contactMailto } from '@/lib/publicUrls';
import { getBackendHttpBase } from '@/lib/backend';
import { trpc } from '@/lib/trpc';
import { BUILD_LIMITS_URL } from '@/lib/publicUrls';
import { GradientText } from '@/components/effects';
import { readQaUserId, settingsSeedIdentity } from './settingsSeed';
import { pricingTokens } from './tokens';
import {
  CREDITS_PER_AUTO_BUILD,
  DEFAULT_TEAMS_TIER,
  DEFAULT_TIERS,
  approxBuilds,
} from '@/app/(app)/pricing/_lib/config';
import { creditsPerBuild } from '@/app/(app)/pricing/_lib/creditsPerBuild';
import { DEFAULT_THEMES } from '@/lib/designSystems/themeData';
import { applyDesignSystem, getPersistedDesignSystem } from '@/lib/applyDesignSystem';

const SETTINGS_DOCS = {
  billing: '/docs',
  referrals: '/docs',
  privacy: '/docs',
} as const;

const DESIGN_SYSTEM_OPTIONS = DEFAULT_THEMES.map((t) => ({
  value: t.id,
  label: t.name,
  description: t.description,
}));
import { SettingsSaveStatus } from './SettingsSaveStatus';
import { SettingsSection } from './SettingsSection';
import { BillingDashboard } from './BillingDashboard';
import { CreditTopup } from './CreditTopup';
import { SettingsTabNav } from './SettingsTabNav';
import { ReferralsPanel } from './ReferralsPanel';
import { InvitesPanel } from './InvitesPanel';
import { LanguageSelector } from './LanguageSelector';
import { ApiKeysPanel } from './ApiKeysPanel';
import { CredentialsPanel } from './CredentialsPanel';
import { DomainsPanel } from './DomainsPanel';
import { UsageOperationsPanel } from './UsageOperationsPanel';
import { WebhooksPanel } from './WebhooksPanel';
import { NotificationPreferencesPanel, type NotificationPreferenceKey } from './NotificationPreferencesPanel';
import { TeamSettingsPanel } from './TeamSettingsPanel';
import { PrivacyPanel } from './PrivacyPanel';

type TabKey = 'profile' | 'development' | 'billing' | 'security' | 'invites' | 'team' | 'usage' | 'notifications' | 'privacy' | 'api-keys' | 'credentials' | 'webhooks' | 'domains' | 'referrals' | 'legal';
type ThemeValue = 'light' | 'dark' | 'system';
type ChatPositionValue = 'left' | 'right';

type AccountSettingsPayload = ReturnType<typeof useQuery<typeof api.accountSettings.get>>;

type PreferencesState = {
  theme: ThemeValue;
  language: string;
  chatPosition: ChatPositionValue;
  rtl: boolean;
  sidebarCollapsed: boolean;
  editorFont: string;
  editorFontSize: number;
  defaultModel: string;
  fallbackModel: string;
  autoSelectCheapest: boolean;
  preferOpenWeight: boolean;
  showModelCost: boolean;
  showThinkingTokens: boolean;
  notifyDeploySuccess: boolean;
  notifyDeployFailure: boolean;
  notifyDomainStatus: boolean;
  notifyInvoiceFailures: boolean;
  notifySecurityAlerts: boolean;
  notifyIncidentEmails: boolean;
};

const DEV_BYPASS_SETTINGS = {
  user: {
    externalId: 'dev-settings-bypass',
    name: 'Development User',
    email: 'dev@localhost',
    avatarUrl: '',
    walletAddress: '',
    createdAt: 0,
  },
  preferences: {
    theme: 'dark',
    language: 'en',
    chatPosition: 'left',
    rtl: false,
    sidebarCollapsed: false,
    editorFont: 'JetBrains Mono',
    editorFontSize: 14,
    defaultModel: 'd4f',
    fallbackModel: 'MiniMax-M3',
    autoSelectCheapest: false,
    preferOpenWeight: true,
    showModelCost: true,
    showThinkingTokens: false,
    notifyDeploySuccess: true,
    notifyDeployFailure: true,
    notifyDomainStatus: true,
    notifyInvoiceFailures: true,
    notifySecurityAlerts: true,
    notifyIncidentEmails: true,
  },
  billing: {
    planId: 'dev',
    planName: 'Development Preview',
    priceCents: 0,
    monthlyCredits: 0,
    planCredits: 0,
    creditsRemaining: 0,
    periodStart: null,
    periodEnd: null,
    hasStripeSubscription: false,
    billingStatus: 'active' as const,
  },
  security: {
    authMethod: 'dev-bypass',
    providerLabel: 'Development bypass',
    walletAddress: '',
  },
} satisfies NonNullable<AccountSettingsPayload>;

const FALLBACK_MODEL_OPTIONS = [
  { value: 'd4f', label: 'Codebase Auto' },
  { value: 'MiniMax-M3', label: 'MiniMax M3' },
  { value: 'glm-5.2', label: 'GLM 5.2' },
  { value: 'kimi-k3', label: 'Kimi K3' },
  { value: 'mimo-v2.5-pro', label: 'MiMo V2.5 Pro' },
];

const PLAN_TIERS = [
  { id: 'free', name: 'Free', price: '$0', priceUnit: '/mo', features: ['1,000 credits a month', 'Community support'] },
  { id: 'starter', name: 'Indie', price: '$12', priceUnit: '/mo', features: ['2,000 credits a month', 'Email support', 'Priority queue'] },
  { id: 'builder', name: 'Builder', price: '$25', priceUnit: '/mo', features: ['8,000 credits a month', 'Email support', 'Priority queue', 'Deploy history'] },
  { id: 'pro', name: 'Pro', price: '$49', priceUnit: '/mo', features: ['25,000 credits a month', 'Priority support', 'Priority queue', 'Deploy history', 'Custom domains'] },
  { id: 'enterprise', name: 'Enterprise', price: 'Pay-as-you-Grow', priceUnit: '', features: ['Custom credit volume', 'Priority support', 'Dedicated account manager', 'Custom domains', 'SLA guarantee', 'SSO / SAML', 'Audit logs'] },
];

const FONT_OPTIONS = [
  { value: 'JetBrains Mono', label: 'JetBrains Mono' },
  { value: 'Fira Code', label: 'Fira Code' },
  { value: 'IBM Plex Mono', label: 'IBM Plex Mono' },
  { value: 'System UI', label: 'System UI' },
];

export function SettingsPageClient({ tab }: { tab: TabKey }) {
  const t = useTranslations('settings');
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const { data: session, status } = useSession();
  const sessionProvider = (session?.user as Record<string, unknown> | undefined)?.provider;
  const allowDevBypass = isDevSettingsBypassEnabled();
  const isDevBypassSession = allowDevBypass && status === 'unauthenticated';

  // QA session — middleware persists validation via the codebase-qa-user
  // cookie (non-httpOnly, just the tester id) once a valid ?token= lands,
  // so internal navigation keeps the bypass even after the URL strips the
  // token. QA_TOKEN itself is a server secret and stays httpOnly.
  const searchParams = useSearchParams();
  const urlToken = searchParams?.get('token') ?? null;

  // Return from a credit top-up Checkout (?topup=success|cancelled). The grant
  // happens on the verified webhook, so success may land a beat before the
  // balance updates — phrase it accordingly.
  useEffect(() => {
    const topup = searchParams?.get('topup');
    if (topup === 'success') {
      notifications.show({ color: 'green', title: '🎉 Credits added', message: 'Your top-up went through — your new balance updates in a moment. Head back to the workspace and keep building.', autoClose: 6000 });
    } else if (topup === 'cancelled') {
      notifications.show({ color: 'yellow', title: 'Top-up cancelled', message: 'No charge was made.' });
    }
  }, [searchParams]);
  // document.cookie is read after mount: reading it during render gave the
  // server (no cookie) and client (cookie) different trees on hydration.
  const [qaUserId, setQaUserId] = useState<string | null>(null);
  useEffect(() => {
    setQaUserId(readQaUserId(document.cookie, urlToken));
  }, [urlToken]);
  const isQaBypassSession = !!qaUserId && status === 'unauthenticated';

  const isBypassSession = isDevBypassSession || isQaBypassSession;
  const externalId = session?.user?.id || session?.user?.email || '';
  const settings = useQuery(api.accountSettings.get, externalId ? { externalId } : 'skip') as AccountSettingsPayload;
  const modelPricingList = useQuery(api.modelPricing.list, {});
  const { data: modelCatalog } = trpc.models.list.useQuery({ all: true }, {
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

  // updateProfile + updatePreferences are now backend HTTP endpoints
  // because the Convex mutations they target are internalMutation — the
  // backend verifies the NextAuth session before passing externalId
  // through, so the frontend cannot forge a write against another
  // user's row. Same call signature as the prior useMutation hooks.
  const updateProfile = async (args: { externalId?: string; name: string; avatarUrl?: string; walletAddress?: string }) => {
    const { externalId: _ignore, ...payload } = args;
    const base = getBackendHttpBase();
    const resp = await fetch(`${base}/api/settings/profile`, { credentials: 'include',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) throw new Error(await resp.text().catch(() => `profile update failed (${resp.status})`));
  };

  const updatePreferences = async (args: Record<string, unknown>) => {
    const { externalId: _ignore, ...rest } = args as Record<string, unknown>;
    const base = getBackendHttpBase();
    const resp = await fetch(`${base}/api/settings/preferences`, { credentials: 'include',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rest),
    });
    if (!resp.ok) throw new Error(await resp.text().catch(() => `preferences update failed (${resp.status})`));
  };
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);
  const [activeDesignSystem, setActiveDesignSystem] = useState(() => getPersistedDesignSystem());
  // Settings uses compact padding on anything below the lg desktop breakpoint.
  // Original was (max-width: 62em) = < 992px; widened to < 1200px so iPad-landscape
  // also gets compact spacing, and respects the force-desktop-view override.
  const { isDesktop, isMobile } = useBreakpoint();
  const isCompact = !isDesktop;
  const [navDrawerOpen, setNavDrawerOpen] = useState(false);
  const bypassSettings = useMemo(() => {
    if (!isBypassSession) return null;
    if (isQaBypassSession && qaUserId) {
      return {
        ...DEV_BYPASS_SETTINGS,
        user: {
          ...DEV_BYPASS_SETTINGS.user,
          externalId: `qa-${qaUserId}`,
          name: `QA: ${qaUserId}`,
          email: `qa+${qaUserId}@codebase.design`,
        },
      };
    }
    return DEV_BYPASS_SETTINGS;
  }, [isBypassSession, isQaBypassSession, qaUserId]);
  const effectiveSettings = settings ?? bypassSettings;

  // Preferences must use the same curated catalog as the workspace picker.
  // The pricing table intentionally includes retired IDs for old usage rows.
  const modelOptions = useMemo(() => {
    const grouped = modelCatalog?.groupedModels ?? [];
    const options = grouped.flatMap((group) => group.items);
    return options.length > 0 ? options : FALLBACK_MODEL_OPTIONS;
  }, [modelCatalog]);

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [profile, setProfile] = useState({ name: '', avatarUrl: '' });
  const [profileError, setProfileError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<PreferencesState>({
    theme: 'dark',
    language: 'en',
    chatPosition: 'left',
    rtl: false,
    sidebarCollapsed: false,
    editorFont: 'JetBrains Mono',
    editorFontSize: 14,
    defaultModel: 'd4f',
    fallbackModel: 'MiniMax-M3',
    autoSelectCheapest: false,
    preferOpenWeight: true,
    showModelCost: true,
    showThinkingTokens: false,
    notifyDeploySuccess: true,
    notifyDeployFailure: true,
    notifyDomainStatus: true,
    notifyInvoiceFailures: true,
    notifySecurityAlerts: true,
    notifyIncidentEmails: true,
  });

  // Seed the form once per signed-in identity. The anonymous-defaults payload
  // (Convex auth still resolving) and later payload changes such as a credit
  // balance update must not overwrite the form.
  const seededForRef = useRef<string | null>(null);
  // Auto-save runs only after the user edits a preference, never for a seed.
  const prefsEditedRef = useRef(false);
  const editPrefs = useCallback((update: (current: PreferencesState) => PreferencesState) => {
    prefsEditedRef.current = true;
    setPrefs(update);
  }, []);

  useEffect(() => {
    const seedFor = settingsSeedIdentity(effectiveSettings, seededForRef.current);
    if (!seedFor || !effectiveSettings) return;
    seededForRef.current = seedFor;
    prefsEditedRef.current = false;
    setProfile({
      name: effectiveSettings.user.name || '',
      avatarUrl: effectiveSettings.user.avatarUrl || '',
    });
    setPrefs({
      theme: effectiveSettings.preferences.theme,
      language: effectiveSettings.preferences.language,
      chatPosition: effectiveSettings.preferences.chatPosition,
      rtl: effectiveSettings.preferences.rtl,
      sidebarCollapsed: effectiveSettings.preferences.sidebarCollapsed,
      editorFont: effectiveSettings.preferences.editorFont,
      editorFontSize: effectiveSettings.preferences.editorFontSize,
      defaultModel: effectiveSettings.preferences.defaultModel,
      fallbackModel: effectiveSettings.preferences.fallbackModel,
      autoSelectCheapest: effectiveSettings.preferences.autoSelectCheapest,
      preferOpenWeight: effectiveSettings.preferences.preferOpenWeight,
      showModelCost: effectiveSettings.preferences.showModelCost,
      showThinkingTokens: effectiveSettings.preferences.showThinkingTokens,
      notifyDeploySuccess: effectiveSettings.preferences.notifyDeploySuccess ?? true,
      notifyDeployFailure: effectiveSettings.preferences.notifyDeployFailure ?? true,
      notifyDomainStatus: effectiveSettings.preferences.notifyDomainStatus ?? true,
      notifyInvoiceFailures: effectiveSettings.preferences.notifyInvoiceFailures ?? true,
      notifySecurityAlerts: effectiveSettings.preferences.notifySecurityAlerts ?? true,
      notifyIncidentEmails: effectiveSettings.preferences.notifyIncidentEmails ?? true,
    });
  }, [effectiveSettings]);

  const hasLoaded = (!!effectiveSettings && status === 'authenticated') || isBypassSession;

  const billingSummary = useMemo(() => {
    if (!effectiveSettings) return null;
    return [
      { label: 'Plan', value: effectiveSettings.billing.planName },
      { label: 'Credits', value: effectiveSettings.billing.creditsRemaining.toLocaleString() },
      { label: 'About', value: `${Math.floor(Math.max(0, effectiveSettings.billing.creditsRemaining) / 140).toLocaleString()} builds` },
    ];
  }, [effectiveSettings]);
  const paidFeatureState = useMemo(() => {
    const billing = effectiveSettings?.billing;
    const planId = billing?.planId ?? 'free';
    const active = billing?.billingStatus === 'active';
    const paidPlan = Boolean(billing && billing.planId !== 'free');
    return {
      allowed: isBypassSession || (active && paidPlan),
      planId,
      billingStatus: billing?.billingStatus ?? 'active',
      reason: active
        ? 'Upgrade to a paid plan to unlock custom domains, deploy targets, and higher build/model quotas.'
        : 'Resolve your billing status to unlock custom domains, deploy targets, and higher build/model quotas.',
    };
  }, [effectiveSettings, isBypassSession]);

  const [billingLoading, setBillingLoading] = useState(false);
  const [planCompareOpen, setPlanCompareOpen] = useState(false);
  const [forecastOpen, setForecastOpen] = useState(false);
  const [forecastBuilds, setForecastBuilds] = useState(3);
  const [forecastModel, setForecastModel] = useState<'cheap' | 'any'>('any');
  // Mirrors the /pricing and /checkout default. Annual stays available as an
  // explicit value choice rather than being pre-selected as an upsell.
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');

  const handleBillingCheckout = async (planId: string, cycle: 'monthly' | 'annual' = billingCycle) => {
    if (!externalId) return;
    setBillingLoading(true);
    try {
      const token = await getBackendAuthToken();
      const res = await fetch(`${getBackendHttpBase()}/billing/checkout`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          userId: externalId,
          planId,
          email: session?.user?.email,
          billingCycle: cycle,
        }),
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        notifications.show({ color: 'red', title: 'Checkout failed', message: data.error || 'Unable to start checkout' });
      }
    } catch {
      notifications.show({ color: 'red', title: 'Checkout failed', message: 'Could not reach billing service' });
    } finally {
      setBillingLoading(false);
    }
  };

  const handleBillingPortal = async () => {
    if (!externalId) return;
    setBillingLoading(true);
    try {
      const token = await getBackendAuthToken();
      const res = await fetch(`${getBackendHttpBase()}/billing/portal`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ userId: externalId }),
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        notifications.show({ color: 'red', title: 'Portal unavailable', message: data.error || 'Unable to open billing portal' });
      }
    } catch {
      notifications.show({ color: 'red', title: 'Portal unavailable', message: 'Could not reach billing service' });
    } finally {
      setBillingLoading(false);
    }
  };

  // All models from live pricing, grouped by provider for the pricing table
  const modelsByProvider = useMemo(() => {
    if (!modelPricingList || modelPricingList.length === 0) return [];
    const groups = new Map<string, Array<typeof modelPricingList[number]>>();
    for (const m of modelPricingList) {
      const provider = m.provider.charAt(0).toUpperCase() + m.provider.slice(1);
      const list = groups.get(provider) ?? [];
      list.push(m);
      groups.set(provider, list);
    }
    return Array.from(groups.entries())
      .map(([provider, models]) => ({
        provider,
        models: models.sort((a, b) => a.inputCostPerMtok - b.inputCostPerMtok),
      }))
      .sort((a, b) => a.provider.localeCompare(b.provider));
  }, [modelPricingList]);

  const connectedProviders = useMemo(() => {
    const providers: string[] = [];
    if (typeof sessionProvider === 'string' && sessionProvider.trim()) {
      providers.push(sessionProvider);
    }
    if (effectiveSettings?.user.walletAddress) {
      providers.push('wallet');
    }
    if (providers.length === 0 && effectiveSettings?.security.providerLabel) {
      providers.push(effectiveSettings.security.providerLabel);
    }
    return Array.from(new Set(providers));
  }, [effectiveSettings, sessionProvider]);

  const inputStyles = {
    input: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#fff',
      border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.1)'}`,
      color: isDark ? '#f3f3f3' : '#111',
      borderRadius: 8,
      transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
      '&:focus': {
        borderColor: isDark ? 'rgba(59,130,246,0.5)' : 'rgba(59,130,246,0.4)',
        boxShadow: `0 0 0 2px ${isDark ? 'rgba(59,130,246,0.15)' : 'rgba(59,130,246,0.1)'}`,
      },
    },
    label: {
      fontSize: 13,
      fontWeight: 500,
      marginBottom: 6,
      color: isDark ? '#c8c8c8' : '#333',
    },
  };

  const shellBorder = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
  const mutedSurface = isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)';
  const statSurface = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)';
  const isProfileValid = profile.name.trim().length > 0;

  const validateAvatarUrl = (value: string): string | null => {
    const trimmed = value.trim();
    if (!trimmed) return null;

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return t('profile.errors.avatarProtocol');
      }
      return null;
    } catch {
      return t('profile.errors.avatarInvalid');
    }
  };

  const downloadLegalDoc = (docType: 'terms-of-service' | 'privacy-policy') => {
    // Fallback: scrape all LegalBlock text in the matching section
    const title = docType === 'terms-of-service' ? 'Codebase — Terms of Service' : 'Codebase — Privacy Policy';
    const sectionEls = document.querySelectorAll(`[data-legal-section="${docType}"] [data-legal-block]`);
    const lines = [`${title}\nEffective: April 1, 2026\n${'='.repeat(60)}\n`];
    sectionEls.forEach((block) => {
      const heading = block.querySelector('[data-legal-heading]')?.textContent || '';
      const body = block.querySelector('[data-legal-body]')?.textContent || '';
      lines.push(`${heading}\n${body}\n`);
    });
    const text = lines.join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${docType}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const emailLegalDoc = (docType: 'terms-of-service' | 'privacy-policy', email?: string) => {
    const title = docType === 'terms-of-service' ? 'Codebase Terms of Service' : 'Codebase Privacy Policy';
    const subject = encodeURIComponent(title);
    const body = encodeURIComponent(`Please find the ${title} at: ${window.location.origin}/settings/legal\n\nFor a copy, use the Download button on the Legal tab in Settings.`);
    const mailto = `mailto:${email || ''}?subject=${subject}&body=${body}`;
    window.open(mailto);
  };

  const handleProfileSave = async () => {
    if (isBypassSession) {
      const title = isQaBypassSession ? 'QA preview mode' : 'Dev bypass mode';
      notifications.show({ title, message: 'Settings edits are disabled without a signed-in account.', color: 'yellow' });
      return;
    }
    if (!externalId) return;
    const avatarError = validateAvatarUrl(profile.avatarUrl);
    if (!profile.name.trim()) {
      setProfileError(t('profile.errors.displayNameRequired'));
      setSaveState('error');
      return;
    }
    if (avatarError) {
      setProfileError(avatarError);
      setSaveState('error');
      return;
    }
    setProfileError(null);
    setSaveState('saving');
    try {
      await updateProfile({
        externalId,
        name: profile.name.trim(),
        avatarUrl: profile.avatarUrl.trim() || undefined,
      });
      setSaveState('saved');
      notifications.show({ title: t('profile.notifications.savedTitle'), message: t('profile.notifications.savedMessage'), color: 'green' });
    } catch (error) {
      setSaveState('error');
      notifications.show({ title: t('profile.notifications.saveFailedTitle'), message: error instanceof Error ? error.message : t('profile.notifications.saveFailedMessage'), color: 'red' });
    }
  };

  // Auto-save preferences after a user edit (debounced 600ms)
  useEffect(() => {
    if (!prefsEditedRef.current || isBypassSession || !externalId) return;
    const timeout = window.setTimeout(async () => {
      setSaveState('saving');
      try {
        await updatePreferences({ externalId, ...prefs });
        if (prefs.theme === 'light' || prefs.theme === 'dark') {
          setColorScheme(prefs.theme);
        } else {
          setColorScheme('auto');
        }
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 600);
    return () => window.clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs]);

  useEffect(() => {
    if (saveState !== 'saved') return;
    const timeout = window.setTimeout(() => setSaveState('idle'), 1800);
    return () => window.clearTimeout(timeout);
  }, [saveState]);

  if (status === 'loading' || (status === 'authenticated' && !effectiveSettings)) {
    return (
      <Box style={{ minHeight: '100vh', backgroundColor: isDark ? '#060010' : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Stack align="center" gap={16}>
          <Loader size="xs" color={tokens.accent} />
          <Text size="xs" c={tokens.textMuted} style={{ letterSpacing: '0.04em' }}>
            {t('status.loadingAccountSettings')}
          </Text>
        </Stack>
      </Box>
    );
  }

  if ((!isBypassSession && status !== 'authenticated') || !hasLoaded || !effectiveSettings) {
    return (
      <Box style={{ minHeight: '100vh', backgroundColor: isDark ? '#060010' : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Alert color="red" title={t('status.authRequiredTitle')} maw={420}>
          {t('status.authRequiredBody')}
        </Alert>
      </Box>
    );
  }

  const TAB_META: Record<TabKey, { title: string; description: string }> = {
    profile: { title: t('tabs.profile.title'), description: t('tabs.profile.pageDescription') },
    development: { title: t('tabs.development.title'), description: t('tabs.development.pageDescription') },
    billing: { title: t('tabs.billing.title'), description: t('tabs.billing.pageDescription') },
    security: { title: t('tabs.security.title'), description: t('tabs.security.pageDescription') },
    invites: { title: t('tabs.invites.title'), description: t('tabs.invites.pageDescription') },
    team: { title: t('tabs.team.title'), description: t('tabs.team.pageDescription') },
    usage: { title: t('tabs.usage.title'), description: t('tabs.usage.pageDescription') },
    notifications: { title: t('tabs.notifications.title'), description: t('tabs.notifications.pageDescription') },
    privacy: { title: t('tabs.privacy.title'), description: t('tabs.privacy.pageDescription') },
    domains: { title: t('tabs.domains.title'), description: t('tabs.domains.pageDescription') },
    'api-keys': { title: t('tabs.api-keys.title'), description: t('tabs.api-keys.pageDescription') },
    credentials: { title: t('tabs.credentials.title'), description: t('tabs.credentials.pageDescription') },
    webhooks: { title: t('tabs.webhooks.title'), description: t('tabs.webhooks.pageDescription') },
    referrals: { title: t('tabs.referrals.title'), description: t('tabs.referrals.pageDescription') },
    legal: { title: t('tabs.legal.title'), description: t('tabs.legal.pageDescription') },
  };

  const meta = TAB_META[tab];

  const navPane = (showHeading: boolean) => (
    <SettingsTabNav
      activeTab={tab}
      onNavigate={() => setNavDrawerOpen(false)}
      showHeading={showHeading}
    />
  );

  return (
    <Box
      style={{
        height: 'calc(100vh - 42px)',
        display: 'flex',
        backgroundColor: isDark ? '#060010' : '#fff',
      }}
    >
      {/* Settings sub-menu — desktop/tablet only */}
      {!isMobile && (
        <Box
          style={{
            width: 240,
            flexShrink: 0,
            borderRight: `1px solid ${isDark ? '#1a1a1a' : '#e5e5e5'}`,
            backgroundColor: isDark ? '#050505' : '#f7f8fa',
            padding: '20px 10px',
            overflowY: 'auto',
          }}
        >
          {navPane(true)}
        </Box>
      )}

      {/* Mobile sub-menu drawer */}
      {isMobile && (
        <Drawer
          opened={navDrawerOpen}
          onClose={() => setNavDrawerOpen(false)}
          title={tCommon('settings')}
          size="80%"
          padding="md"
          styles={{
            content: { backgroundColor: isDark ? '#050505' : '#fff' },
            header: { backgroundColor: isDark ? '#050505' : '#fff' },
          }}
        >
          {navPane(false)}
        </Drawer>
      )}

      <Box style={{ flex: 1, overflowY: 'auto', minWidth: 0 }}>
      <Container size="lg" py={isCompact ? 28 : 44}>
        <Stack gap={isCompact ? 24 : 40}>
          <Group gap={10} align="flex-start" wrap="nowrap">
            {isMobile && (
              <ActionIcon
                variant="subtle"
                color="gray"
                size="lg"
                onClick={() => setNavDrawerOpen(true)}
                aria-label={tCommon('settings')}
              >
                <IconMenu2 size={18} />
              </ActionIcon>
            )}
            <Stack gap={6} style={{ minWidth: 0 }}>
              <GradientText colors={[...tokens.gradientText]} animationSpeed={4}>
                <Text component="span" size="1.75rem" fw={800} style={{ letterSpacing: '-0.01em' }}>
                  {meta.title}
                </Text>
              </GradientText>
              <Text size="sm" c="dimmed" maw={520} style={{ lineHeight: 1.6 }}>
                {meta.description}
              </Text>
              <SettingsSaveStatus state={saveState} />
            </Stack>
          </Group>

          {/* Dev bypass indicated by red account icon — no banner needed */}
              {tab === 'profile' ? (
                <>
                <SettingsSection
                  title={t('profile.accountInformation.title')}
                  description={t('profile.accountInformation.description')}
                >
                  <Stack gap="md">
                    {/* Avatar preview + name row */}
                    <Group align="flex-start" gap="lg">
                      <Box
                        style={{
                          width: 64, height: 64, borderRadius: 32, flexShrink: 0,
                          border: `2px solid ${shellBorder}`,
                          overflow: 'hidden',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          backgroundColor: isDark ? 'rgba(59,130,246,0.15)' : 'rgba(59,130,246,0.08)',
                        }}
                      >
                        {profile.avatarUrl && !validateAvatarUrl(profile.avatarUrl) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={profile.avatarUrl}
                            alt={profile.name || 'Avatar'}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            onError={(e) => {
                              // Hide broken image, reveal the initial letter behind it
                              (e.target as HTMLImageElement).style.display = 'none';
                              const sibling = (e.target as HTMLElement).nextElementSibling;
                              if (sibling) (sibling as HTMLElement).style.display = '';
                            }}
                          />
                        ) : null}
                        <Text
                          size="xl" fw={700} c={isDark ? '#60a5fa' : '#3b82f6'}
                          style={profile.avatarUrl && !validateAvatarUrl(profile.avatarUrl) ? { display: 'none' } : undefined}
                        >
                          {(profile.name || effectiveSettings.user.email || '?').charAt(0).toUpperCase()}
                        </Text>
                      </Box>
                      <Stack gap={4} style={{ flex: 1 }}>
                        <Text size="lg" fw={700}>{effectiveSettings.user.name || t('profile.accountInformation.unnamedAccount')}</Text>
                        <Text size="xs" c="dimmed">{effectiveSettings.user.email || t('profile.accountInformation.noEmail')}</Text>
                        <Text size="xs" c="dimmed" style={{ opacity: 0.5 }}>
                          {effectiveSettings.user.createdAt
                            ? t('profile.accountInformation.memberSince', {
                              date: new Date(effectiveSettings.user.createdAt).toLocaleDateString(locale, { month: 'long', year: 'numeric' }),
                            })
                            : t('profile.accountInformation.developmentPreview')}
                        </Text>
                      </Stack>
                    </Group>

                    <Group grow>
                      <TextInput
                        label={t('profile.fields.displayName')}
                        value={profile.name}
                        error={!profile.name.trim() ? t('profile.errors.displayNameRequired') : undefined}
                        onChange={(event) => {
                          setProfile((current) => ({ ...current, name: event.currentTarget.value }));
                          setProfileError(null);
                          setSaveState('idle');
                        }}
                        styles={inputStyles}
                      />
                      <TextInput
                        label={t('profile.fields.email')}
                        value={effectiveSettings.user.email}
                        readOnly
                        styles={inputStyles}
                      />
                    </Group>
                    <TextInput
                      label={t('profile.fields.avatarUrl')}
                      value={profile.avatarUrl}
                      error={profileError ?? validateAvatarUrl(profile.avatarUrl) ?? undefined}
                      onChange={(event) => {
                        setProfile((current) => ({ ...current, avatarUrl: event.currentTarget.value }));
                        setProfileError(null);
                        setSaveState('idle');
                      }}
                      placeholder="https://example.com/avatar.png"
                      styles={inputStyles}
                    />
                    <Group grow>
                      <TextInput label={t('profile.fields.accountId')} value={effectiveSettings.user.externalId} readOnly styles={inputStyles} />
                    </Group>
                    <Group justify="flex-start">
                      <Button onClick={handleProfileSave} disabled={isBypassSession || !isProfileValid || !!validateAvatarUrl(profile.avatarUrl)}>
                        {t('profile.actions.saveProfile')}
                      </Button>
                    </Group>
                  </Stack>
                </SettingsSection>
                <SettingsSection
                  title={t('language.title')}
                  description={t('language.description')}
                >
                  <LanguageSelector />
                </SettingsSection>
                </>
              ) : null}

              {tab === 'development' ? (
                <>
                  <SettingsSection
                    title="Appearance"
                    description="Persist the cross-workspace defaults that currently live in scattered UI controls."
                  >
                    <Stack gap="md">
                      <Group grow>
                        <Select
                          label="Theme"
                          data={[
                            { value: 'dark', label: 'Dark' },
                            { value: 'light', label: 'Light' },
                            { value: 'system', label: 'System' },
                          ]}
                          value={prefs.theme}
                          onChange={(value) => {
                            if (!value) return;
                            const tv = value as ThemeValue;
                            editPrefs((current) => ({ ...current, theme: tv }));
                            setColorScheme(tv === 'system' ? 'auto' : tv);
                            // Re-apply design system tokens for the new color scheme
                            applyDesignSystem(activeDesignSystem, tv === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : tv);
                            setSaveState('idle');
                          }}
                          styles={inputStyles}
                        />
                        <Select
                          label="Design system"
                          description="Visual preset — colors, fonts, and radii"
                          data={DESIGN_SYSTEM_OPTIONS}
                          value={activeDesignSystem}
                          onChange={(value) => {
                            if (!value) return;
                            setActiveDesignSystem(value);
                            const scheme = colorScheme === 'auto' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : (colorScheme as 'light' | 'dark');
                            applyDesignSystem(value, scheme);
                            setSaveState('idle');
                          }}
                          styles={inputStyles}
                        />
                      </Group>
                      <Group grow>
                        <Select
                          label="Language"
                          data={[
                            { value: 'en', label: 'English' },
                            { value: 'es', label: 'Español' },
                            { value: 'fr', label: 'Français' },
                            { value: 'de', label: 'Deutsch' },
                            { value: 'ja', label: '日本語' },
                          ]}
                          value={prefs.language}
                          onChange={(value) => {
                            if (!value) return;
                            editPrefs((current) => ({ ...current, language: value }));
                            setSaveState('idle');
                          }}
                          styles={inputStyles}
                        />
                      </Group>
                      <Group grow>
                        <Select
                          label="Chat position"
                          data={[
                            { value: 'left', label: 'Left' },
                            { value: 'right', label: 'Right' },
                          ]}
                          value={prefs.chatPosition}
                          onChange={(value) => {
                            if (!value) return;
                            editPrefs((current) => ({ ...current, chatPosition: value as ChatPositionValue }));
                            setSaveState('idle');
                          }}
                          styles={inputStyles}
                        />
                        <Select
                          label="Editor font"
                          data={FONT_OPTIONS}
                          value={prefs.editorFont}
                          onChange={(value) => {
                            if (!value) return;
                            editPrefs((current) => ({ ...current, editorFont: value }));
                            setSaveState('idle');
                          }}
                          styles={inputStyles}
                        />
                      </Group>
                      <NumberInput
                        label="Editor font size"
                        value={prefs.editorFontSize}
                        min={10}
                        max={32}
                        clampBehavior="blur"
                        allowDecimal={false}
                        allowNegative={false}
                        onChange={(value) => {
                          const next = typeof value === 'number' && Number.isFinite(value) ? value : 14;
                          editPrefs((current) => ({ ...current, editorFontSize: next }));
                          setSaveState('idle');
                        }}
                        styles={inputStyles}
                      />
                      <Group grow>
                        <Switch
                          checked={prefs.sidebarCollapsed}
                          onChange={(event) => {
                            const checked = event.currentTarget.checked;
                            editPrefs((current) => ({ ...current, sidebarCollapsed: checked }));
                            setSaveState('idle');
                          }}
                          label="Default to collapsed sidebar"
                        />
                        <Switch
                          checked={prefs.rtl}
                          onChange={(event) => {
                            const checked = event.currentTarget.checked;
                            editPrefs((current) => ({ ...current, rtl: checked }));
                            setSaveState('idle');
                          }}
                          label="RTL mode"
                        />
                      </Group>
                    </Stack>
                  </SettingsSection>

                  <SettingsSection
                    title="Model defaults"
                    description="Choose the starting model behavior for new sessions without changing pricing or billing rules."
                  >
                    <Stack gap="md">
                      <Group grow>
                        <Select
                          label="Default model"
                          data={modelOptions}
                          value={prefs.defaultModel}
                          onChange={(value) => {
                            if (!value) return;
                            editPrefs((current) => ({ ...current, defaultModel: value }));
                            setSaveState('idle');
                          }}
                          styles={inputStyles}
                        />
                        <Select
                          label="Fallback model"
                          data={modelOptions}
                          value={prefs.fallbackModel}
                          onChange={(value) => {
                            if (!value) return;
                            editPrefs((current) => ({ ...current, fallbackModel: value }));
                            setSaveState('idle');
                          }}
                          styles={inputStyles}
                        />
                      </Group>
                      <Switch
                        checked={prefs.autoSelectCheapest}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          editPrefs((current) => ({ ...current, autoSelectCheapest: checked }));
                          setSaveState('idle');
                        }}
                        label="Auto-select cheapest available model"
                      />
                      <Switch
                        checked={prefs.preferOpenWeight}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          editPrefs((current) => ({ ...current, preferOpenWeight: checked }));
                          setSaveState('idle');
                        }}
                        label="Prefer open-weight models"
                      />
                      <Switch
                        checked={prefs.showModelCost}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          editPrefs((current) => ({ ...current, showModelCost: checked }));
                          setSaveState('idle');
                        }}
                        label="Show model cost in workspace"
                      />
                      <Switch
                        checked={prefs.showThinkingTokens}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          editPrefs((current) => ({ ...current, showThinkingTokens: checked }));
                          setSaveState('idle');
                        }}
                        label="Show thinking-token details"
                      />
                      <SettingsSaveStatus state={saveState} />
                    </Stack>
                  </SettingsSection>
                </>
              ) : null}

              {tab === 'billing' ? (
                <>
                  {effectiveSettings.billing.billingStatus === 'past_due' && (
                    <Alert color="orange" title="Payment past due" mb="md">
                      Your last payment failed. Stripe will retry automatically.
                      Please update your payment method to avoid service interruption.
                    </Alert>
                  )}
                  {effectiveSettings.billing.billingStatus === 'paused' && (
                    <Alert color="yellow" title="Subscription paused" mb="md">
                      Your subscription is paused. Resume it from the billing portal to restore your plan.
                    </Alert>
                  )}
                  <SettingsSection
                    title="Current plan"
                    description="Live plan and credit state from the billing system."
                  >
                    <Group justify="space-between" mb="md" gap="sm" wrap="wrap">
                      <Text size="xs" c="dimmed">
                        Billing docs explain plans, invoices, dunning, and portal recovery.
                      </Text>
                      <Button
                        component="a"
                        href={SETTINGS_DOCS.billing}
                        target="_blank"
                        rel="noreferrer"
                        size="xs"
                        variant="subtle"
                        leftSection={<IconExternalLink size={14} />}
                      >
                        Billing docs
                      </Button>
                      <Button
                        component="a"
                        href={BUILD_LIMITS_URL}
                        size="xs"
                        variant="subtle"
                        leftSection={<IconExternalLink size={14} />}
                      >
                        Build limits
                      </Button>
                    </Group>
                    <Group grow align="stretch">
                      {billingSummary?.map((item) => (
                        <Box
                          key={item.label}
                          style={{
                            padding: '14px 16px',
                            borderRadius: 10,
                            border: `1px solid ${shellBorder}`,
                            backgroundColor: statSurface,
                          }}
                        >
                          <Text size="xs" c="dimmed">{item.label}</Text>
                          <Text size="lg" fw={800} mt={4}>{item.value}</Text>
                        </Box>
                      ))}
                    </Group>
                    <Text size="sm" c="dimmed" mt="md">
                      {effectiveSettings.billing.periodEnd
                        ? `Billing period ends ${new Date(effectiveSettings.billing.periodEnd).toLocaleDateString()}.`
                        : 'Billing period metadata is not yet available for this account.'}
                    </Text>
                    <Group mt="md">
                      <Button
                        variant="light"
                        onClick={() => setPlanCompareOpen((v) => !v)}
                      >
                        {planCompareOpen ? 'Hide plans' : 'Compare plans'}
                      </Button>
                      <Button
                        variant="light"
                        color="teal"
                        leftSection={<IconCalculator size={16} />}
                        onClick={() => setForecastOpen(true)}
                      >
                        30-day forecast
                      </Button>
                      {effectiveSettings.billing.hasStripeSubscription ? (
                        <Button
                          onClick={handleBillingPortal}
                          loading={billingLoading}
                          variant="outline"
                        >
                          Manage billing
                        </Button>
                      ) : null}
                    </Group>
                    {planCompareOpen && (
                      <Box mt="lg">
                        <Group justify="space-between" align="center" mb="sm" wrap="wrap">
                          <Text size="xs" c="dimmed" tt="uppercase" style={{ letterSpacing: '0.08em' }}>
                            Billing cycle
                          </Text>
                          <Group gap={8} align="center">
                            <SegmentedControl
                              size="xs"
                              value={billingCycle}
                              onChange={(val) => setBillingCycle(val as 'monthly' | 'annual')}
                              data={[
                                { value: 'monthly', label: 'Monthly' },
                                { value: 'annual', label: 'Annual' },
                              ]}
                            />
                            {billingCycle === 'annual' && (
                              <Badge color="blue" variant="light" size="sm">
                                Save 25% + 20% more credits
                              </Badge>
                            )}
                          </Group>
                        </Group>
                        <Group grow align="stretch" gap="sm">
                          {PLAN_TIERS.map((plan) => {
                            // Dev bypass maps to enterprise tier
                            const currentPlanId = effectiveSettings.billing.planId === 'dev' ? 'enterprise' : effectiveSettings.billing.planId;
                            const isCurrent = plan.id === currentPlanId;
                            const currentIdx = PLAN_TIERS.findIndex((p) => p.id === currentPlanId);
                            const planIdx = PLAN_TIERS.findIndex((p) => p.id === plan.id);
                            const isUpgrade = planIdx > currentIdx;
                            return (
                              <Box
                                key={plan.id}
                                style={{
                                  padding: '16px',
                                  borderRadius: 10,
                                  border: `1px solid ${isCurrent ? (isDark ? 'rgba(96,165,250,0.4)' : 'rgba(59,130,246,0.4)') : shellBorder}`,
                                  backgroundColor: isCurrent ? (isDark ? 'rgba(96,165,250,0.06)' : 'rgba(59,130,246,0.04)') : statSurface,
                                  display: 'flex',
                                  flexDirection: 'column' as const,
                                  gap: 10,
                                }}
                              >
                                <Text size="md" fw={700}>{plan.name}</Text>
                                <Text size="xl" fw={800}>{plan.price}{plan.priceUnit && <Text span size="sm" c="dimmed" fw={400}>{plan.priceUnit}</Text>}</Text>
                                <Stack gap={6} mt={4} style={{ flex: 1 }}>
                                  {plan.features.map((f) => (
                                    <Text key={f} size="xs" c="dimmed">• {f}</Text>
                                  ))}
                                </Stack>
                                {isCurrent ? (
                                  <Badge variant="light" color="blue" size="lg" fullWidth mt={4} style={{ textTransform: 'none' }}>Your current plan</Badge>
                                ) : isUpgrade ? (
                                  plan.id === 'enterprise' ? (
                                    <Button variant="light" size="xs" fullWidth mt={4} component="a" href={contactMailto('Codebase sales')}>Contact sales</Button>
                                  ) : (
                                    <Button size="xs" fullWidth mt={4} loading={billingLoading} onClick={() => handleBillingCheckout(plan.id)}>Upgrade</Button>
                                  )
                                ) : (
                                  <Text size="xs" c="dimmed" ta="center" mt={4} style={{ opacity: 0.5 }}>Included in your plan</Text>
                                )}
                              </Box>
                            );
                          })}
                        </Group>
                      </Box>
                    )}
                  </SettingsSection>

                  <CreditTopup />
                  <SettingsSection
                    title="Usage & consumption"
                    description="Token usage, cost breakdown, and per-model consumption over the last 30 days."
                  >
                    <BillingDashboard userId={externalId} showAllUsers={isBypassSession || !externalId} />
                  </SettingsSection>

                  <ModelPricingTable
                    groups={modelsByProvider}
                    isDark={isDark}
                    shellBorder={shellBorder}
                  />

                  {/* ── 30-day forecast modal ─────────────────────── */}
                  <ForecastModal
                    opened={forecastOpen}
                    onClose={() => setForecastOpen(false)}
                    buildsPerDay={forecastBuilds}
                    onBuildsChange={setForecastBuilds}
                    modelMix={forecastModel}
                    onModelMixChange={setForecastModel}
                    currentPlanId={effectiveSettings.billing.planId}
                    isDark={isDark}
                    shellBorder={shellBorder}
                    onUpgrade={(planId) => { setForecastOpen(false); handleBillingCheckout(planId); }}
                  />
                </>
              ) : null}

              {tab === 'security' ? (
                <>
                  <SettingsSection
                    title="Current authentication state"
                    description="A grounded v1 summary of the auth systems already present in Codebase."
                  >
                    <Stack gap="md">
                      <Group grow>
                        <TextInput label="Auth method" value={effectiveSettings.security.providerLabel} readOnly styles={inputStyles} />
                        <TextInput label="Session identity" value={effectiveSettings.user.externalId} readOnly styles={inputStyles} />
                      </Group>
                      <TextInput
                        label="Connected providers"
                        value={connectedProviders.map((provider) => provider.charAt(0).toUpperCase() + provider.slice(1)).join(', ')}
                        readOnly
                        styles={inputStyles}
                      />
                      <WalletField
                        currentAddress={effectiveSettings.security.walletAddress || ''}
                        disabled={isBypassSession}
                        inputStyles={inputStyles}
                        onSave={async (addr) => {
                          if (!externalId) return;
                          setSaveState('saving');
                          try {
                            await updateProfile({ externalId, name: profile.name.trim(), walletAddress: addr });
                            setSaveState('saved');
                            notifications.show({ title: 'Wallet saved', message: addr ? 'Wallet address updated.' : 'Wallet address cleared.', color: 'green' });
                          } catch (err) {
                            setSaveState('error');
                            notifications.show({ title: 'Save failed', message: err instanceof Error ? err.message : 'Unable to save wallet.', color: 'red' });
                          }
                        }}
                      />
                      <Box style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${shellBorder}`, backgroundColor: mutedSurface }}>
                        <Text size="xs" c="dimmed" style={{ lineHeight: 1.6 }}>
                          Password auth, TOTP, recovery codes, and session-history controls are on the security roadmap. Your account is currently secured via OAuth provider and optional wallet signature.
                        </Text>
                      </Box>
                    </Stack>
                  </SettingsSection>

                  <SettingsSection
                    title="Enterprise SSO / SAML reservation"
                    description="SSO belongs behind team accounts. This read-only placement reserves the controls without enabling enterprise authentication early."
                    badge="Planned"
                  >
                    <Stack gap="md">
                      <Alert color="blue" title="Requires team accounts first" variant={isDark ? 'light' : 'outline'}>
                        Enterprise SSO will unlock after organization membership, billing ownership, and role-based access controls are active.
                      </Alert>
                      <Group gap="sm" wrap="wrap">
                        {[
                          'SAML 2.0 metadata URL',
                          'OIDC provider connection',
                          'Verified login domains',
                          'SCIM user provisioning',
                          'Role mapping',
                          'SSO audit logs',
                        ].map((label) => (
                          <Badge key={label} variant={isDark ? 'light' : 'outline'} color="gray">
                            {label}
                          </Badge>
                        ))}
                      </Group>
                      <Text size="xs" c="dimmed" style={{ lineHeight: 1.6 }}>
                        Planned controls include IdP metadata validation, enforced-domain login, recovery owner bypass, SCIM sync status, and audit-log export. Personal OAuth remains the active authentication path today.
                      </Text>
                    </Stack>
                  </SettingsSection>
                </>
              ) : null}

              {tab === 'invites' ? (
                <SettingsSection
                  title="Invite Codes"
                  description="Share your invite codes with friends to let them join Codebase."
                >
                  <InvitesPanel />
                </SettingsSection>
              ) : null}

              {tab === 'team' ? (
                <TeamSettingsPanel />
              ) : null}

              {tab === 'usage' ? (
                <>
                  <CreditTopup />
                  <SettingsSection
                    title="Usage & consumption"
                    description="Token usage, cost breakdown, and per-model consumption over the last 30 days."
                  >
                    <BillingDashboard userId={externalId} showAllUsers={isBypassSession || !externalId} />
                  </SettingsSection>

                  <UsageOperationsPanel userId={externalId} isBypassSession={isBypassSession} />
                </>
              ) : null}

              {tab === 'notifications' ? (
                <NotificationPreferencesPanel
                  prefs={prefs}
                  onToggle={(key: NotificationPreferenceKey, checked: boolean) => {
                    editPrefs((current) => ({ ...current, [key]: checked }));
                    setSaveState('idle');
                  }}
                  saveState={saveState}
                  disabled={isBypassSession}
                  isDark={isDark}
                  shellBorder={shellBorder}
                  mutedSurface={mutedSurface}
                />
              ) : null}

              {tab === 'privacy' ? (
                <SettingsSection
                  title="Data export and deletion"
                  description="Download your account snapshot or queue a reviewed account deletion request."
                >
                  <PrivacyPanel disabled={isBypassSession || !externalId} />
                </SettingsSection>
              ) : null}

              {tab === 'domains' ? (
                paidFeatureState.allowed ? (
                  <DomainsPanel isBypassSession={isBypassSession} />
                ) : (
                  <PaidFeatureGateNotice title="Custom domains require an active paid plan" message={paidFeatureState.reason} />
                )
              ) : null}

              {tab === 'api-keys' ? (
                <ApiKeysPanel isBypassSession={isBypassSession} />
              ) : null}

              {tab === 'credentials' ? (
                <CredentialsPanel isBypassSession={isBypassSession} />
              ) : null}

              {tab === 'webhooks' ? (
                <WebhooksPanel />
              ) : null}

              {tab === 'referrals' && process.env.NEXT_PUBLIC_AFFILIATE_ENABLED === 'true' ? (
                <SettingsSection
                  title="Referral Program"
                  description="Share your code with friends. Earn credits when they upgrade and start building."
                >
                  <Group justify="space-between" mb="md" gap="sm" wrap="wrap">
                    <Text size="xs" c="dimmed">
                      Referral docs cover attribution, rewards, abuse review, and payout timing.
                    </Text>
                    <Button
                      component="a"
                      href={SETTINGS_DOCS.referrals}
                      target="_blank"
                      rel="noreferrer"
                      size="xs"
                      variant="subtle"
                      leftSection={<IconExternalLink size={14} />}
                    >
                      Referral docs
                    </Button>
                  </Group>
                  <ReferralsPanel userId={isBypassSession ? (isQaBypassSession && qaUserId ? `qa-${qaUserId}` : 'dev-settings-bypass') : externalId || undefined} />
                </SettingsSection>
              ) : null}

              {tab === 'legal' ? (
                <>
                  <SettingsSection
                    title="Terms of Service"
                    description="The agreement governing your use of Codebase. Effective date: April 1, 2026."
                  >
                    <Group gap="xs" mb="sm">
                      <Button variant="subtle" size="xs" leftSection={<IconDownload size={14} />} onClick={() => downloadLegalDoc('terms-of-service')}>Download</Button>
                      <Button variant="subtle" size="xs" leftSection={<IconMail size={14} />} onClick={() => emailLegalDoc('terms-of-service', effectiveSettings.user.email)}>Email to me</Button>
                    </Group>
                    <Stack gap="sm" data-legal-section="terms-of-service">
                      <LegalBlock heading="1. Acceptance">
                        By creating an account or using Codebase, you agree to these Terms. If you do not agree, do not use the Service.
                      </LegalBlock>
                      <LegalBlock heading="2. Eligibility">
                        You must be at least 13 years old (or the minimum digital consent age in your jurisdiction). If acting on behalf of an organization, you represent you have authority to bind that organization.
                      </LegalBlock>
                      <LegalBlock heading="3. Accounts">
                        You are responsible for all activity under your account. Keep credentials secure, provide accurate information, and do not share or reuse accounts.
                      </LegalBlock>
                      <LegalBlock heading="4. The Service">
                        Codebase lets you generate, preview, and deploy software using AI-assisted workflows. Features, models, and limits may change.
                      </LegalBlock>
                      <LegalBlock heading="5. Your content">
                        You retain all rights to content you submit or generate. You grant us a limited license to host, store, and process it solely to operate the Service. You represent your content does not infringe third-party rights.
                      </LegalBlock>
                      <LegalBlock heading="6. AI output disclaimer">
                        AI-generated output may be inaccurate or insecure. You are solely responsible for reviewing and validating generated code before use. We make no warranty regarding AI output.
                      </LegalBlock>
                      <LegalBlock heading="7. Prohibited use">
                        No illegal content, reverse-engineering, rate-limit bypass, competitive model training, or processing of regulated data (PHI, PCI) without written agreement.
                      </LegalBlock>
                      <LegalBlock heading="8. Plans and payment">
                        Paid plans are billed monthly via Stripe. Credits deduct only on successful builds. Cancel any time; takes effect at period end. 30 days notice for price changes.
                      </LegalBlock>
                      <LegalBlock heading="9. Termination">
                        We may suspend access for breach, fraud, or non-payment. You may delete your account at any time. IP, indemnity, and liability sections survive termination.
                      </LegalBlock>
                      <LegalBlock heading="10. Intellectual property">
                        The Service, its branding, and underlying technology are owned by Codebase Design. Nothing in these Terms transfers ownership of any IP from either party.
                      </LegalBlock>
                      <LegalBlock heading="11. Disclaimers">
                        The Service is provided &quot;as is&quot; and &quot;as available&quot; without warranties of any kind, express or implied, including merchantability, fitness for a particular purpose, and non-infringement.
                      </LegalBlock>
                      <LegalBlock heading="12. Limitation of liability">
                        Our total aggregate liability is capped at the greater of amounts you paid in the prior 12 months or USD 100. We are not liable for indirect, incidental, special, consequential, or punitive damages.
                      </LegalBlock>
                      <LegalBlock heading="13. Indemnification">
                        You agree to indemnify and hold us harmless from claims arising from your content, your use of the Service, or your violation of these Terms.
                      </LegalBlock>
                      <LegalBlock heading="14. Privacy">
                        Your use is also governed by the Privacy Policy below, which covers GDPR, CCPA, and CPRA requirements.
                      </LegalBlock>
                      <LegalBlock heading="15. Dispute resolution">
                        Disputes shall be resolved by binding arbitration under the rules of the American Arbitration Association. Class actions and jury trials are waived. Small claims court remains available.
                      </LegalBlock>
                      <LegalBlock heading="16. Governing law">
                        These Terms are governed by the laws of the State of Delaware, USA, without regard to conflict-of-law principles.
                      </LegalBlock>
                      <LegalBlock heading="17. Changes to Terms">
                        We may modify these Terms with 30 days notice via email and in-app notification. Continued use after the effective date constitutes acceptance. Material changes are highlighted.
                      </LegalBlock>
                      <LegalBlock heading="18. Severability">
                        If any provision is held unenforceable, the remaining provisions remain in full force. The unenforceable provision will be modified to the minimum extent necessary.
                      </LegalBlock>
                      <LegalBlock heading="19. Entire agreement">
                        These Terms, together with the Privacy Policy, constitute the entire agreement between you and Codebase Design regarding the Service, superseding all prior agreements.
                      </LegalBlock>
                    </Stack>
                  </SettingsSection>

                  <SettingsSection
                    title="Privacy Policy"
                    description="How we collect, use, and protect your data. Covers GDPR, CCPA, and CPRA."
                  >
                    <Group gap="xs" mb="sm">
                      <Button variant="subtle" size="xs" leftSection={<IconDownload size={14} />} onClick={() => downloadLegalDoc('privacy-policy')}>Download</Button>
                      <Button variant="subtle" size="xs" leftSection={<IconMail size={14} />} onClick={() => emailLegalDoc('privacy-policy', effectiveSettings.user.email)}>Email to me</Button>
                      <Button
                        component="a"
                        href={SETTINGS_DOCS.privacy}
                        target="_blank"
                        rel="noreferrer"
                        variant="subtle"
                        size="xs"
                        leftSection={<IconExternalLink size={14} />}
                      >
                        Privacy docs
                      </Button>
                    </Group>
                    <Stack gap="sm" data-legal-section="privacy-policy">
                      <LegalBlock heading="Data we collect">
                        Account data (email, name, OAuth IDs), usage data (prompts, builds, sessions), billing data (Stripe IDs only — we never store card numbers), and support communications.
                      </LegalBlock>
                      <LegalBlock heading="How we use it">
                        To operate builds, bill you, improve the service (aggregated/de-identified only), send notifications, and comply with law. We do NOT use your prompts or code to train AI models without separate opt-in.
                      </LegalBlock>
                      <LegalBlock heading="Sub-processors">
                        Convex (database), Stripe (payments), Sentry (errors), hosting providers, and LLM inference providers. Each under a Data Processing Agreement. 30-day advance notice for material sub-processor changes.
                      </LegalBlock>
                      <LegalBlock heading="Your rights (all users)">
                        Access, correct, delete, port, object to processing, and withdraw consent. Email {CONTACT_EMAIL} — response within 30 days.
                      </LegalBlock>
                      <LegalBlock heading="GDPR" variant="highlighted">
                        Legal bases: contract, legitimate interests (minimum necessary), consent (marketing/analytics), legal obligation. EEA/UK users may lodge complaints with their local DPA. International transfers use Standard Contractual Clauses.
                      </LegalBlock>
                      <LegalBlock heading="Do Not Sell or Share (CCPA/CPRA)" variant="highlighted">
                        We do not sell your personal information. We do not share your personal information for cross-context behavioral advertising. If this changes, a &quot;Do Not Sell or Share My Personal Information&quot; link will appear on every page before any change takes effect.
                      </LegalBlock>
                      <LegalBlock heading="California privacy rights (CCPA/CPRA)" variant="highlighted">
                        Right to know, delete, correct, opt out of sale (N/A — we don&apos;t sell), limit sensitive PI use (N/A — we don&apos;t collect sensitive PI), and non-discrimination. Submit requests via email or this settings page. Authorized agents accepted with written proof. Response within 45 days.
                      </LegalBlock>
                      <LegalBlock heading="Data retention">
                        Account data: active + 30 days post-deletion. Projects: until you delete. Billing: 7 years (tax). Logs: 90 days.
                      </LegalBlock>
                      <LegalBlock heading="Security">
                        TLS in transit, AES-256-GCM at rest, sandboxed builds, per-user auth, least-privilege access. Breach notification without undue delay per applicable law.
                      </LegalBlock>
                      <LegalBlock heading="Cookies and tracking">
                        Essential cookies only by default. Analytics cookies require consent. No tracking pixels, fingerprinting, or cross-site trackers. We honor Global Privacy Control (GPC).
                      </LegalBlock>
                      <LegalBlock heading="Children&apos;s privacy">
                        Codebase is not directed at children under 13 (or the applicable age of digital consent). We do not knowingly collect personal information from children. If you believe a child has provided us data, contact {CONTACT_EMAIL} for prompt deletion.
                      </LegalBlock>
                      <LegalBlock heading="Changes to this policy">
                        We will notify you of material changes at least 30 days before they take effect via email and an in-app notice. Continued use after the effective date constitutes acceptance.
                      </LegalBlock>
                    </Stack>
                  </SettingsSection>

                  <SettingsSection
                    title="Your data rights"
                    description="Actions you can take regarding your personal data under GDPR, CCPA, and applicable privacy law."
                  >
                    <Stack gap="md">
                      <Group grow gap="sm">
                        <Box style={{ padding: '14px 16px', borderRadius: 10, border: `1px solid ${shellBorder}`, backgroundColor: statSurface }}>
                          <Text size="xs" fw={700} mb={4}>Request my data</Text>
                          <Text size="xs" c="dimmed" mb={8} style={{ lineHeight: 1.5 }}>Get a copy of all personal data we hold about you.</Text>
                          <Button size="xs" variant="light" component="a" href={`mailto:${CONTACT_EMAIL}?subject=Data%20Access%20Request%20-%20${encodeURIComponent(effectiveSettings.user.email || effectiveSettings.user.externalId)}`}>
                            Request export
                          </Button>
                        </Box>
                        <Box style={{ padding: '14px 16px', borderRadius: 10, border: `1px solid ${shellBorder}`, backgroundColor: statSurface }}>
                          <Text size="xs" fw={700} mb={4}>Delete my account</Text>
                          <Text size="xs" c="dimmed" mb={8} style={{ lineHeight: 1.5 }}>Permanently erase your account and all associated data.</Text>
                          <Button size="xs" variant="light" color="red" component="a" href={`mailto:${CONTACT_EMAIL}?subject=Account%20Deletion%20Request%20-%20${encodeURIComponent(effectiveSettings.user.email || effectiveSettings.user.externalId)}`}>
                            Request deletion
                          </Button>
                        </Box>
                      </Group>
                      <Box style={{ padding: '12px 16px', borderRadius: 10, border: `1px solid ${shellBorder}`, backgroundColor: statSurface }}>
                        <Group justify="space-between" align="center">
                          <Stack gap={2}>
                            <Text size="xs" fw={700}>Do Not Sell My Data</Text>
                            <Text size="xs" c="dimmed">We do not sell or share your personal information for advertising. No action required.</Text>
                          </Stack>
                          <Badge variant="light" color="green" size="sm">Active</Badge>
                        </Group>
                      </Box>
                    </Stack>
                  </SettingsSection>
                </>
              ) : null}
        </Stack>
      </Container>
      </Box>
    </Box>
  );
}

/**
 * WalletField keeps wallet libraries out of the profile route until the user
 * explicitly asks to connect a wallet.
 */
function WalletField({
  currentAddress,
  disabled,
  inputStyles,
  onSave,
}: {
  currentAddress: string;
  disabled: boolean;
  inputStyles: Record<string, unknown>;
  onSave: (addr: string) => Promise<void>;
}) {
  const [walletInput, setWalletInput] = useState(currentAddress);
  const [manualConnected, setManualConnected] = useState(false);

  useEffect(() => { setWalletInput(currentAddress); }, [currentAddress]);

  const isConnected = manualConnected;

  const handleConnect = async () => {
    try {
      const { getAccount, connect } = await import('@wagmi/core');
      const { web3Config } = await import('@/lib/web3/config');
      const connectors = web3Config.connectors ?? [];
      const injected = connectors.find((c) => c.type === 'injected') ?? connectors[0];
      if (injected) {
        await connect(web3Config, { connector: injected });
        const acct = getAccount(web3Config);
        if (acct.address) { setWalletInput(acct.address); setManualConnected(true); }
      }
    } catch (err) {
      notifications.show({
        title: 'Wallet connection failed',
        message: err instanceof Error ? err.message : 'Could not connect wallet. Make sure MetaMask or another wallet extension is installed.',
        color: 'red',
      });
    }
  };

  const handleSave = () => {
    const trimmed = walletInput.trim();
    if (trimmed && !/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
      notifications.show({
        title: 'Invalid wallet address',
        message: 'Must be a 0x-prefixed 40-character hex Ethereum address.',
        color: 'red',
      });
      return;
    }
    onSave(trimmed);
  };

  return (
    <Box>
      <Text size="sm" fw={500} mb={6} style={(inputStyles as Record<string, unknown>).label as React.CSSProperties}>Wallet address</Text>
      <Group gap="xs" align="flex-start">
        <TextInput
          placeholder="0x..."
          value={walletInput}
          onChange={(e) => setWalletInput(e.currentTarget.value)}
          disabled={disabled}
          styles={{ ...inputStyles, root: { flex: 1 } }}
        />
        <Button
          variant={isConnected ? 'filled' : 'light'}
          color={isConnected ? 'green' : 'blue'}
          size="sm"
          onClick={handleConnect}
          disabled={disabled || isConnected}
          style={{ height: 36 }}
        >
          {isConnected ? 'Connected' : 'Connect wallet'}
        </Button>
        <Button
          variant="filled"
          size="sm"
          onClick={handleSave}
          disabled={disabled || walletInput.trim() === currentAddress}
          style={{ height: 36 }}
        >
          Save
        </Button>
      </Group>
      {walletInput.trim() && !/^0x[a-fA-F0-9]{40}$/.test(walletInput.trim()) && (
        <Text size="xs" c="red" mt={4}>Invalid address format — must be 0x followed by 40 hex characters.</Text>
      )}
    </Box>
  );
}

function LegalBlock({
  heading,
  children,
  variant = 'default',
}: {
  heading: string;
  children: React.ReactNode;
  variant?: 'default' | 'highlighted';
}) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);

  // Extract section number if heading starts with "N."
  const numMatch = heading.match(/^(\d+)\.\s*(.*)/);

  return (
    <Box
      data-legal-block
      style={{
        padding: '12px 16px',
        borderRadius: tokens.radiusDense,
        border: `1px solid ${variant === 'highlighted' ? tokens.cardBorderHighlighted : tokens.cardBorder}`,
        background: variant === 'highlighted' ? tokens.cardBgHighlighted : tokens.cardBg,
        display: 'flex',
        gap: numMatch ? 12 : 0,
        alignItems: 'flex-start',
      }}
    >
      {numMatch && (
        <Text
          size="xs"
          fw={800}
          c={isDark ? 'rgba(96,165,250,0.7)' : 'rgba(59,130,246,0.6)'}
          style={{ minWidth: 20, lineHeight: 1.8, flexShrink: 0 }}
        >
          {numMatch[1]}
        </Text>
      )}
      <Box style={{ flex: 1 }}>
        <Text size="xs" fw={700} mb={4} data-legal-heading>{numMatch ? numMatch[2] : heading}</Text>
        <Text size="xs" c={tokens.textMuted} style={{ lineHeight: 1.7 }} data-legal-body>{children}</Text>
      </Box>
    </Box>
  );
}

function PaidFeatureGateNotice({ title, message }: { title: string; message: string }) {
  return (
    <SettingsSection
      title={title}
      description="Paid feature access follows your live billing plan and subscription status."
    >
      <Alert color="blue" title="Upgrade required">
        <Stack gap="sm">
          <Text size="sm">{message}</Text>
          <Group>
            <Button size="xs" component="a" href="/settings/billing">
              Review billing
            </Button>
          </Group>
        </Stack>
      </Alert>
    </SettingsSection>
  );
}

/** Searchable, provider-grouped model pricing table fed from live Convex data */
function ModelPricingTable({
  groups,
  isDark,
  shellBorder,
}: {
  groups: Array<{ provider: string; models: Array<{ modelId: string; provider: string; inputCostPerMtok: number; outputCostPerMtok: number; isCheap: boolean; isFree: boolean }> }>;
  isDark: boolean;
  shellBorder: string;
}) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        models: g.models.filter(
          (m) =>
            m.modelId.toLowerCase().includes(q) ||
            m.provider.toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.models.length > 0);
  }, [groups, q]);

  const tierBadge = (m: { isFree: boolean; isCheap: boolean }) => {
    const style = { whiteSpace: 'nowrap' as const, overflow: 'visible' as const, textOverflow: 'unset' as const };
    if (m.isFree) return <Badge size="xs" variant="light" color="green" style={style}>Free</Badge>;
    if (m.isCheap) return <Badge size="xs" variant="light" color="teal" style={style}>Open-weight</Badge>;
    return <Badge size="xs" variant="light" color="violet" style={style}>Premium</Badge>;
  };

  const totalModels = groups.reduce((n, g) => n + g.models.length, 0);

  return (
    <SettingsSection
      title="Model pricing reference"
      description={`Live rates for all ${totalModels} models — per million tokens.`}
    >
      <TextInput
        placeholder="Search models or providers..."
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
        mb="sm"
        size="sm"
        styles={{
          input: {
            backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
            borderColor: shellBorder,
          },
        }}
      />
      {filtered.length === 0 ? (
        <Text size="xs" c="dimmed" ta="center" py="md">No models match &ldquo;{search}&rdquo;</Text>
      ) : (
        <Stack gap="md">
          {filtered.map((group) => (
            <Box key={group.provider}>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={6} style={{ letterSpacing: 0.5 }}>
                {group.provider}
              </Text>
              <Box
                style={{
                  borderRadius: 8,
                  border: `1px solid ${shellBorder}`,
                  overflow: 'hidden',
                }}
              >
                <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                  <colgroup>
                    <col style={{ width: '40%' }} />
                    <col style={{ width: '20%' }} />
                    <col style={{ width: '20%' }} />
                    <col style={{ width: '20%' }} />
                  </colgroup>
                  <thead>
                    <tr style={{ borderBottom: `1px solid ${shellBorder}` }}>
                      {(['Model', 'Tier', 'Input / 1M', 'Output / 1M'] as const).map((label, ci) => (
                        <th key={label} style={{ padding: '6px 12px', textAlign: ci === 0 ? 'left' : ci === 1 ? 'left' : 'right', fontSize: 10, fontWeight: 600, color: isDark ? '#888' : '#999' }}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {group.models.map((m, i) => (
                      <tr
                        key={m.modelId}
                        style={{
                          borderBottom: i < group.models.length - 1 ? `1px solid ${shellBorder}` : undefined,
                          backgroundColor: i % 2 === 0 ? 'transparent' : (isDark ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.015)'),
                        }}
                      >
                        <td style={{ padding: '8px 12px' }}>
                          <Text size="xs" fw={500} truncate>{m.modelId}</Text>
                        </td>
                        <td style={{ padding: '8px 12px' }}>{tierBadge(m)}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                          <Text size="xs" c="dimmed">${m.inputCostPerMtok.toFixed(2)}</Text>
                        </td>
                        <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                          <Text size="xs" c="dimmed">${m.outputCostPerMtok.toFixed(2)}</Text>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Box>
            </Box>
          ))}
        </Stack>
      )}
    </SettingsSection>
  );
}

/* ── Plan credit grants for the forecast (same source as /pricing) ── */
const PLAN_CREDITS: Array<{ id: string; credits: number }> = [...DEFAULT_TIERS, DEFAULT_TEAMS_TIER]
  .map((tier) => ({ id: tier.id, credits: tier.credits }));

/**
 * ForecastModal — 30-day usage estimator that helps users decide
 * if their current plan will cover projected usage.
 */
function ForecastModal({
  opened, onClose, buildsPerDay, onBuildsChange, modelMix, onModelMixChange,
  currentPlanId, isDark, shellBorder, onUpgrade,
}: {
  opened: boolean;
  onClose: () => void;
  buildsPerDay: number;
  onBuildsChange: (v: number) => void;
  modelMix: 'cheap' | 'any';
  onModelMixChange: (v: 'cheap' | 'any') => void;
  currentPlanId: string;
  isDark: boolean;
  shellBorder: string;
  onUpgrade: (planId: string) => void;
}) {
  // One currency (audit §4): the forecast is credits only. Auto builds use
  // the constant every plan label uses; frontier builds use the priciest
  // live retail card among premium models, so no rate is hardcoded here.
  const retailRows = useQuery(api.modelRetailPricing.list, opened ? {} : 'skip');
  const frontierPerBuild = Math.max(
    CREDITS_PER_AUTO_BUILD,
    ...(retailRows ?? [])
      .filter((row) => row.tier === 'premium')
      .map((row) => creditsPerBuild(row) ?? 0),
  );
  const perBuild = modelMix === 'cheap' ? CREDITS_PER_AUTO_BUILD : frontierPerBuild;
  const totalBuilds = buildsPerDay * 30;
  const estCredits = totalBuilds * perBuild;
  const estCostDollars = estCredits / 1000;

  const current = PLAN_CREDITS.find((p) => p.id === currentPlanId) ?? PLAN_CREDITS[0]!;
  const creditsUsage = Math.min(estCredits / Math.max(current.credits, 1), 1) * 100;
  const willExceed = estCredits > current.credits;

  // Cheapest plan whose monthly grant covers the projection.
  const recommendedId = PLAN_CREDITS.find((p) => estCredits <= p.credits)?.id ?? 'enterprise';
  const isCurrentSufficient = !willExceed;

  const cardStyle = {
    padding: '14px 16px', borderRadius: 10,
    border: `1px solid ${shellBorder}`,
    backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text fw={700} size="md">30-Day Usage Forecast</Text>}
      size="lg"
      centered
      overlayProps={{ backgroundOpacity: 0.6, blur: 4 }}
      styles={{
        content: {
          backgroundColor: isDark ? '#0a0a14' : '#fff',
          border: `1px solid ${shellBorder}`,
        },
        header: { borderBottom: `1px solid ${shellBorder}` },
      }}
    >
      <Stack gap="lg" mt="sm">
        {/* ── Inputs ─────────────────────────────────────────── */}
        <Box>
          <Text size="sm" fw={600} mb={8}>How many builds per day do you expect?</Text>
          <Group align="center" gap="md">
            <Slider
              value={buildsPerDay}
              onChange={onBuildsChange}
              min={1} max={20} step={1}
              style={{ flex: 1 }}
              marks={[
                { value: 1, label: '1' },
                { value: 5, label: '5' },
                { value: 10, label: '10' },
                { value: 20, label: '20' },
              ]}
            />
            <Text size="lg" fw={800} style={{ minWidth: 40, textAlign: 'right' }}>{buildsPerDay}</Text>
          </Group>
        </Box>

        <Group grow>
          <Button
            variant={modelMix === 'cheap' ? 'filled' : 'outline'}
            color={modelMix === 'cheap' ? 'blue' : 'gray'}
            size="sm"
            onClick={() => onModelMixChange('cheap')}
          >
            Mostly Codebase Auto
          </Button>
          <Button
            variant={modelMix === 'any' ? 'filled' : 'outline'}
            color={modelMix === 'any' ? 'blue' : 'gray'}
            size="sm"
            onClick={() => onModelMixChange('any')}
          >
            Mostly frontier models
          </Button>
        </Group>

        {/* ── Projection ─────────────────────────────────────── */}
        <Group grow gap="sm">
          <Box style={cardStyle}>
            <Text size="xs" c="dimmed">Est. builds</Text>
            <Text size="lg" fw={800}>{totalBuilds}</Text>
          </Box>
          <Box style={cardStyle}>
            <Text size="xs" c="dimmed">Credits / build</Text>
            <Text size="lg" fw={800}>~{perBuild.toLocaleString()}</Text>
          </Box>
          <Box style={cardStyle}>
            <Text size="xs" c="dimmed">Est. cost</Text>
            <Text size="lg" fw={800}>${estCostDollars.toFixed(2)}</Text>
          </Box>
        </Group>

        {/* ── Current plan fit ────────────────────────────────── */}
        <Box style={{ ...cardStyle, border: `1px solid ${willExceed ? (isDark ? 'rgba(239,68,68,0.3)' : 'rgba(239,68,68,0.2)') : (isDark ? 'rgba(34,197,94,0.3)' : 'rgba(34,197,94,0.2)')}` }}>
          <Group justify="space-between" mb={8}>
            <Text size="sm" fw={600}>Plan fit: {PLAN_TIERS.find((p) => p.id === currentPlanId)?.name ?? currentPlanId}</Text>
            <Badge color={isCurrentSufficient ? 'green' : 'red'} variant="light" size="sm">
              {isCurrentSufficient ? 'Sufficient' : 'Will exceed'}
            </Badge>
          </Group>
          <Stack gap={8}>
            <Box>
              <Group justify="space-between" mb={4}>
                <Text size="xs" c="dimmed">Credits ({estCredits.toLocaleString()} / {current.credits.toLocaleString()} · about {approxBuilds(current.credits).toLocaleString()} Auto builds)</Text>
                <Text size="xs" c="dimmed">{`${Math.round(creditsUsage)}%`}</Text>
              </Group>
              <Progress value={creditsUsage} color={creditsUsage > 90 ? 'red' : creditsUsage > 70 ? 'yellow' : 'teal'} size="sm" radius="xl" />
            </Box>
          </Stack>
        </Box>

        {/* ── Recommendation ──────────────────────────────────── */}
        {willExceed && recommendedId !== currentPlanId && (
          <Box style={{ ...cardStyle, border: `1px solid ${isDark ? 'rgba(59,130,246,0.3)' : 'rgba(59,130,246,0.2)'}`, backgroundColor: isDark ? 'rgba(59,130,246,0.04)' : 'rgba(59,130,246,0.03)' }}>
            <Group justify="space-between" align="center">
              <Stack gap={2}>
                <Text size="sm" fw={700}>
                  Recommended: {PLAN_TIERS.find((p) => p.id === recommendedId)?.name}
                </Text>
                <Text size="xs" c="dimmed">
                  {PLAN_TIERS.find((p) => p.id === recommendedId)?.price}{PLAN_TIERS.find((p) => p.id === recommendedId)?.priceUnit} — covers your projected usage with headroom.
                </Text>
              </Stack>
              {recommendedId === 'enterprise' ? (
                <Button size="xs" variant="light" component="a" href={contactMailto('Codebase sales')}>Contact sales</Button>
              ) : (
                <Button size="xs" onClick={() => onUpgrade(recommendedId)}>Upgrade now</Button>
              )}
            </Group>
          </Box>
        )}

        {isCurrentSufficient && (
          <Text size="xs" c="dimmed" ta="center">
            Your current plan covers this projected usage. No changes needed.
          </Text>
        )}
      </Stack>
    </Modal>
  );
}
