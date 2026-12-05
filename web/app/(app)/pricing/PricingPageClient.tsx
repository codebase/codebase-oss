'use client';

import { useState } from 'react';
import {
  Container,
  Title,
  Text,
  Button,
  Group,
  Stack,
  Box,
  Table,
  SimpleGrid,
  Accordion,
  Badge,
  HoverCard,
  Divider,
  SegmentedControl,
  Tooltip,
  Anchor,
  useComputedColorScheme,
} from '@mantine/core';
import { IconCheck, IconInfoCircle } from '@tabler/icons-react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '@/convex/_generated/api';
import { creditsPerBuild } from './_lib/creditsPerBuild';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { AnimatedContent, GradientText } from '@/components/effects';
import { useBreakpoint } from '@/lib/hooks';
import type { AutoBuildStats } from '@/lib/modelUsage';
import { MEASURED_FALLBACK, MODELS_LINK, applyMeasuredAutoClaims, measuredHeroSubtitle, withMeasuredBuildCounts } from './_lib/measuredAuto';
import {
  DEFAULT_TIERS,
  approxBuilds,
  resolveConfig,
  resolveFaq,
  resolveCurrentPlanId,
  resolvePricingTierAction,
  resolveTiers,
  type PricingConfigResolved,
  type BillingCycle,
  type TierPricing,
  type TierRenderable,
  type FaqRenderable,
} from './_lib/config';
import { CONTACT_EMAIL } from '@/lib/publicUrls';

/** Team features (seats, shared workspace, shared pool) are not built yet. */
const TEAMS_PLAN_ENABLED = process.env.NEXT_PUBLIC_TEAMS_PLAN_ENABLED === 'true';

const PRICING_TIER_FEATURE_KEYS = {
  free: ['credits', 'mistakes', 'livePreview', 'downloadSource'],
  starter: ['credits', 'models', 'deploy'],
  builder: ['credits', 'models', 'domains'],
  pro: ['credits', 'domains', 'earlyAccess'],
} as const;

const TEAMS_FEATURES = [
  { key: 'pro' },
  { key: 'credits' },
  { key: 'workspace' },
  { key: 'collaboration' },
  { key: 'creditPool' },
  { key: 'billing', wip: true },
  { key: 'admin', wip: true },
  { key: 'audit', wip: true },
  { key: 'domains', wip: true },
] as const;

const BILLING_STEP_KEYS = ['project', 'build', 'turn'] as const;

const FAQ_KEYS = [
  'usage',
  'openWeight',
  'auto',
  'models',
  'credits',
  'mistakes',
  'payments',
  'data',
  'promo',
  'upgrade',
  'annualMonthly',
  'beta',
] as const;

type KnownPricingTierId = keyof typeof PRICING_TIER_FEATURE_KEYS;
type PricingTranslation = ReturnType<typeof useTranslations>;

function isKnownPricingTierId(id: string): id is KnownPricingTierId {
  return id in PRICING_TIER_FEATURE_KEYS;
}

function localizeKnownTier(tier: TierRenderable, t: PricingTranslation): TierRenderable {
  if (!isKnownPricingTierId(tier.id)) return tier;

  const featureKeys = PRICING_TIER_FEATURE_KEYS[tier.id];
  return {
    ...tier,
    name: t(`tiers.${tier.id}.name`),
    cta: t(`tiers.${tier.id}.cta`),
    note: tier.note ? t(`tiers.${tier.id}.note`) : tier.note,
    features: tier.features.map((feature, index) => {
      const featureKey = featureKeys[index];
      if (!featureKey) return feature;
      return {
        label: t(`tiers.${tier.id}.features.${featureKey}.label`),
        wip: feature.wip ? t(`tiers.${tier.id}.features.${featureKey}.wip`) : feature.wip,
      };
    }),
  };
}

function localizePricingConfig(
  config: PricingConfigResolved,
  t: PricingTranslation
): PricingConfigResolved {
  return {
    ...config,
    monthlySavingsLabel: t('billing.monthlySavingsLabel'),
    annualDiscountCopy: t('billing.annualDiscountCopy', {
      annualBonusPct: config.annualBonusPct,
    }),
    founderBannerTitle: t('promo.title'),
    founderBannerCopy: t('promo.copy'),
    heroEyebrow: t('hero.eyebrow'),
    heroTitle: t('hero.title'),
    heroSubtitle: t('hero.subtitle'),
  };
}

function localizeFaqItems(t: PricingTranslation): FaqRenderable[] {
  return FAQ_KEYS.map((key) => ({
    q: t(`faq.items.${key}.q`),
    a: t(`faq.items.${key}.a`),
  }));
}

// Defaults — used when the Convex pricingConfig / plans / pricingFaq
// tables are empty so the page renders on a fresh DB. Admin edits in
// /admin/pricing overlay these.
const DEFAULT_PROMO_CODE = 'based';
const DEFAULT_ANNUAL_BONUS_PCT = 20;
const DEFAULT_MONTHLY_PREMIUM_LABEL = 'Save 25%';


const DEFAULT_TEAMS_PRICING: TierPricing = {
  annual: { founder: 149, full: 299 },
  monthly: { founder: 199, full: 399 },
};
const DEFAULT_TEAMS_SLOT_CAP = 337;
const DEFAULT_TEAMS_SLOTS_FILLED = 0;
const USE_STATIC_PRICING_DEFAULTS = process.env.NEXT_PUBLIC_PUBLIC_PERF_MODE === '1';

function themedTooltipStyles(isDark: boolean) {
  return {
    tooltip: {
      backgroundColor: isDark ? 'rgba(18,18,22,0.98)' : 'rgba(255,255,255,0.98)',
      color: isDark ? '#e5e5e5' : '#1a1a1a',
      border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}`,
      boxShadow: isDark
        ? '0 8px 32px rgba(0,0,0,0.5)'
        : '0 8px 32px rgba(0,0,0,0.12)',
      backdropFilter: 'blur(12px)',
      fontSize: 12,
      lineHeight: 1.5,
      padding: '8px 12px',
      maxWidth: 320,
    },
    arrow: {
      backgroundColor: isDark ? 'rgba(18,18,22,0.98)' : 'rgba(255,255,255,0.98)',
      border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}`,
    },
  };
}

