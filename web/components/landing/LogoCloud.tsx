'use client';

import { Container, Text, SimpleGrid, Box, useMantineColorScheme } from '@mantine/core';
import { useTranslations } from 'next-intl';
import { AnimatedContent } from '@/components/effects';

type ProviderIconProps = { size?: number };

function MiniMaxMark({ size = 22 }: ProviderIconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <path
        d="M3 18V8.5a1.5 1.5 0 0 1 3 0V18M9 18V6.5a1.5 1.5 0 0 1 3 0V18M15 18v-7.5a1.5 1.5 0 0 1 3 0V18M21 18v-4.5a1.5 1.5 0 0 0-3 0"
        stroke="#F23F5D"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function DeepSeekMark({ size = 22 }: ProviderIconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <path
        d="M21 9c-2 3-4.5 4.5-8 4.5-2.6 0-4.4-1.1-5.2-2.5M3 15c2.5.5 5 .2 7-1M15.5 10.5a1 1 0 1 0-2 0 1 1 0 0 0 2 0Z"
        stroke="#4D6BFE"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20.5 8.2c-2.1-3-5.5-4.2-9-3.2-2.3.7-4.2 2.3-5.2 4.3C5 11.8 5 14.8 7 17c2 2.2 5.5 2.9 9 1.3"
        stroke="#4D6BFE"
        strokeWidth="1.8"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

function QwenMark({ size = 22 }: ProviderIconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <path
        d="M6 4h5l3 5-3 5H6l-3-5 3-5Z"
        stroke="#615CED"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M13 10h5l3 5-3 5h-5l-3-5"
        stroke="#615CED"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function GLMMark({ size = 22 }: ProviderIconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <path
        d="M12 2 3 7v10l9 5 9-5V7l-9-5Z"
        stroke="#3859FF"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M12 7v10M7.5 9.5l9 5M7.5 14.5l9-5"
        stroke="#3859FF"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.5"
      />
    </svg>
  );
}

const models = [
  { name: 'MiniMax', label: 'MiniMax M3', Icon: MiniMaxMark },
  { name: 'DeepSeek', label: 'Cloud fallback', Icon: DeepSeekMark },
  { name: 'Qwen', label: 'Qwen', Icon: QwenMark },
  { name: 'GLM', label: 'Unavailable', Icon: GLMMark },
];

export function LogoCloud() {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('marketing.logoCloud');
  const isDark = colorScheme === 'dark';

  return (
    <Box
      py={48}
      style={{
        backgroundColor: isDark ? '#000' : '#fff',
        borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'}`,
      }}
    >
      <Container size="md">
        <AnimatedContent direction="up" distance={15} blur>
          <Text
            size="xs"
            fw={600}
            ta="center"
            mb={28}
            style={{
              color: isDark ? '#777' : '#888',
              textTransform: 'uppercase',
              letterSpacing: '0.1em',
            }}
          >
            {t('eyebrow')}
          </Text>
        </AnimatedContent>

        <SimpleGrid
          cols={{ base: 3, xs: 3, sm: 6 }}
          spacing={{ base: 6, sm: 8 }}
          verticalSpacing={{ base: 6, sm: 8 }}
        >
          {models.map((model, i) => (
            <AnimatedContent key={model.name} direction="up" distance={10} delay={i * 0.08}>
              <Box
                px={10}
                py={10}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  transition: 'all 0.3s',
                  borderRadius: 10,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.015)',
                  border: `1px solid ${isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'}`,
                  textAlign: 'center',
                  minHeight: 80,
                  cursor: 'default',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.03)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.015)';
                }}
              >
                <Box
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
                    border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <model.Icon size={22} />
                </Box>
                <Box style={{ minWidth: 0, width: '100%' }}>
                  <Text
                    size="11px"
                    fw={600}
                    c={isDark ? 'white' : 'black'}
                    style={{ lineHeight: 1.2 }}
                    truncate
                  >
                    {model.name}
                  </Text>
                  <Text
                    size="10px"
                    c="dimmed"
                    style={{ lineHeight: 1.2 }}
                    truncate
                  >
                    {model.label}
                  </Text>
                </Box>
              </Box>
            </AnimatedContent>
          ))}
        </SimpleGrid>
      </Container>
    </Box>
  );
}
