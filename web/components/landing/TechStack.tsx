'use client';

import { Container, Text, Title, SimpleGrid, Box, Stack, useMantineColorScheme } from '@mantine/core';
import {
  IconBrandReact,
  IconBrandNextjs,
  IconBrandTypescript,
  IconBrandNodejs,
  IconBrandPython,
  IconBrandHtml5,
  IconBrandVue,
  IconBrandSvelte,
} from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { AnimatedContent } from '@/components/effects';

const stacks = [
  { icon: IconBrandReact, name: 'React', color: '#61dafb' },
  { icon: IconBrandNextjs, name: 'Next.js', color: '#fff' },
  { icon: IconBrandTypescript, name: 'TypeScript', color: '#3178c6' },
  { icon: IconBrandNodejs, name: 'Node.js', color: '#68a063' },
  { icon: IconBrandPython, name: 'Python', color: '#ffd845' },
  { icon: IconBrandHtml5, name: 'HTML/CSS', color: '#e44d26' },
  { icon: IconBrandVue, name: 'Vue', color: '#42b883' },
  { icon: IconBrandSvelte, name: 'Svelte', color: '#ff3e00' },
];

export function TechStack() {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('marketing.techStack');
  const isDark = colorScheme === 'dark';

  return (
    <Box
      py={80}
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
          <Title order={2} size="xl" fw={800} ta="center" c={isDark ? 'white' : 'black'} mb={48} style={{ letterSpacing: 0 }}>
            {t('title')}
          </Title>
        </AnimatedContent>

        <SimpleGrid cols={{ base: 4, sm: 8 }} spacing={16}>
          {stacks.map((stack, i) => (
            <AnimatedContent key={stack.name} direction="up" distance={15} delay={i * 0.06}>
              <Stack
                align="center"
                gap={8}
                py="md"
                style={{
                  borderRadius: 12,
                  transition: 'all 0.3s',
                  cursor: 'default',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)';
                  e.currentTarget.style.transform = 'translateY(-4px)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'transparent';
                  e.currentTarget.style.transform = 'translateY(0)';
                }}
              >
                <stack.icon
                  size={28}
                  style={{
                    color: isDark ? stack.color : undefined,
                    opacity: isDark ? 0.7 : 0.5,
                    transition: 'opacity 0.3s',
                  }}
                />
                <Text size="10px" fw={600} c="dimmed" ta="center">
                  {stack.name}
                </Text>
              </Stack>
            </AnimatedContent>
          ))}
        </SimpleGrid>
      </Container>
    </Box>
  );
}