// Models a visitor can actually pick today (the picker hides providers whose
// keys are not funded), with their retail rate resolved live from Convex. The
// previous table was a hardcoded list that named unavailable models and put
// Codebase Auto at "1 credit" — about 14 at seeded retail (product audit B10).
const MODEL_DISPLAY = [
  { id: 'd4f', model: 'Codebase Auto', provider: 'Codebase', tier: 'Auto' },
  { id: 'MiniMax-M3', model: 'MiniMax M3', provider: 'MiniMax', tier: 'Open Weight' },
  { id: 'glm-5.2', model: 'GLM 5.2', provider: 'Z.AI', tier: 'Open Weight' },
  { id: 'kimi-k3', model: 'Kimi K3', provider: 'Moonshot', tier: 'Open Weight' },
  { id: 'mimo-v2.5-pro', model: 'MiMo V2.5 Pro', provider: 'Xiaomi', tier: 'Open Weight' },
] as const;
const DEFAULT_FAQ_ITEMS = [
  {
    q: 'How do projects, builds, and credits work?',
    a: `A project is your app. Each request starts a build, and a build is paid for in credits by the model tokens it uses (1 credit = $0.001). ${MEASURED_FALLBACK} If final automated QA fails, the build is not charged.`,
  },
  {
    q: 'Why are open-weight models so much cheaper?',
    a: 'Open-weight models cost far less to run than closed frontier models, and that gap flows through to the credits per build in the table above, which is computed live from each model\'s retail rate. We also tune the harness around each model — context management, task-specific prompting, tool use and retries — so a cheaper model still produces a build that compiles and previews.',
  },
  {
    q: 'What is Codebase Auto?',
    a: 'Codebase Auto is the default: it routes each task to the best-fit open-weight model for that step and applies the quality gates every build goes through. Its cost per typical build is shown in the table above and comes from live retail rates, not a fixed number. Pick a specific model when you want to control that choice yourself.',
  },
  {
    q: 'Can I use any model on any plan?',
    a: 'Any plan can select any model in the table. Larger models use credits faster; a build starts only when your balance covers that model\'s estimate, so use the table as a comparison rather than a fixed quote.',
  },
  {
    q: 'What happens when I run out of credits?',
    a: 'Buy a credit pack (purchased credits never expire), upgrade, or wait for the monthly reset. Existing projects remain available.',
  },
  {
    q: 'What if the AI makes a mistake and I have to ask it to fix the build?',
    a: 'If a build fails final automated QA — for example, the generated app does not compile or its preview cannot start — its credits are not charged. Requests after a build that passed QA count as new builds, including visual changes and redesigns.',
  },
  {
    q: 'How do payments work?',
    a: 'Credit cards via Stripe. Subscriptions renew monthly or annually and credit top-ups are one-time purchases; both are managed from the billing portal in Settings.',
  },
  {
    q: 'Is my data safe?',
    a: 'Your project files stay in your workspace. We process prompts and code to run builds, but do not use them to train models. We collect the account, billing, credit, security, and consented analytics data needed to operate the service.',
  },
  {
    q: 'Do I need a promo code for beta pricing?',
    a: 'No. The introductory beta price shown on this page is applied automatically in Stripe Checkout. There is no promo field or hidden annual requirement.',
  },
  {
    q: 'How do I change an existing paid plan?',
    a: 'Use the billing portal from Settings. Checkout prevents creating a second subscription for an account that already has one.',
  },
  {
    q: 'Annual vs monthly — what\'s the difference?',
    a: 'Monthly is the default and has no annual commitment. Annual is optional: you pay the full year upfront for a lower effective monthly price and 20% more monthly credits.',
  },
  {
    q: 'Why does it say v0.1.0 Beta? What could change?',
    a: 'We\'re in active development and we\'d rather be upfront about it than pretend we\'re a finished product. Pricing tiers, feature lists, and platform behavior can change as we learn what works. If you\'re on a paid plan and we change something material, we\'ll honor your current terms for the billing period you\'ve already paid for and give you notice before the next cycle.',
  },
];

