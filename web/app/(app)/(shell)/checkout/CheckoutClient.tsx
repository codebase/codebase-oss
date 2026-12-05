'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useQuery } from 'convex/react';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Container,
  Divider,
  Grid,
  Group,
  Loader,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import { getBackendAuthToken } from '@/lib/backendAuth';
import {
  IconCheck,
  IconLock,
  IconArrowRight,
  IconArrowLeft,
  IconInfoCircle,
  IconSparkles,
  IconBolt,
} from '@tabler/icons-react';
import Link from 'next/link';

import { api } from '@/convex/_generated/api';
import { getBackendHttpBase } from '@/lib/backend';
import { useQaBypass } from '@/lib/useQaBypass';
import {
  DEFAULT_CONFIG,
  approxBuilds,
  convexPlanToTier,
  findDefaultTier,
  type TierRenderable,
} from '@/app/(app)/pricing/_lib/config';

type BillingCycle = 'monthly' | 'annual';

// Canonical tier ordering. Upsells render the next 2 tiers above the
// current one, so:
//   starter → builder, pro
//   builder → pro, teams
//   pro     → teams
// Teams is included as a legit upsell ceiling; Pro users who need
// shared credits / real-time collab land there.
// Teams stays out until team features exist; the backend refuses it too.
const TEAMS_PLAN_ENABLED = process.env.NEXT_PUBLIC_TEAMS_PLAN_ENABLED === 'true';
const TIER_ORDER = ['free', 'starter', 'builder', 'pro', 'teams'] as const;
const SUPPORTED_PLANS = new Set(['starter', 'builder', 'pro', ...(TEAMS_PLAN_ENABLED ? ['teams'] : [])]);

