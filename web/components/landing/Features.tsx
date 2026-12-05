'use client';

import { Container, Text, Title, SimpleGrid, Box, Stack, Group, ThemeIcon, HoverCard, Divider, useMantineColorScheme } from '@mantine/core';
import type { GroupProps } from '@mantine/core';
import type { ButtonHTMLAttributes, ComponentType } from 'react';

// Mantine's polymorphic typing doesn't infer native button attrs through
// `component="button"`, so alias Group with them for the comparison rows.
const ButtonGroup = Group as ComponentType<
  GroupProps & ButtonHTMLAttributes<HTMLButtonElement> & { component?: 'button' }
>;
import {
  IconBrain,
  IconPlayerPlay,
  IconMessage2,
  IconCode,
  IconShieldCheck,
  IconUsers,
  IconCheck,
  IconX,
} from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { AnimatedContent, CountUp, Aurora } from '@/components/effects';

const howItWorks = [
  {
    step: '01',
    key: 'describe',
  },
  {
    step: '02',
    key: 'watch',
  },
  {
    step: '03',
    key: 'iterate',
  },
] as const;

const features = [
  {
    key: 'openModels',
    icon: IconBrain,
  },
  {
    key: 'livePreview',
    icon: IconPlayerPlay,
  },
  {
    key: 'edits',
    icon: IconMessage2,
  },
  {
    key: 'stack',
    icon: IconCode,
  },
  {
    key: 'data',
    icon: IconShieldCheck,
  },
  {
    key: 'gallery',
    icon: IconUsers,
  },
] as const;

const comparisonData = [
  {
    key: 'openModels',
    us: true,
    them: false,
  },
  {
    key: 'modelLineup',
    us: 'openWeightLineup',
    them: 'singleVendor',
  },
  {
    key: 'cliDownload',
    us: 'alwaysFree',
    them: 'paidPlans',
  },
  {
    key: 'openSource',
    us: true,
    them: false,
  },
  {
    key: 'lockIn',
    us: 'none',
    them: 'yes',
  },
  {
    key: 'governed',
    us: true,
    them: false,
  },
  {
    key: 'voice',
    us: true,
    them: false,
  },
  {
    key: 'api',
    us: true,
    them: false,
  },
] as const;

// Only figures that stay true without a live data source. Provider counts
// drift with registry.js visibility, and the community prompt library is gone.
const stats = [
  { value: 0, prefix: '$', labelKey: 'start' },
  { value: 0, suffix: '', labelKey: 'fees' },
] as const;

function ComparisonCell({ value, positive }: { value: boolean | string; positive: boolean }) {
  if (typeof value === 'boolean') {
    return positive ? (
      <ThemeIcon size={20} radius="xl" color="blue" variant="light">
        <IconCheck size={12} />
      </ThemeIcon>
    ) : (
      <ThemeIcon size={20} radius="xl" color="gray" variant="light">
        <IconX size={12} />
      </ThemeIcon>
    );
  }
  return (
    <Text size="xs" fw={positive ? 600 : 400} c={positive ? undefined : 'dimmed'}>
      {value}
    </Text>
  );
}