function TierCard({
  tier,
  isDark,
  billingCycle,
  annualBonusPct,
  currentPlanId,
  autoBuild,
}: {
  tier: TierRenderable;
  isDark: boolean;
  billingCycle: BillingCycle;
  annualBonusPct: number;
  currentPlanId: string | null;
  autoBuild: AutoBuildStats | null;
}) {
  const t = useTranslations('pricing');
  const isHighlighted = tier.highlighted;
  const action = resolvePricingTierAction({
    tierId: tier.id,
    currentPlanId,
    billingCycle,
    defaultLabel: tier.cta,
  });
  const isCurrentPlan = action.isCurrent;
  const prices = tier.pricing[billingCycle];
  const founderPrice = prices.founder;
  const isAnnual = billingCycle === 'annual';
  const bonusMultiplier = isAnnual && founderPrice > 0 ? 1 + annualBonusPct / 100 : 1;
  const effectiveCredits = Math.round(tier.credits * bonusMultiplier);

  const cardBg = isHighlighted
    ? (isDark ? 'rgba(59, 130, 246, 0.04)' : 'rgba(59, 130, 246, 0.03)')
    : (isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)');
  const cardBorder = isHighlighted
    ? 'rgba(59, 130, 246, 0.3)'
    : (isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.12)');
  const divider = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';

  return (
    <Box
      p="xl"
      style={{
        backgroundColor: cardBg,
        border: `1px solid ${cardBorder}`,
        borderRadius: 16,
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        backdropFilter: 'blur(8px)',
        transition: 'all 0.3s cubic-bezier(0.25, 0.1, 0.25, 1)',
        boxShadow: isHighlighted ? '0 0 40px rgba(59,130,246,0.1)' : 'none',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = 'translateY(-4px)';
        e.currentTarget.style.border = `1px solid ${isHighlighted ? 'rgba(59,130,246,0.5)' : 'rgba(59,130,246,0.2)'}`;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = 'translateY(0)';
        e.currentTarget.style.border = `1px solid ${cardBorder}`;
      }}
    >
      {isHighlighted && (
        <Text
          size="11px"
          fw={700}
          tt="uppercase"
          style={{
            position: 'absolute',
            top: -10,
            right: 16,
            // Darkened from #3b82f6 → #1d4ed8 so 11px bold white hits
            // WCAG AA (5.93:1). Visual still reads as brand blue.
            backgroundColor: '#1d4ed8',
            color: '#fff',
            padding: '2px 8px',
            borderRadius: 4,
            letterSpacing: 0,
          }}
        >
          {t('badges.popular')}
        </Text>
      )}

      <Stack gap="md" style={{ flex: 1 }}>
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <Text size="sm" fw={600} c={isDark ? 'white' : 'black'}>{tier.name}</Text>
          {isCurrentPlan && (
            <Badge size="xs" variant="light" color="teal" style={{ textTransform: 'none' }}>
              Current plan
            </Badge>
          )}
        </Group>

        <Stack gap={4}>
          <Group gap={6} align="baseline" wrap="nowrap">
            <Text size="2.5rem" fw={800} c={isDark ? 'white' : 'black'} style={{ lineHeight: 1 }}>
              ${founderPrice}
            </Text>
            <Text size="xs" c="dimmed">{t('billing.perMonth')}</Text>
          </Group>
          {founderPrice > 0 && (
            <Text size="10px" fw={600} style={{ color: '#3b82f6', letterSpacing: 0, textTransform: 'uppercase' }}>
              Introductory beta price
            </Text>
          )}
          {founderPrice > 0 && (
            <Text size="10px" c="dimmed" style={{ letterSpacing: 0 }}>
              {isAnnual
                ? t('billing.billedAnnually', { amount: (founderPrice * 12).toLocaleString() })
                : t('billing.billedMonthlySwitch')}
            </Text>
          )}
        </Stack>

        <Box style={{ borderTop: `1px solid ${divider}`, paddingTop: 12 }}>
          <Stack gap={6}>
            <Group justify="space-between">
              <Tooltip
                label={
                  tier.projects.active === -1
                    ? t('tooltips.projectsUnlimited')
                    : t('tooltips.projectsLimited', { count: tier.projects.active })
                }
                position="top"
                withArrow
                multiline
                w={300}
                offset={4}
                styles={themedTooltipStyles(isDark)}
              >
                <Text size="xs" c="dimmed" style={{ cursor: 'help', borderBottom: `1px dotted ${isDark ? '#555' : '#aaa'}` }}>
                  {t('metrics.projects')}
                </Text>
              </Tooltip>
              <Text size="xs" fw={600} c={isDark ? 'white' : 'black'}>
                {tier.projects.active === -1 ? t('metrics.unlimited') : tier.projects.active}
              </Text>
            </Group>
            <Group justify="space-between">
              <Group gap={6}>
                <Tooltip
                  label={t('tooltips.credits')}
                  position="top"
                  withArrow
                  multiline
                  w={320}
                  offset={4}
                  styles={themedTooltipStyles(isDark)}
                >
                  <Text size="xs" c="dimmed" style={{ cursor: 'help', borderBottom: `1px dotted ${isDark ? '#555' : '#aaa'}` }}>
                    {t('metrics.credits')}
                  </Text>
                </Tooltip>
                {isAnnual && founderPrice > 0 && (
                  <Badge size="xs" variant="light" color="blue" style={{ textTransform: 'none', fontWeight: 600 }}>
                    +{annualBonusPct}%
                  </Badge>
                )}
              </Group>
              <Text size="xs" fw={600} c={isDark ? 'white' : 'black'}>{effectiveCredits.toLocaleString()}</Text>
            </Group>
            <Group justify="space-between">
              <Tooltip
                label={autoBuild ? t('tooltips.builds', { credits: autoBuild.median }) : MEASURED_FALLBACK}
                position="top"
                withArrow
                multiline
                w={320}
                offset={4}
                styles={themedTooltipStyles(isDark)}
              >
                <Text size="xs" c="dimmed" style={{ cursor: 'help', borderBottom: `1px dotted ${isDark ? '#555' : '#aaa'}` }}>
                  {t('metrics.builds')}
                </Text>
              </Tooltip>
              <Text size="xs" fw={600} c={isDark ? 'white' : 'black'}>
                {autoBuild
                  ? `~${approxBuilds(effectiveCredits, autoBuild.median).toLocaleString()}`
                  : <Anchor component={Link} href={MODELS_LINK.href} size="xs">{MODELS_LINK.label}</Anchor>}
              </Text>
            </Group>
          </Stack>
        </Box>

        <Box style={{ borderTop: `1px solid ${divider}`, paddingTop: 12 }}>
          <Stack gap={6}>
            {tier.features.map((f) => (
              <Group key={f.label} gap={8} wrap="nowrap" align="flex-start">
                <IconCheck size={14} color="#3b82f6" style={{ flexShrink: 0, marginTop: 2 }} />
                <Text size="xs" c="dimmed" style={{ flex: 1 }}>{f.label}</Text>
                {f.wip && (
                  <HoverCard width={300} shadow="md" position="top" withArrow openDelay={150} radius="md">
                    <HoverCard.Target>
                      <Badge
                        size="xs"
                        variant="light"
                        color="orange"
                        role="button"
                        tabIndex={0}
                        aria-label={t('badges.betaAria', { label: f.label })}
                        style={{ cursor: 'help', textTransform: 'none', flexShrink: 0 }}
                      >
                        {t('badges.beta')}
                      </Badge>
                    </HoverCard.Target>
                    <HoverCard.Dropdown>
                      <Stack gap={4}>
                        <Text size="xs" fw={700}>{f.label}</Text>
                        <Divider />
                        <Text size="xs" c="dimmed" style={{ lineHeight: 1.55 }}>{f.wip}</Text>
                      </Stack>
                    </HoverCard.Dropdown>
                  </HoverCard>
                )}
              </Group>
            ))}
          </Stack>
        </Box>

        {tier.note && (
          <Box style={{ borderTop: `1px solid ${divider}`, paddingTop: 12 }}>
            <Text size="10px" c="dimmed" style={{ lineHeight: 1.6, fontStyle: 'italic' }}>
              {tier.note}
            </Text>
          </Box>
        )}

        <Button
          component={Link}
          href={action.href}
          fullWidth
          size="sm"
          variant={isHighlighted ? 'filled' : tier.id === 'pro' ? 'light' : 'default'}
          color={isHighlighted || tier.id === 'pro' ? 'blue' : undefined}
          mt="auto"
          styles={{
            root: isHighlighted
              ? {}
              : tier.id === 'pro'
              ? {
                  backgroundColor: isDark ? 'rgba(59,130,246,0.12)' : 'rgba(59,130,246,0.08)',
                  border: `1px solid ${isDark ? 'rgba(59,130,246,0.35)' : 'rgba(59,130,246,0.3)'}`,
                  color: '#3b82f6',
                  fontWeight: 700,
                }
              : {
                  backgroundColor: isDark ? '#1a1a1a' : '#eee',
                  borderColor: isDark ? '#2a2a2a' : '#ddd',
                  color: isDark ? '#ccc' : '#333',
                },
          }}
        >
          {action.label}
        </Button>
      </Stack>
    </Box>
  );
}