export function CheckoutClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const { isBypassSession, isQaBypassSession, bypassExternalId } = useQaBypass();
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';

  const planId = (searchParams?.get('plan') ?? '').toLowerCase();
  const initialCycle: BillingCycle = searchParams?.get('cycle') === 'annual' ? 'annual' : 'monthly';
  // Stripe's cancel_url brings the buyer back here with ?billing=cancelled.
  const checkoutCancelled = searchParams?.get('billing') === 'cancelled';
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(initialCycle);
  const [qaProceed, setQaProceed] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);

  const planRows = useQuery(api.admin.plans.listPublic, {});
  const planRow = useMemo(
    () => planRows?.find((p) => p.planId === planId) ?? null,
    [planRows, planId],
  );
  // Fall back to the in-file default tier when Convex is empty, still
  // loading, or missing this plan — matches the pattern /pricing uses so
  // /checkout is always renderable even on a fresh DB.
  const fallbackTier = useMemo(() => findDefaultTier(planId), [planId]);
  const tier: TierRenderable | null = useMemo(
    () => {
      const resolved = planRow ? convexPlanToTier(planRow) : fallbackTier;
      if (!resolved || !fallbackTier) return resolved;
      // Operational quotas/prices come from Convex. Product copy ships with
      // the app so stale seeded labels cannot contradict the billing contract.
      return { ...resolved, features: fallbackTier.features };
    },
    [planRow, fallbackTier],
  );

  const externalId =
    session?.user?.id || session?.user?.email || (isBypassSession ? bypassExternalId ?? '' : '');

  // Auth gate — bounce to /login and come back. QA / dev bypass sessions
  // skip the redirect; billing is sensitive, so we still require an
  // explicit "Continue as QA" acknowledgement (qaProceed) before allowing
  // a hosted Stripe Checkout redirect for bypass sessions.
  useEffect(() => {
    if (status !== 'unauthenticated') return;
    if (isBypassSession) return;
    const returnPath = `/checkout?plan=${encodeURIComponent(planId)}&cycle=${billingCycle}`;
    router.replace(`/login?redirect=${encodeURIComponent(returnPath)}`);
  }, [status, isBypassSession, planId, billingCycle, router]);

  const handleCheckout = async () => {
    if (!externalId || checkoutLoading) return;
    setCheckoutError(null);
    setCheckoutLoading(true);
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
          email: session?.user?.email,
          planId,
          billingCycle,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        throw new Error(data.message || data.error || 'Unable to start checkout');
      }
      window.location.assign(data.url);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Checkout unavailable');
      setCheckoutLoading(false);
    }
  };

  if (!planId || !SUPPORTED_PLANS.has(planId)) {
    return (
      <>
        <Container size="md" py="xl">
          <Alert color="yellow" title="Missing plan">
            No plan selected.{' '}
            <Link href="/pricing" style={{ textDecoration: 'underline' }}>Back to pricing</Link>.
          </Alert>
        </Container>
      </>
    );
  }

  if (status === 'loading' || (status === 'authenticated' && !tier)) {
    return (
      <>
        <Container size="md" py="xl">
          <Stack align="center" gap="sm" py={80}>
            <Loader size="sm" />
            <Text size="sm" c="dimmed">Loading your plan…</Text>
          </Stack>
        </Container>
      </>
    );
  }

  if (status === 'unauthenticated' && !isBypassSession) {
    return (
      <>
        <Container size="md" py="xl">
          <Stack align="center" gap="sm" py={80}>
            <Loader size="sm" />
            <Text size="sm" c="dimmed">Redirecting to sign in…</Text>
          </Stack>
        </Container>
      </>
    );
  }

  if (!tier) return null;

  const annualBonusPct = DEFAULT_CONFIG.annualBonusPct;
  const prices = tier.pricing[billingCycle];
  const founderPerMonth = prices.founder;
  const bonusMultiplier = billingCycle === 'annual' ? 1 + annualBonusPct / 100 : 1;
  const effectiveCredits = Math.round(tier.credits * bonusMultiplier);
  const monthlyFounderAlt = tier.pricing.monthly.founder;
  const annualFounderAlt = tier.pricing.annual.founder;
  const annualSavingsPerYear =
    monthlyFounderAlt > 0 && annualFounderAlt > 0
      ? Math.max(0, Math.round((monthlyFounderAlt - annualFounderAlt) * 12))
      : 0;

  const totalToday = billingCycle === 'annual' ? founderPerMonth * 12 : founderPerMonth;
  const subtitle = billingCycle === 'annual' ? `Billed annually · $${totalToday.toLocaleString()}/yr` : 'Billed monthly';

  const cycles = billingCycle === 'annual' ? 12 : 1;
  const grandTotal = founderPerMonth * cycles;
  const contactEmail = session?.user?.email ?? (isQaBypassSession ? `qa+${bypassExternalId?.replace(/^qa-/, '')}@codebase.design` : '');

  return (
    <>
      <Container size="xl" py="xl">
        {/* ── Header row ─────────────────────────────────── */}
        <Group justify="space-between" align="center" mb="xl" wrap="nowrap">
          <Anchor component={Link} href="/pricing" size="sm" c="dimmed" style={{ textDecoration: 'none' }}>
            <Group gap={6}>
              <IconArrowLeft size={14} />
              <Text size="sm">Back to pricing</Text>
            </Group>
          </Anchor>
          <Group gap={6}>
            <IconLock size={12} color="#888" />
            <Text size="xs" c="dimmed">Secure checkout</Text>
          </Group>
        </Group>

        <Stack gap={4} mb="lg">
          <Title order={2} fw={700}>Checkout</Title>
          <Text size="sm" c="dimmed">
            Review your plan here, then complete payment securely on Stripe.
          </Text>
        </Stack>

        <Grid gutter="xl" align="flex-start">
          {/* ── Left: form column ─────────────────────────── */}
          <Grid.Col span={{ base: 12, md: 7 }}>
            <Paper
              p="xl"
              radius="lg"
              withBorder
              style={{
                // Glass-focus treatment — this is the interactive card,
                // so it gets the brighter surface + blur + elevated shadow
                // that the right-side summary deliberately skips. Subtle
                // blue-violet tint hints at the primary action.
                background: isDark
                  ? 'linear-gradient(135deg, rgba(59,130,246,0.045), rgba(139,92,246,0.025) 55%, rgba(255,255,255,0.015))'
                  : 'linear-gradient(135deg, rgba(59,130,246,0.04), rgba(139,92,246,0.02) 55%, rgba(255,255,255,0.7))',
                backdropFilter: 'blur(24px)',
                WebkitBackdropFilter: 'blur(24px)',
                borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)',
                boxShadow: isDark
                  ? '0 20px 60px rgba(0,0,0,0.45), 0 1px 0 rgba(255,255,255,0.05) inset'
                  : '0 16px 48px rgba(15,23,42,0.1), 0 1px 0 rgba(255,255,255,0.6) inset',
              }}
            >
            <Stack gap="xl">
              {/* Contact */}
              <FormSection number={1} title="Contact">
                <TextInput
                  size="md"
                  placeholder="you@example.com"
                  value={contactEmail}
                  readOnly
                  label="Email"
                  description="Receipt and subscription emails go here."
                />
              </FormSection>

              {/* Billing cycle */}
              <FormSection
                number={2}
                title="Billing cycle"
                trailing={
                  billingCycle === 'annual' && annualSavingsPerYear > 0 ? (
                    <Badge color="blue" variant="light" size="sm">
                      Save ${annualSavingsPerYear.toLocaleString()}/yr
                    </Badge>
                  ) : null
                }
              >
                <Stack gap={8}>
                  <SegmentedControl
                    fullWidth
                    size="md"
                    value={billingCycle}
                    onChange={(val) => setBillingCycle(val as BillingCycle)}
                    data={[
                      { value: 'monthly', label: 'Monthly' },
                      { value: 'annual', label: 'Annual' },
                    ]}
                  />
                  <Text size="xs" c="dimmed">{subtitle}</Text>
                  {billingCycle === 'monthly' && annualSavingsPerYear > 0 && (
                    <UpsellRow
                      onSwitch={() => setBillingCycle('annual')}
                      annualSavings={annualSavingsPerYear}
                      bonusPct={annualBonusPct}
                    />
                  )}
                </Stack>
              </FormSection>

              {/* Payment */}
              <FormSection number={3} title="Payment">
                {isBypassSession && !qaProceed ? (
                  <Alert color="yellow" icon={<IconInfoCircle size={16} />}>
                    <Stack gap="xs">
                      <Text size="sm" fw={600}>
                        {isQaBypassSession ? 'QA session detected' : 'Dev bypass session'}
                      </Text>
                      <Text size="xs" c="dimmed">
                        Billing is sensitive, so we won't open Stripe Checkout without explicit
                        acknowledgement. Use Stripe test card{' '}
                        <Text span style={{ fontFamily: 'monospace' }}>4242 4242 4242 4242</Text>
                        {' '}with any future expiry and CVC.
                      </Text>
                      <Button size="xs" variant="light" color="yellow" onClick={() => setQaProceed(true)} fullWidth>
                        Continue as {isQaBypassSession ? 'QA tester' : 'dev bypass'}
                      </Button>
                    </Stack>
                  </Alert>
                ) : (
                  <Stack gap="sm">
                    {checkoutCancelled && !checkoutError && (
                      <Alert color="yellow" icon={<IconInfoCircle size={14} />} title="Checkout cancelled">
                        No charge was made. You can pick up where you left off below.
                      </Alert>
                    )}
                    {checkoutError && (
                      <Alert color="red" icon={<IconInfoCircle size={14} />}>
                        {checkoutError}
                      </Alert>
                    )}
                    <Button
                      fullWidth
                      size="md"
                      color="blue"
                      loading={checkoutLoading}
                      disabled={!externalId}
                      rightSection={<IconArrowRight size={16} />}
                      onClick={handleCheckout}
                    >
                      Continue to Stripe · ${grandTotal.toLocaleString()}
                    </Button>
                    <Text size="10px" c="dimmed" ta="center">
                      You will review the recurring charge before subscribing.
                    </Text>
                  </Stack>
                )}
              </FormSection>

              <Group gap={8} justify="center" pt="xs">
                <IconLock size={12} color="#888" />
                <Text size="11px" c="dimmed">
                  Secured by Stripe · Manage or cancel renewal from Settings
                </Text>
              </Group>
            </Stack>
            </Paper>
          </Grid.Col>

          {/* ── Right: order summary (sticky) ─────────────── */}
          <Grid.Col span={{ base: 12, md: 5 }}>
            <Box style={{ position: 'sticky', top: 24 }}>
              <OrderSummary
                tier={tier}
                billingCycle={billingCycle}
                cycles={cycles}
                founderPerMonth={founderPerMonth}
                grandTotal={grandTotal}
                annualBonusPct={annualBonusPct}
                effectiveCredits={effectiveCredits}
                isDark={isDark}
              />
            </Box>
          </Grid.Col>
        </Grid>

        {/* ── Below: tier upsells ───────────────────────────── */}
        <TierUpsells
          currentPlanId={planId}
          billingCycle={billingCycle}
          annualBonusPct={annualBonusPct}
          onSelect={(nextPlanId) => {
            const nextPath = `/checkout?plan=${encodeURIComponent(nextPlanId)}&cycle=${billingCycle}`;
            router.push(nextPath);
          }}
          isDark={isDark}
        />
      </Container>
    </>
  );
}

