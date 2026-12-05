'use client';

import { Container, Text, Title, SimpleGrid, Box, useMantineColorScheme } from '@mantine/core';
import { IconBrain, IconDownload, IconArrowsShuffle } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { AnimatedContent } from '@/components/effects';

const highlights = [
  {
    key: 'models',
    icon: IconArrowsShuffle,
  },
  {
    key: 'code',
    icon: IconDownload,
  },
  {
    key: 'builders',
    icon: IconBrain,
  },
] as const;

export function Highlights() {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('marketing.highlights');
  const isDark = colorScheme === 'dark';

  const cardBg = isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)';
  const cardBorder = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';

  return (
    <Box
      py={100}
      style={{
        backgroundColor: isDark ? '#000' : '#fff',
        borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'}`,
      }}
    >
      <Container size="md">
        <AnimatedContent direction="up" distance={20} blur>
          <Text size="xs" fw={600} ta="center" mb={8} style={{ color: '#3b82f6', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
            {t('eyebrow')}
          </Text>
          <Title order={2} size="xl" fw={800} ta="center" c={isDark ? 'white' : 'black'} mb={56} style={{ letterSpacing: 0 }}>
            {t('title')}
          </Title>
        </AnimatedContent>

        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing={20}>
          {highlights.map((h, i) => (
            <AnimatedContent key={h.key} direction="up" distance={25} delay={i * 0.15} blur>
              <Box
                p="xl"
                style={{
                  backgroundColor: cardBg,
                  borderRadius: 16,
                  border: `1px solid ${cardBorder}`,
                  backdropFilter: 'blur(8px)',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  transition: 'all 0.3s',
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
                <h.icon
                  size={24}
                  stroke={1.5}
                  style={{
                    color: '#3b82f6',
                    marginBottom: 16,
                  }}
                />
                <Text
                  size="sm"
                  fw={600}
                  c={isDark ? 'white' : 'black'}
                  mb={8}
                >
                  {t(`items.${h.key}.title`)}
                </Text>
                <Text
                  size="sm"
                  style={{
                    lineHeight: 1.7,
                    color: isDark ? '#aaa' : '#666',
                    flex: 1,
                  }}
                >
                  {t(`items.${h.key}.description`)}
                </Text>
              </Box>
            </AnimatedContent>
          ))}
        </SimpleGrid>
      </Container>
    </Box>
  );
}