/**
 * `autoBuild` is Codebase Auto's measured cost per build, fetched by the
 * server page at request time; null renders a link to /models instead of a
 * number, never a typed-in figure.
 */
export function PricingPageClient({ autoBuild }: { autoBuild: AutoBuildStats | null }) {
  const { data: session } = useSession();
  const locale = useLocale();
  const t = useTranslations('pricing');
  const colorScheme = useComputedColorScheme('dark');
  const isDark = colorScheme === 'dark';
  const { bp } = useBreakpoint();
  // Teams card stacks whenever the tier-card SimpleGrid stacks (< md / 992px),
  // so its layout stays consistent with the Indie/Pro cards above it.
  const stackTeams = !bp || bp === 'xs' || bp === 'sm';
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const isAnnual = billingCycle === 'annual';
  const settingsIdentity = session?.user?.id || session?.user?.email || '';
  const accountSettings = useQuery(
    api.accountSettings.get,
    settingsIdentity ? { externalId: settingsIdentity } : 'skip',
  );
  const currentPlanId = resolveCurrentPlanId(accountSettings?.billing);
  const teamsAction = resolvePricingTierAction({
    tierId: 'teams',
    currentPlanId,
    billingCycle,
    defaultLabel: t('teams.cta'),
  });

  // Resolve live Convex config; missing rows fall back to DEFAULT_*.
  const configRow = useQuery(api.admin.pricingConfig.getPublic, USE_STATIC_PRICING_DEFAULTS ? 'skip' : {});
  const planRows = useQuery(api.admin.plans.listPublic, USE_STATIC_PRICING_DEFAULTS ? 'skip' : {});
  const faqRows = useQuery(api.admin.pricingConfig.faqListPublic, USE_STATIC_PRICING_DEFAULTS ? 'skip' : {});

  const rawConfig = resolveConfig(
    configRow && {
      promoCode: configRow.promoCode ?? DEFAULT_PROMO_CODE,
      annualBonusPct: configRow.annualBonusPct ?? DEFAULT_ANNUAL_BONUS_PCT,
      monthlySavingsLabel: configRow.monthlySavingsLabel ?? DEFAULT_MONTHLY_PREMIUM_LABEL,
      annualDiscountCopy: configRow.annualDiscountCopy,
      founderBannerTitle: configRow.founderBannerTitle,
      founderBannerCopy: configRow.founderBannerCopy,
      heroEyebrow: configRow.heroEyebrow,
      heroTitle: configRow.heroTitle,
      heroSubtitle: configRow.heroSubtitle,
    },
  );
  const config = locale === 'en' ? rawConfig : localizePricingConfig(rawConfig, t);
  const {
    tiers,
    teamsPricing: resolvedTeamsPricing,
  // resolveTiers / resolveFaq expect narrowed shapes but Convex's
  // useQuery returns `| undefined` during initial render. A targeted
  // cast is clearer than a runtime guard here because both helpers
  // already fall back to DEFAULTS when the input is falsy.
  } = resolveTiers(planRows as any, DEFAULT_TIERS, {
    pricing: DEFAULT_TEAMS_PRICING,
    slotCap: DEFAULT_TEAMS_SLOT_CAP,
    slotsFilled: DEFAULT_TEAMS_SLOTS_FILLED,
  });
  // Build counts and build-cost sentences come from the measured stats, which
  // also rewrites the legacy "about N builds" bullets on seeded plan rows.
  const localizedTiers = withMeasuredBuildCounts(
    locale === 'en' ? tiers : tiers.map((tier) => localizeKnownTier(tier, t)),
    autoBuild,
  );
  const resolvedFaqItems = resolveFaq(faqRows as any, DEFAULT_FAQ_ITEMS);
  const faqItems = applyMeasuredAutoClaims(locale === 'en' ? resolvedFaqItems : localizeFaqItems(t), autoBuild);
  const teamsFeatures = TEAMS_FEATURES.map((feature) => ({
    label: t(`teams.features.${feature.key}.label`),
    wip: 'wip' in feature ? t(`teams.features.${feature.key}.wip`) : undefined,
  }));
  const billingSteps = BILLING_STEP_KEYS.map((key) => ({
    kicker: t(`billingExplainer.steps.${key}.kicker`),
    title: t(`billingExplainer.steps.${key}.title`),
    body: t(`billingExplainer.steps.${key}.body`),
  }));

  const teamsPrices = resolvedTeamsPricing[billingCycle];
  const teamsFounder = teamsPrices.founder;
  const teamsBaseCredits = tiers.find((tier) => tier.id === 'teams')?.credits ?? 125000;
  const teamsCredits = Math.round(teamsBaseCredits * (isAnnual ? 1 + config.annualBonusPct / 100 : 1));
  const retailRows = useQuery(api.modelRetailPricing.list, USE_STATIC_PRICING_DEFAULTS ? 'skip' : {});
  const modelCosts = MODEL_DISPLAY.map((m) => ({
    ...m,
    credits: creditsPerBuild(retailRows?.find((row) => row.modelId === m.id)),
  }));

  return (
    <MarketingLayout>
      <Box style={{ backgroundColor: 'transparent', minHeight: '100vh' }}>
        <Box pt={80} pb={40}>
          <Container size="lg">
            <AnimatedContent direction="up" distance={20} blur>
              <Title
                order={1}
                size="2.5rem"
                fw={800}
                ta="center"
                mb="sm"
                style={{ letterSpacing: 0 }}
              >
                <GradientText colors={['#3b82f6', '#06b6d4', '#8b5cf6', '#3b82f6']} animationSpeed={4}>
                  {config.heroTitle}
                </GradientText>
              </Title>
              <Text size="md" c="dimmed" ta="center" maw={520} mx="auto" mb={16}>
                {measuredHeroSubtitle(t('hero.subtitle'), autoBuild)}
              </Text>
              <Group justify="center" mb={40}>
                <HoverCard width={340} shadow="md" position="top" withArrow openDelay={150} radius="md">
                  <HoverCard.Target>
                    <Badge
                      size="sm"
                      variant="light"
                      color="orange"
                      leftSection={<IconInfoCircle size={12} />}
                      role="button"
                      tabIndex={0}
                      aria-label={t('beta.aria')}
                      style={{ cursor: 'help', textTransform: 'none', letterSpacing: 0 }}
                    >
                      {t('beta.badge')}
                    </Badge>
                  </HoverCard.Target>
                  <HoverCard.Dropdown>
                    <Stack gap={6}>
                      <Text size="xs" fw={700}>{t('beta.title')}</Text>
                      <Text size="xs" c="dimmed" style={{ lineHeight: 1.55 }}>
                        {t('beta.description')}
                      </Text>
                    </Stack>
                  </HoverCard.Dropdown>
                </HoverCard>
              </Group>
            </AnimatedContent>

            {/* Introductory pricing banner */}
            <AnimatedContent direction="up" distance={20} delay={0.18}>
              <Box
                id="promos"
                mb={32}
                maw={560}
                mx="auto"
                p="md"
                style={{
                  background: isDark
                    ? 'linear-gradient(135deg, rgba(59,130,246,0.08) 0%, rgba(139,92,246,0.06) 100%)'
                    : 'linear-gradient(135deg, rgba(59,130,246,0.06) 0%, rgba(139,92,246,0.04) 100%)',
                  border: `1px solid ${isDark ? 'rgba(59,130,246,0.25)' : 'rgba(59,130,246,0.2)'}`,
                  borderRadius: 14,
                  backdropFilter: 'blur(8px)',
                  scrollMarginTop: 64,
                }}
              >
                <Group gap="sm" wrap="nowrap" align="center">
                  <Stack gap={2} style={{ flex: 1 }}>
                    <Group gap={6} wrap="nowrap">
                      <Text size="xs" fw={700} style={{ color: '#3b82f6', letterSpacing: 0, textTransform: 'uppercase' }}>
                        {config.founderBannerTitle}
                      </Text>
                      <Badge size="xs" variant="light" color="orange" style={{ textTransform: 'none' }}>
                        {t('badges.beta')}
                      </Badge>
                    </Group>
                    <Text size="xs" style={{ color: isDark ? '#bbb' : '#555', lineHeight: 1.55 }}>
                      {config.founderBannerCopy}
                    </Text>
                  </Stack>
                </Group>
              </Box>
            </AnimatedContent>

            {/* Billing cycle toggle */}
            <AnimatedContent direction="up" distance={20} delay={0.22}>
              <Stack align="center" gap={8} mb={32}>
                <SegmentedControl
                  value={billingCycle}
                  onChange={(v) => setBillingCycle(v as BillingCycle)}
                  size="sm"
                  radius="xl"
                  data={[
                    { value: 'monthly', label: t('billing.monthly') },
                    { value: 'annual', label: t('billing.annual') },
                  ]}
                  styles={{
                    root: {
                      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)',
                      border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`,
                    },
                    label: {
                      fontSize: 13,
                      fontWeight: 600,
                      padding: '4px 18px',
                    },
                  }}
                />
                <Text
                  size="xs"
                  fw={600}
                  ta="center"
                  maw={420}
                  style={{
                    color: isAnnual ? '#60a5fa' : (isDark ? '#999' : '#666'),
                    letterSpacing: 0,
                    lineHeight: 1.45,
                  }}
                >
                  {config.annualDiscountCopy}
                </Text>
              </Stack>
            </AnimatedContent>

            {/* Tier Cards */}
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="md" mb={32}>
              {localizedTiers.map((tier, i) => (
                <AnimatedContent key={tier.id} direction="up" distance={25} delay={i * 0.1}>
                  <TierCard
                    tier={tier}
                    isDark={isDark}
                    billingCycle={billingCycle}
                    annualBonusPct={config.annualBonusPct}
                    currentPlanId={currentPlanId}
                    autoBuild={autoBuild}
                  />
                </AnimatedContent>
              ))}
            </SimpleGrid>

            {/* Teams callout: only once team features exist (seats, shared
                workspace, shared pool). Until then, a contact line. */}
            {TEAMS_PLAN_ENABLED ? (
              <>
            <AnimatedContent direction="up" distance={25} delay={0.3}>
              <Box
                mb={80}
                p="xl"
                style={{
                  backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)',
                  border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`,
                  borderRadius: 16,
                  backdropFilter: 'blur(8px)',
                  transition: 'all 0.3s cubic-bezier(0.25, 0.1, 0.25, 1)',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.border = '1px solid rgba(59,130,246,0.2)';
                  e.currentTarget.style.transform = 'translateY(-2px)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.border = `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`;
                  e.currentTarget.style.transform = 'translateY(0)';
                }}
              >
                {stackTeams ? (
                  <Stack gap="md">
                    <Group gap={8} wrap="nowrap">
                      <Text size="sm" fw={600} c={isDark ? 'white' : 'black'}>{t('teams.name')}</Text>
                      <Badge size="xs" variant="light" color="blue" style={{ textTransform: 'none' }}>{t('teams.badge')}</Badge>
                      {currentPlanId === 'teams' && (
                        <Badge size="xs" variant="light" color="teal" style={{ textTransform: 'none' }}>Current plan</Badge>
                      )}
                    </Group>

                    <Stack gap={4}>
                      <Group gap={6} align="baseline" wrap="nowrap">
                        <Text size="2.5rem" fw={800} c={isDark ? 'white' : 'black'} style={{ lineHeight: 1 }}>
                          ${teamsFounder}
                        </Text>
                        <Text size="xs" c="dimmed">{t('billing.perMonth')}</Text>
                      </Group>
                      <Text size="10px" fw={600} style={{ color: '#3b82f6', letterSpacing: 0, textTransform: 'uppercase' }}>
                        Introductory beta price
                      </Text>
                      <Text size="10px" c="dimmed" style={{ letterSpacing: 0 }}>
                        {isAnnual
                          ? t('billing.billedAnnuallyPerSeatCompact', {
                              amount: (teamsFounder * 12).toLocaleString(),
                              seatPrice: (teamsFounder / 5).toFixed(2),
                            })
                          : t('billing.billedMonthlyPerSeatCompact', {
                              seatPrice: (teamsFounder / 5).toFixed(2),
                            })}
                      </Text>
                    </Stack>

                    <Text size="xs" style={{ color: isDark ? '#9a9a9a' : '#666', lineHeight: 1.6 }}>
                      {t('teams.description')}
                    </Text>

                  </Stack>
                ) : (
                  <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xl">
                    <Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
                      <Group gap={8} wrap="nowrap">
                        <Text size="md" fw={700} c={isDark ? 'white' : 'black'}>{t('teams.name')}</Text>
                        <Badge size="xs" variant="light" color="blue" style={{ textTransform: 'none' }}>{t('teams.badge')}</Badge>
                        {currentPlanId === 'teams' && (
                          <Badge size="xs" variant="light" color="teal" style={{ textTransform: 'none' }}>Current plan</Badge>
                        )}
                      </Group>
                      <Text size="xs" style={{ color: isDark ? '#9a9a9a' : '#666', lineHeight: 1.6 }}>
                        {t('teams.description')}
                      </Text>
                    </Stack>
                    <Stack gap={4} align="flex-end" style={{ flexShrink: 0 }}>
                      <Group gap={6} align="baseline" wrap="nowrap">
                        <Text size="2rem" fw={800} c={isDark ? 'white' : 'black'} style={{ lineHeight: 1 }}>
                          ${teamsFounder}
                        </Text>
                        <Text size="xs" c="dimmed">{t('billing.perMonth')}</Text>
                      </Group>
                      <Text size="10px" fw={600} style={{ color: '#3b82f6', letterSpacing: 0, textTransform: 'uppercase' }}>
                        Introductory beta price
                      </Text>
                      <Text size="10px" c="dimmed" style={{ letterSpacing: 0 }}>
                        {isAnnual
                          ? t('billing.billedAnnuallyPerSeat', {
                              amount: (teamsFounder * 12).toLocaleString(),
                              seatPrice: (teamsFounder / 5).toFixed(2),
                            })
                          : t('billing.billedMonthlyPerSeat', {
                              seatPrice: (teamsFounder / 5).toFixed(2),
                            })}
                      </Text>
                    </Stack>
                  </Group>
                )}

                <Divider my="md" style={{ borderColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)' }} />

                <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm" mb="md">
                  <Group gap={6} wrap="nowrap">
                    <Text size="xs" c="dimmed">{t('teams.metrics.seats')}</Text>
                    <Text size="xs" fw={700} c={isDark ? 'white' : 'black'}>{t('teams.metrics.upToSeats', { count: 5 })}</Text>
                  </Group>
                  <Group gap={6} wrap="nowrap">
                    <Tooltip
                      label={t('teams.tooltips.projects')}
                      position="top"
                      withArrow
                      multiline
                      w={300}
                      offset={4}
                      styles={themedTooltipStyles(isDark)}
                    >
                      <Text size="xs" c="dimmed" style={{ cursor: 'help', borderBottom: `1px dotted ${isDark ? '#555' : '#aaa'}` }}>
                        {t('metrics.projects')}
                      </Text>
                    </Tooltip>
                    <Text size="xs" fw={700} c={isDark ? 'white' : 'black'}>{t('teams.metrics.unlimitedShared')}</Text>
                  </Group>
                  <Group gap={6} wrap="nowrap">
                    <Tooltip
                      label={autoBuild ? t('teams.tooltips.builds', { credits: autoBuild.median }) : MEASURED_FALLBACK}
                      position="top"
                      withArrow
                      multiline
                      w={320}
                      offset={4}
                      styles={themedTooltipStyles(isDark)}
                    >
                      <Text size="xs" c="dimmed" style={{ cursor: 'help', borderBottom: `1px dotted ${isDark ? '#555' : '#aaa'}` }}>
                        {t('teams.metrics.builds')}
                      </Text>
                    </Tooltip>
                    <Text size="xs" fw={700} c={isDark ? 'white' : 'black'}>
                      {autoBuild
                        ? `~${approxBuilds(teamsCredits, autoBuild.median).toLocaleString()}`
                        : <Anchor component={Link} href={MODELS_LINK.href} size="xs">{MODELS_LINK.label}</Anchor>}
                    </Text>
                  </Group>
                  <Group gap={6} wrap="nowrap">
                    <Tooltip
                      label={t('teams.tooltips.credits')}
                      position="top"
                      withArrow
                      multiline
                      w={300}
                      offset={4}
                      styles={themedTooltipStyles(isDark)}
                    >
                      <Text size="xs" c="dimmed" style={{ cursor: 'help', borderBottom: `1px dotted ${isDark ? '#555' : '#aaa'}` }}>
                        {t('teams.metrics.credits')}
                      </Text>
                    </Tooltip>
                    <Text size="xs" fw={700} c={isDark ? 'white' : 'black'}>{teamsCredits.toLocaleString()}</Text>
                    {isAnnual && (
                      <Badge size="xs" variant="light" color="blue" style={{ textTransform: 'none', fontWeight: 600 }}>
                        +{config.annualBonusPct}%
                      </Badge>
                    )}
                  </Group>
                </SimpleGrid>

                <Divider my="md" style={{ borderColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)' }} />

                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" mb="lg">
                  {teamsFeatures.map((f) => (
                    <Group key={f.label} gap={8} wrap="nowrap" align="flex-start">
                      <IconCheck size={14} color="#3b82f6" style={{ flexShrink: 0, marginTop: 2 }} />
                      <Text size="xs" c="dimmed" style={{ flex: 1 }}>{f.label}</Text>
                      {f.wip && (
                        <HoverCard width={300} shadow="md" position="top" withArrow openDelay={150} radius="md">
                          <HoverCard.Target>
                            <Badge
                              size="xs"
                              variant="light"
                              color="orange"
                              role="button"
                              tabIndex={0}
                              aria-label={t('badges.betaAria', { label: f.label })}
                              style={{ cursor: 'help', textTransform: 'none', flexShrink: 0 }}
                            >
                              {t('badges.beta')}
                            </Badge>
                          </HoverCard.Target>
                          <HoverCard.Dropdown>
                            <Stack gap={4}>
                              <Text size="xs" fw={700}>{f.label}</Text>
                              <Divider />
                              <Text size="xs" c="dimmed" style={{ lineHeight: 1.55 }}>{f.wip}</Text>
                            </Stack>
                          </HoverCard.Dropdown>
                        </HoverCard>
                      )}
                    </Group>
                  ))}
                </SimpleGrid>

                {stackTeams ? (
                  <Stack gap="sm">
                    <Button
                      component={Link}
                      href={teamsAction.href}
                      size="md"
                      variant="filled"
                      color="blue"
                      fullWidth
                    >
                      {teamsAction.label}
                    </Button>
                    <Text size="10px" c="dimmed" ta="center" style={{ fontStyle: 'italic' }}>
                      {t('teams.enterprise')}
                    </Text>
                  </Stack>
                ) : (
                  <Group justify="space-between" align="center" wrap="wrap" gap="sm">
                    <Text size="10px" c="dimmed" style={{ fontStyle: 'italic', flex: 1, minWidth: 200 }}>
                      {t('teams.enterprise')}
                    </Text>
                    <Button
                      component={Link}
                      href={teamsAction.href}
                      size="sm"
                      variant="filled"
                      color="blue"
                    >
                      {teamsAction.label}
                    </Button>
                  </Group>
                )}
              </Box>
            </AnimatedContent>
              </>
            ) : (
              <Text ta="center" size="sm" c="dimmed" mb={80}>
                Need a plan for a team?{' '}
                <Anchor href={`mailto:${CONTACT_EMAIL}?subject=Team%20plan`} underline="always">Email us</Anchor>{' '}
                and we&apos;ll set one up with you.
              </Text>
            )}

            {/* Payment methods */}
            <Group justify="center" gap="xl" mb={80} wrap="wrap">
              <Text size="xs" c="dimmed">Stripe</Text>
            </Group>

            {/* How billing works — placed after the pricing cards so it
                frames the terms ("project", "build", "turn", "credit") users
                have just seen, and leads directly into the per-model credit
                table. */}
            <AnimatedContent direction="up" distance={20}>
              <Box
                mb={60}
                p="xl"
                maw={760}
                mx="auto"
                style={{
                  backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)',
                  border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`,
                  borderRadius: 16,
                  backdropFilter: 'blur(8px)',
                }}
              >
                <Stack gap={4} align="center" mb="md">
                  <Text
                    size="10px"
                    fw={700}
                    style={{ color: '#3b82f6', letterSpacing: 0, textTransform: 'uppercase' }}
                  >
                    {t('billingExplainer.eyebrow')}
                  </Text>
                  <Title order={2} size="1.3rem" fw={700} ta="center" c={isDark ? 'white' : 'black'}>
                    {t('billingExplainer.title')}
                  </Title>
                  <Text size="sm" c="dimmed" ta="center" maw={520}>
                    {t('billingExplainer.description')}
                  </Text>
                </Stack>

                <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
                  {billingSteps.map((step) => (
                    <Box
                      key={step.kicker}
                      p="md"
                      style={{
                        backgroundColor: isDark ? 'rgba(59,130,246,0.04)' : 'rgba(59,130,246,0.03)',
                        border: `1px solid ${isDark ? 'rgba(59,130,246,0.15)' : 'rgba(59,130,246,0.12)'}`,
                        borderRadius: 12,
                      }}
                    >
                      <Text
                        size="10px"
                        fw={700}
                        mb={4}
                        style={{ color: '#3b82f6', letterSpacing: 0, textTransform: 'uppercase' }}
                      >
                        {step.kicker}
                      </Text>
                      <Text size="sm" fw={600} c={isDark ? 'white' : 'black'} mb={2}>
                        {step.title}
                      </Text>
                      <Text size="xs" c="dimmed" style={{ lineHeight: 1.55 }}>
                        {step.body}
                      </Text>
                    </Box>
                  ))}
                </SimpleGrid>

                <Text size="xs" c="dimmed" ta="center" mt="md" style={{ fontStyle: 'italic' }}>
                  {t('billingExplainer.rule')}
                </Text>
              </Box>
            </AnimatedContent>

            {/* Model costs */}
            <Box mb={80}>
              <Title order={2} size="1.5rem" fw={700} ta="center" c={isDark ? 'white' : 'black'} mb="xs">
                {t('modelCosts.title')}
              </Title>
              <Text size="sm" c="dimmed" ta="center" mb="lg" maw={440} mx="auto">
                {t('modelCosts.description')}
              </Text>

              <Box
                style={{
                  backgroundColor: isDark ? '#111' : '#f8f8f8',
                  border: `1px solid ${isDark ? '#1a1630' : '#e5e5e5'}`,
                  borderRadius: 8,
                  overflowX: 'auto',
                }}
              >
                <Table>
                  <Table.Thead>
                    <Table.Tr style={{ borderBottom: `1px solid ${isDark ? '#1a1630' : '#e5e5e5'}` }}>
                      <Table.Th style={{ color: isDark ? '#9ca3af' : '#666', fontWeight: 500, fontSize: 12, padding: '10px 16px' }}>{t('modelCosts.columns.model')}</Table.Th>
                      <Table.Th style={{ color: isDark ? '#9ca3af' : '#666', fontWeight: 500, fontSize: 12, padding: '10px 16px' }}>{t('modelCosts.columns.provider')}</Table.Th>
                      <Table.Th style={{ color: isDark ? '#9ca3af' : '#666', fontWeight: 500, fontSize: 12, padding: '10px 16px', textAlign: 'right' }}>{t('modelCosts.columns.credits')}</Table.Th>
                      <Table.Th style={{ color: isDark ? '#9ca3af' : '#666', fontWeight: 500, fontSize: 12, padding: '10px 16px' }}>{t('modelCosts.columns.tier')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {modelCosts.map((m) => (
                      <Table.Tr key={m.model} style={{ borderBottom: `1px solid ${isDark ? '#161616' : '#f0f0f0'}` }}>
                        <Table.Td style={{ padding: '8px 16px' }}>
                          <Text size="sm" c={isDark ? 'white' : 'black'} fw={500}>{m.model}</Text>
                        </Table.Td>
                        <Table.Td style={{ padding: '8px 16px' }}>
                          <Text size="sm" c="dimmed">{m.provider}</Text>
                        </Table.Td>
                        <Table.Td style={{ padding: '8px 16px', textAlign: 'right' }}>
                          <Text size="sm" fw={600} c={isDark ? 'white' : 'black'}>
                            {m.credits === null ? '—' : m.credits.toLocaleString()}
                          </Text>
                        </Table.Td>
                        <Table.Td style={{ padding: '8px 16px' }}>
                          <Badge
                            size="sm"
                            variant="light"
                            color={m.tier === 'Auto' ? 'teal' : m.tier === 'Open Weight' ? 'blue' : 'orange'}
                          >
                            {t(`modelCosts.tiers.${m.tier === 'Open Weight' ? 'openWeight' : m.tier.toLowerCase()}`)}
                          </Badge>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Box>
            </Box>

            {/* FAQ */}
            <Box mb={60}>
              <Text size="xs" fw={600} ta="center" mb={8} style={{ color: '#3b82f6', letterSpacing: 0, textTransform: 'uppercase' }}>
                {t('faq.eyebrow')}
              </Text>
              <Title order={2} size="1.75rem" fw={800} ta="center" c={isDark ? 'white' : 'black'} mb={48} style={{ letterSpacing: 0 }}>
                {t('faq.title')}
              </Title>

              <Container size="sm" px={0}>
                <Accordion
                  variant="separated"
                  chevronPosition="right"
                  chevronSize={18}
                  multiple
                  styles={{
                    item: {
                      backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)',
                      border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`,
                      borderRadius: 14,
                      backdropFilter: 'blur(8px)',
                      overflow: 'hidden',
                      transition: 'border-color 0.25s cubic-bezier(0.25, 0.1, 0.25, 1), background-color 0.25s',
                    },
                    control: {
                      padding: '18px 20px',
                      transition: 'background-color 0.2s',
                    },
                    label: {
                      padding: 0,
                      fontSize: 14,
                      fontWeight: 600,
                      letterSpacing: 0,
                      color: isDark ? '#fff' : '#0a0a0a',
                    },
                    chevron: {
                      color: isDark ? '#777' : '#999',
                      transition: 'transform 0.25s cubic-bezier(0.25, 0.1, 0.25, 1), color 0.2s',
                    },
                    panel: {
                      padding: 0,
                    },
                    content: {
                      padding: '0 20px 18px',
                    },
                  }}
                >
                  {faqItems.map((item, i) => (
                    <Accordion.Item key={i} value={`faq-${i}`}>
                      <Accordion.Control>
                        {item.q}
                      </Accordion.Control>
                      <Accordion.Panel>
                        <Box
                          style={{
                            borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)'}`,
                            paddingTop: 14,
                          }}
                        >
                          <Text
                            size="sm"
                            style={{
                              lineHeight: 1.7,
                              color: isDark ? '#bbb' : '#555',
                            }}
                          >
                            {item.a}
                            {item.link && (
                              <>
                                {' '}
                                <Anchor component={Link} href={item.link.href} size="sm">{item.link.label}</Anchor>
                              </>
                            )}
                          </Text>
                        </Box>
                      </Accordion.Panel>
                    </Accordion.Item>
                  ))}
                </Accordion>
              </Container>
            </Box>

            {/* CTA */}
            <Box ta="center" pb={40}>
              <Text size="md" c="dimmed" mb="md">
                {t('finalCta.description')}
              </Text>
              <Button
                component={Link}
                href="/workspace"
                size="md"
                variant="filled"
                color="blue"
              >
                {t('finalCta.button')}
              </Button>
            </Box>
          </Container>
        </Box>
      </Box>
    </MarketingLayout>
  );
}