export function Features() {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('marketing.features');
  const isDark = colorScheme === 'dark';

  const cardBg = isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)';
  const cardBorder = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
  const subtleBorder = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)';

  return (
    <Box style={{ backgroundColor: isDark ? '#000' : '#fff' }}>
      {/* How it works */}
      <Container size="md" pt={120} pb={80}>
        <AnimatedContent direction="up" distance={20} blur>
          <Text size="xs" fw={600} ta="center" mb={8} style={{ color: '#3b82f6', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
            {t('howItWorks.eyebrow')}
          </Text>
          <Title order={2} size="xl" fw={800} ta="center" c={isDark ? 'white' : 'black'} mb={56} style={{ letterSpacing: 0 }}>
            {t('howItWorks.title')}
          </Title>
        </AnimatedContent>

        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing={24}>
          {howItWorks.map((item, i) => (
            <AnimatedContent key={item.key} direction="up" distance={30} delay={i * 0.15} blur>
              <Box
                p="xl"
                style={{
                  backgroundColor: cardBg,
                  borderRadius: 16,
                  border: `1px solid ${cardBorder}`,
                  backdropFilter: 'blur(8px)',
                  transition: 'all 0.3s cubic-bezier(0.25, 0.1, 0.25, 1)',
                  height: '100%',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = 'rgba(59,130,246,0.3)';
                  e.currentTarget.style.transform = 'translateY(-4px)';
                  e.currentTarget.style.boxShadow = '0 16px 40px rgba(59,130,246,0.08)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = cardBorder;
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                <Text
                  size="xs"
                  fw={800}
                  mb={12}
                  style={{
                    color: '#3b82f6',
                    fontFamily: 'monospace',
                    fontSize: 11,
                    letterSpacing: '0.08em',
                  }}
                >
                  {t('howItWorks.stepLabel', { step: item.step })}
                </Text>
                <Text size="md" fw={700} c={isDark ? 'white' : 'black'} mb={8}>{t(`howItWorks.items.${item.key}.title`)}</Text>
                <Text size="sm" style={{ lineHeight: 1.7, color: isDark ? '#9a9a9a' : '#777' }}>{t(`howItWorks.items.${item.key}.description`)}</Text>
              </Box>
            </AnimatedContent>
          ))}
        </SimpleGrid>
      </Container>

      {/* Features grid */}
      <Box style={{ borderTop: `1px solid ${subtleBorder}` }}>
        <Container size="md" pt={100} pb={80}>
          <AnimatedContent direction="up" distance={20} blur>
            <Text size="xs" fw={600} ta="center" mb={8} style={{ color: '#3b82f6', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              {t('grid.eyebrow')}
            </Text>
            <Title order={2} size="xl" fw={800} ta="center" c={isDark ? 'white' : 'black'} mb={56} style={{ letterSpacing: 0 }}>
              {t('grid.title')}
            </Title>
          </AnimatedContent>

          <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing={20}>
            {features.map((feature, i) => (
              <AnimatedContent key={feature.key} direction="up" distance={25} delay={i * 0.1} blur>
                <Box
                  p="lg"
                  style={{
                    backgroundColor: cardBg,
                    borderRadius: 16,
                    border: `1px solid ${cardBorder}`,
                    backdropFilter: 'blur(8px)',
                    transition: 'all 0.3s cubic-bezier(0.25, 0.1, 0.25, 1)',
                    height: '100%',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = 'rgba(59,130,246,0.2)';
                    e.currentTarget.style.transform = 'translateY(-2px)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = cardBorder;
                    e.currentTarget.style.transform = 'translateY(0)';
                  }}
                >
                  <ThemeIcon
                    size={44}
                    radius={12}
                    variant="light"
                    color="blue"
                    mb="md"
                    style={{
                      backgroundColor: isDark ? 'rgba(59,130,246,0.08)' : 'rgba(59,130,246,0.06)',
                      border: `1px solid ${isDark ? 'rgba(59,130,246,0.12)' : 'rgba(59,130,246,0.08)'}`,
                    }}
                  >
                    <feature.icon size={20} />
                  </ThemeIcon>
                  <Text size="sm" fw={700} c={isDark ? 'white' : 'black'} mb={6}>{t(`grid.items.${feature.key}.title`)}</Text>
                  <Text size="xs" style={{ lineHeight: 1.7, color: isDark ? '#9a9a9a' : '#777' }}>{t(`grid.items.${feature.key}.description`)}</Text>
                </Box>
              </AnimatedContent>
            ))}
          </SimpleGrid>
        </Container>
      </Box>

      {/* Comparison section */}
      <Box style={{ borderTop: `1px solid ${subtleBorder}` }}>
        <Container size="sm" pt={100} pb={80}>
          <AnimatedContent direction="up" distance={20} blur>
            <Text size="xs" fw={600} ta="center" mb={8} style={{ color: '#3b82f6', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              {t('comparison.eyebrow')}
            </Text>
            <Title order={2} size="xl" fw={800} ta="center" c={isDark ? 'white' : 'black'} mb={8} style={{ letterSpacing: 0 }}>
              {t('comparison.title')}
            </Title>
            <Text size="sm" ta="center" mb={48} style={{ color: isDark ? '#9a9a9a' : '#777' }}>
              {t('comparison.subtitle')}
            </Text>
          </AnimatedContent>

          <AnimatedContent direction="up" distance={30} delay={0.2}>
            <Box
              style={{
                backgroundColor: cardBg,
                borderRadius: 16,
                border: `1px solid ${cardBorder}`,
                overflow: 'hidden',
                backdropFilter: 'blur(8px)',
              }}
            >
              {/* Table header */}
              <Group
                px="lg"
                py="sm"
                style={{
                  borderBottom: `1px solid ${cardBorder}`,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)',
                }}
              >
                <Text size="xs" fw={600} style={{ flex: 1, color: isDark ? '#999' : '#777' }}>{t('comparison.columns.feature')}</Text>
                <Text size="xs" fw={700} style={{ width: 100, textAlign: 'center', color: '#3b82f6' }}>Codebase</Text>
                <Text size="xs" fw={600} style={{ width: 100, textAlign: 'center', color: isDark ? '#7d7d7d' : '#777' }}>{t('comparison.columns.others')}</Text>
              </Group>
              {comparisonData.map((row, i) => (
                <HoverCard
                  key={row.key}
                  width={420}
                  shadow="lg"
                  position="top"
                  withArrow
                  openDelay={150}
                  closeDelay={80}
                  radius="md"
                >
                  <HoverCard.Target>
                    <ButtonGroup
                      component="button"
                      type="button"
                      px="lg"
                      py="sm"
                      style={{
                        width: '100%',
                        appearance: 'none',
                        border: 0,
                        background: 'transparent',
                        font: 'inherit',
                        borderBottom: i < comparisonData.length - 1 ? `1px solid ${cardBorder}` : 'none',
                        transition: 'background-color 0.2s',
                        cursor: 'help',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = isDark ? 'rgba(59,130,246,0.03)' : 'rgba(59,130,246,0.02)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'transparent';
                      }}
                    >
                      <Text size="xs" style={{ flex: 1, color: isDark ? '#999' : '#666' }}>{t(`comparison.rows.${row.key}.feature`)}</Text>
                      <Box style={{ width: 100, display: 'flex', justifyContent: 'center' }}>
                        <ComparisonCell value={typeof row.us === 'boolean' ? row.us : t(`comparison.values.${row.us}`)} positive />
                      </Box>
                      <Box style={{ width: 100, display: 'flex', justifyContent: 'center' }}>
                        <ComparisonCell value={typeof row.them === 'boolean' ? row.them : t(`comparison.values.${row.them}`)} positive={false} />
                      </Box>
                    </ButtonGroup>
                  </HoverCard.Target>
                  <HoverCard.Dropdown
                    style={{
                      backgroundColor: isDark ? 'rgba(15,15,18,0.98)' : 'rgba(255,255,255,0.98)',
                      borderColor: cardBorder,
                      backdropFilter: 'blur(12px)',
                    }}
                  >
                    <Stack gap="sm">
                      <Text size="xs" fw={700} c={isDark ? 'white' : 'black'} style={{ letterSpacing: '-0.01em' }}>
                        {t(`comparison.rows.${row.key}.feature`)}
                      </Text>
                      <Divider style={{ borderColor: cardBorder }} />
                      <Stack gap={4}>
                        <Text size="10px" fw={700} style={{ color: '#3b82f6', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                          Codebase
                        </Text>
                        <Text size="xs" style={{ lineHeight: 1.55, color: isDark ? '#ccc' : '#444' }}>
                          {t(`comparison.rows.${row.key}.usDetail`)}
                        </Text>
                      </Stack>
                      <Stack gap={4}>
                        <Text size="10px" fw={700} style={{ color: isDark ? '#777' : '#999', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                          {t('comparison.columns.others')}
                        </Text>
                        <Text size="xs" style={{ lineHeight: 1.55, color: isDark ? '#888' : '#777' }}>
                          {t(`comparison.rows.${row.key}.themDetail`)}
                        </Text>
                      </Stack>
                    </Stack>
                  </HoverCard.Dropdown>
                </HoverCard>
              ))}
            </Box>
          </AnimatedContent>
        </Container>
      </Box>

      {/* Stats strip with animated counters */}
      <Box style={{ borderTop: `1px solid ${subtleBorder}`, position: 'relative', overflow: 'hidden' }}>
        {/* Subtle ambient glow */}
        <Aurora
          colorStops={isDark
            ? ['#3b82f6', '#06b6d4', '#8b5cf6']
            : ['rgba(59,130,246,0.15)', 'rgba(6,182,212,0.1)', 'rgba(139,92,246,0.1)']
          }
          brightness={isDark ? 0.06 : 0.04}
          blend={1}
          speed={0.3}
        />
        <Container size="md" py={56} style={{ position: 'relative', zIndex: 1 }}>
          <SimpleGrid
            cols={2}
            spacing={{ base: 24, sm: 80 }}
            verticalSpacing={{ base: 32, sm: 0 }}
          >
            {stats.map((stat) => (
              <AnimatedContent key={stat.labelKey} direction="up" distance={15} delay={0.1}>
                <Stack gap={2} align="center">
                  <Text
                    size="xl"
                    fw={800}
                    c={isDark ? 'white' : 'black'}
                    style={{ fontSize: '2rem', lineHeight: 1 }}
                  >
                    <CountUp
                      to={stat.value}
                      duration={2.5}
                      prefix={'prefix' in stat ? stat.prefix : undefined}
                      suffix={'suffix' in stat ? stat.suffix : undefined}
                    />
                  </Text>
                  <Text
                    size="10px"
                    ta="center"
                    style={{
                      color: isDark ? '#777' : '#999',
                      textTransform: 'uppercase',
                      letterSpacing: '0.1em',
                      fontWeight: 600,
                    }}
                  >
                    {t(`stats.${stat.labelKey}`)}
                  </Text>
                </Stack>
              </AnimatedContent>
            ))}
          </SimpleGrid>
        </Container>
      </Box>
    </Box>
  );
}