// ─── Numbered form section (Shopify-style step header) ──────────────

function FormSection({
  number,
  title,
  trailing,
  children,
}: {
  number: number;
  title: string;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Stack gap="sm">
      <Group justify="space-between" align="center" wrap="nowrap">
        <Group gap={10} wrap="nowrap">
          <Box
            style={{
              width: 22,
              height: 22,
              borderRadius: '50%',
              background: 'rgba(59,130,246,0.15)',
              color: '#60a5fa',
              fontSize: 11,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {number}
          </Box>
          <Text size="md" fw={700}>{title}</Text>
        </Group>
        {trailing}
      </Group>
      <Box pl={32}>{children}</Box>
    </Stack>
  );
}

// ─── Order summary (Shopify-style sticky right rail) ────────────────

function OrderSummary({
  tier,
  billingCycle,
  cycles,
  founderPerMonth,
  grandTotal,
  annualBonusPct,
  effectiveCredits,
  isDark,
}: {
  tier: TierRenderable;
  billingCycle: BillingCycle;
  cycles: number;
  founderPerMonth: number;
  grandTotal: number;
  annualBonusPct: number;
  effectiveCredits: number;
  isDark: boolean;
}) {
  const cycleSuffix = billingCycle === 'annual' ? '/yr' : '/mo';

  return (
    <Paper
      p="lg"
      radius="md"
      withBorder
      style={{
        // Warm obsidian tint, subtle blue-violet lift — picks up the
        // Antigravity/Stripe-style "focused dark" aesthetic without
        // competing with the left form's glass panel.
        background: isDark
          ? 'linear-gradient(180deg, rgba(20,22,34,0.6), rgba(12,13,20,0.6))'
          : 'rgba(0,0,0,0.015)',
        borderColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.1)',
      }}
    >
      <Stack gap="md">
        {/* Line item — the plan */}
        <Group align="flex-start" gap="md" wrap="nowrap">
          <Box
            style={{
              position: 'relative',
              width: 48,
              height: 48,
              borderRadius: 12,
              background: 'linear-gradient(135deg, rgba(59,130,246,0.35), rgba(168,85,247,0.3) 55%, rgba(236,72,153,0.2))',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              // Subtle spectrum glow behind the mark, Antigravity-style
              boxShadow: '0 8px 24px rgba(139,92,246,0.25), 0 0 0 1px rgba(255,255,255,0.06) inset',
            }}
          >
            <IconBolt size={22} color="#e0e7ff" />
          </Box>
          <Stack gap={2} style={{ flex: 1 }}>
            <Group gap={6} align="center" wrap="nowrap">
              <Text fw={700} size="md">Codebase {tier.name}</Text>
              {tier.highlighted && <Badge color="blue" variant="filled" size="xs">Popular</Badge>}
            </Group>
            <Text size="xs" c="dimmed">
              {billingCycle === 'annual' ? 'Annual subscription · 12 months' : 'Monthly subscription'}
            </Text>
            <Text size="xs" c="dimmed">
              {effectiveCredits.toLocaleString()} credits a month · about {approxBuilds(effectiveCredits).toLocaleString()} builds
            </Text>
          </Stack>
          <Text fw={700} size="md">
            ${(founderPerMonth * cycles).toLocaleString()}
          </Text>
        </Group>

        <Divider />

        <Group gap={8} wrap="nowrap" align="flex-start">
          <IconCheck size={14} color="#60a5fa" style={{ marginTop: 2, flexShrink: 0 }} />
          <Text size="12px" c="dimmed">
            Introductory beta price is applied automatically. No promo code required.
          </Text>
        </Group>

        <Divider />

        {/* Totals breakdown */}
        <Stack gap={6}>
          <LineItemRow
            label={cycles > 1 ? `Annual plan · $${founderPerMonth}/mo × ${cycles}` : 'Monthly plan'}
            value={`$${grandTotal.toLocaleString()}`}
          />
          {billingCycle === 'annual' && (
            <LineItemRow
              label="Annual bonus"
              value={`+${annualBonusPct}% builds & credits`}
              accent="green"
              hint="Applied automatically on annual. Your monthly credit grant gets the uplift."
            />
          )}
        </Stack>

        <Divider />

        {/* Grand total */}
        <Group justify="space-between" align="baseline">
          <Text size="sm" fw={600}>Total due today</Text>
          <Group gap={6} align="baseline">
            <Text size="xs" c="dimmed">USD</Text>
            <Text size="xl" fw={800}>${grandTotal.toLocaleString()}</Text>
          </Group>
        </Group>
        <Text size="11px" c="dimmed" mt={-8}>
          {cycleSuffix === '/yr'
            ? `Renews at $${grandTotal.toLocaleString()}/year until canceled.`
            : `Renews at $${founderPerMonth.toLocaleString()}/month until canceled.`}
        </Text>

        <Divider />

        {/* What's included */}
        <Stack gap={6}>
          <Text size="11px" c="dimmed" tt="uppercase" style={{ letterSpacing: 0 }}>
            What's included
          </Text>
          {tier.features.map((f) => (
            <Group key={f.label} gap={6} wrap="nowrap" align="flex-start">
              <IconCheck size={13} color="#60a5fa" style={{ flexShrink: 0, marginTop: 3 }} />
              <Text size="13px" style={{ flex: 1 }}>{f.label}</Text>
              {f.wip && (
                <Tooltip label={f.wip} multiline w={240} withArrow>
                  <Badge size="xs" color="yellow" variant="light">Beta</Badge>
                </Tooltip>
              )}
            </Group>
          ))}
        </Stack>
      </Stack>
    </Paper>
  );
}

function LineItemRow({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: string;
  hint?: string;
  accent?: 'blue' | 'green';
}) {
  const color = accent === 'blue' ? '#60a5fa' : accent === 'green' ? '#34d399' : undefined;
  return (
    <Group justify="space-between" gap="xs" wrap="nowrap">
      <Group gap={4} wrap="nowrap">
        <Text size="13px" c={color ? undefined : 'dimmed'} style={color ? { color } : undefined}>
          {label}
        </Text>
        {hint && (
          <Tooltip label={hint} multiline w={240} withArrow>
            <IconInfoCircle size={12} style={{ color: '#888' }} />
          </Tooltip>
        )}
      </Group>
      <Text size="13px" fw={600} style={color ? { color } : undefined}>
        {value}
      </Text>
    </Group>
  );
}

// ─── Monthly→Annual nudge row ───────────────────────────────────────

function UpsellRow({
  onSwitch,
  annualSavings,
  bonusPct,
}: {
  onSwitch: () => void;
  annualSavings: number;
  bonusPct: number;
}) {
  return (
    <Paper
      p="xs"
      radius="sm"
      style={{
        backgroundColor: 'rgba(59,130,246,0.08)',
        border: '1px solid rgba(59,130,246,0.3)',
      }}
    >
      <Group justify="space-between" align="flex-start" gap="xs" wrap="wrap">
        <Text size="12px" fw={500} style={{ flex: '1 1 180px' }}>
          Switch to annual · save ${annualSavings.toLocaleString()}/yr + {bonusPct}% more builds & credits
        </Text>
        <Button
          size="compact-xs"
          variant="light"
          color="blue"
          onClick={onSwitch}
          rightSection={<IconArrowRight size={12} />}
          style={{ flexShrink: 0 }}
        >
          Switch
        </Button>
      </Group>
    </Paper>
  );
}

// ─── Tier upsell cards (below checkout) ─────────────────────────────
// Shows the next tier(s) up from the current selection with concrete
// deltas — extra builds/credits and the actual price difference.

function TierUpsells({
  currentPlanId,
  billingCycle,
  annualBonusPct,
  onSelect,
  isDark,
}: {
  currentPlanId: string;
  billingCycle: BillingCycle;
  annualBonusPct: number;
  onSelect: (planId: string) => void;
  isDark: boolean;
}) {
  const currentIdx = TIER_ORDER.indexOf(currentPlanId as (typeof TIER_ORDER)[number]);
  if (currentIdx < 0) return null;

  const currentTier = findDefaultTier(currentPlanId);
  if (!currentTier) return null;

  // Up to two upsell cards — the next tier and one higher — so we nudge
  // without overwhelming. Filters out the current tier and any tier at
  // or below it.
  const upsells = TIER_ORDER
    .filter((id) => id !== 'teams' || TEAMS_PLAN_ENABLED)
    .slice(currentIdx + 1)
    .slice(0, 2)
    .map((id) => findDefaultTier(id))
    .filter((t): t is TierRenderable => t !== null);

  if (upsells.length === 0) return null;

  return (
    <Box mt={64}>
      {/* Centered accent heading — borrows Antigravity's hero-title
          pattern: small eyebrow label, large gradient title, calm body. */}
      <Stack gap={6} mb="xl" align="center" ta="center">
        <Group gap={6} justify="center">
          <IconSparkles size={14} color="#60a5fa" />
          <Text size="10px" fw={700} tt="uppercase" c="dimmed" style={{ letterSpacing: 0 }}>
            Before you check out
          </Text>
        </Group>
        <Text
          fw={700}
          style={{
            fontSize: 24,
            lineHeight: 1.2,
            letterSpacing: 0,
            background: 'linear-gradient(135deg, #60a5fa 0%, #a78bfa 55%, #f472b6 100%)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            backgroundClip: 'text',
          }}
        >
          Get more, for less
        </Text>
        <Text size="sm" c="dimmed" maw={520}>
          Compare the next tiers before paying. Annual is optional and adds {annualBonusPct}% more monthly credits.
        </Text>
      </Stack>

      <Grid gutter="md">
        {upsells.map((t, _i, arr) => {
          // Single-card upsells (e.g. Pro → Teams) span the full row so
          // the card doesn't look orphaned. Two-card rows split evenly.
          const colSpan = arr.length === 1 ? 12 : { base: 12, sm: 6 };
          const currPrice = currentTier.pricing[billingCycle].founder;
          const upPrice = t.pricing[billingCycle].founder;
          const deltaPerMonth = upPrice - currPrice;
          const isTeamsUpsell = t.id === 'teams';

          // Teams is a different value prop (collab + shared pool), not
          // just "more credits" — render bullets tailored to it.
          const bullets = isTeamsUpsell
            ? [
                { icon: 'check' as const, text: 'Everything in Pro, for the whole team' },
                { icon: 'check' as const, text: 'Shared workspace · real-time collaboration' },
                { icon: 'check' as const, text: `${t.credits.toLocaleString()}-credit shared pool across seats` },
                { icon: 'check' as const, text: 'Centralized billing & admin controls' },
              ]
            : [
                {
                  icon: 'check' as const,
                  text: `+${(t.credits - currentTier.credits).toLocaleString()} credits/mo · ${t.credits.toLocaleString()} total`,
                },
                {
                  icon: 'check' as const,
                  text: `About ${approxBuilds(t.credits).toLocaleString()} builds a month (was ${approxBuilds(currentTier.credits).toLocaleString()})`,
                },
              ];

          return (
            <Grid.Col key={t.id} span={colSpan}>
              <UpsellCard isDark={isDark}>
                <Stack gap="sm" style={{ height: '100%' }}>
                  <Group justify="space-between" align="flex-start">
                    <Stack gap={2}>
                      <Group gap={6}>
                        <Text fw={700} size="md">Upgrade to {t.name}</Text>
                        {t.highlighted && <Badge color="blue" variant="light" size="xs">Most popular</Badge>}
                        {isTeamsUpsell && <Badge color="violet" variant="light" size="xs">For teams</Badge>}
                      </Group>
                      <Text size="xs" c="dimmed">
                        ${upPrice}/mo{billingCycle === 'annual' ? ' · billed yearly' : ''}
                        {deltaPerMonth > 0 && <Text span c="dimmed"> · +${deltaPerMonth}/mo vs {currentTier.name}</Text>}
                      </Text>
                    </Stack>
                    <Badge color="blue" variant="light" size="sm">Beta price</Badge>
                  </Group>

                  <Stack gap={4}>
                    {bullets.map((b, i) => (
                      <Group key={i} gap={6} wrap="nowrap" align="flex-start">
                        <IconCheck size={13} color="#60a5fa" style={{ flexShrink: 0, marginTop: 3 }} />
                        <Text size="13px">{b.text}</Text>
                      </Group>
                    ))}
                    {billingCycle === 'annual' && (
                      <Group gap={6} wrap="nowrap">
                        <IconSparkles size={13} color="#34d399" style={{ flexShrink: 0 }} />
                        <Text size="13px" style={{ color: '#34d399' }}>
                          +{annualBonusPct}% annual bonus on builds & credits
                        </Text>
                      </Group>
                    )}
                  </Stack>

                  <Box style={{ flex: 1 }} />

                  <Button
                    variant="light"
                    color="blue"
                    size="sm"
                    fullWidth
                    rightSection={<IconArrowRight size={14} />}
                    onClick={() => onSelect(t.id)}
                  >
                    Switch to {t.name}
                  </Button>
                </Stack>
              </UpsellCard>
            </Grid.Col>
          );
        })}
      </Grid>
    </Box>
  );
}

// Dimmed until hover, then lifts and brightens. Keeps the upsell row
// visible without competing with the primary checkout card for focus.
function UpsellCard({
  isDark,
  children,
}: {
  isDark: boolean;
  children: React.ReactNode;
}) {
  const [hover, setHover] = useState(false);
  return (
    <Paper
      p="md"
      radius="md"
      withBorder
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocusCapture={() => setHover(true)}
      onBlurCapture={() => setHover(false)}
      style={{
        backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)',
        borderColor: hover
          ? (isDark ? 'rgba(96,165,250,0.4)' : 'rgba(59,130,246,0.35)')
          : (isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'),
        height: '100%',
        opacity: hover ? 1 : 0.62,
        transform: hover ? 'translateY(-1px)' : 'translateY(0)',
        boxShadow: hover
          ? (isDark
              ? '0 12px 32px rgba(0,0,0,0.35), 0 0 0 1px rgba(96,165,250,0.15)'
              : '0 10px 28px rgba(59,130,246,0.1)')
          : 'none',
        transition: 'opacity 180ms ease, transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease',
        cursor: 'pointer',
      }}
    >
      {children}
    </Paper>
  );
}
