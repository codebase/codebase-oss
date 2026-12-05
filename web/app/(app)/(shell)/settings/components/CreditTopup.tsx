'use client';

/**
 * One-time credit top-up packs. Self-contained: fetches /billing/packs and
 * renders nothing until the operator has configured STRIPE_PRICE_TOPUP_* (so
 * the feature stays dark in prod until it's real). Buying redirects to Stripe
 * Checkout; the grant happens server-side on the verified webhook.
 */
import { useEffect, useState } from 'react';
import { Box, Text, Group, Stack, Button, Card, Badge } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { getBackendHttpBase } from '@/lib/backend';
import { getBackendAuthToken } from '@/lib/backendAuth';

type Pack = { id: string; credits: number; priceUsd: number; label: string };

export function CreditTopup() {
  const [packs, setPacks] = useState<Pack[]>([]);
  const [loading, setLoading] = useState(true);
  const [buying, setBuying] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`${getBackendHttpBase()}/billing/packs`);
        const data = await res.json();
        if (alive) setPacks(Array.isArray(data?.packs) ? data.packs : []);
      } catch {
        /* leave empty — section stays hidden */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  const buy = async (packId: string) => {
    setBuying(packId);
    try {
      const token = await getBackendAuthToken();
      const res = await fetch(`${getBackendHttpBase()}/billing/topup`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ packId }),
      });
      const data = await res.json();
      if (data?.url) {
        window.location.href = data.url;
      } else {
        notifications.show({ color: 'red', title: 'Top-up failed', message: data?.error || 'Unable to start checkout' });
        setBuying(null);
      }
    } catch {
      notifications.show({ color: 'red', title: 'Top-up failed', message: 'Could not reach billing service' });
      setBuying(null);
    }
  };

  // Hidden entirely until packs are configured.
  if (loading || packs.length === 0) return null;

  // Safe: packs.length > 0 is guaranteed above, so reduce without a seed won't throw.
  const best = packs.reduce((b, p) => (p.credits / p.priceUsd > b.credits / b.priceUsd ? p : b));

  return (
    <Box mb="xl">
      <Text fw={600} size="lg" mb={4}>Buy credits</Text>
      <Text size="sm" c="dimmed" mb="md">
        One-time packs. Credits never expire and stack on top of your plan&apos;s monthly allotment.
      </Text>
      <Group align="stretch" wrap="wrap" gap="md">
        {packs.map((p) => (
          <Card key={p.id} withBorder padding="lg" radius="md" style={{ minWidth: 150, flex: '1 1 150px', position: 'relative' }}>
            {p.id === best.id && packs.length > 1 && (
              <Badge color="green" variant="light" style={{ position: 'absolute', top: 10, right: 10 }}>Best value</Badge>
            )}
            <Stack gap={4} align="center">
              <Text fw={800} size="28px" lh={1.1}>{p.credits.toLocaleString()}</Text>
              <Text size="sm" c="dimmed">credits</Text>
              <Button
                onClick={() => buy(p.id)}
                loading={buying === p.id}
                disabled={!!buying && buying !== p.id}
                fullWidth
                mt="sm"
              >
                ${p.priceUsd}
              </Button>
            </Stack>
          </Card>
        ))}
      </Group>
    </Box>
  );
}
