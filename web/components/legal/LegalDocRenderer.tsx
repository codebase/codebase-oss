'use client';

import { Box, Text, Title, useMantineColorScheme } from '@mantine/core';
import { Children, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { StaticDocShell } from '@/components/layout/StaticDocShell';

interface LegalDocRendererProps {
  title: string;
  markdown: string;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    // Strip leading section numbers like "4. ", "9.2 ", "9.2.1 " at the start
    .replace(/^\s*\d+(?:\.\d+)*\.?\s+/, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function nodeText(children: ReactNode): string {
  let out = '';
  Children.forEach(children, (child) => {
    if (typeof child === 'string' || typeof child === 'number') {
      out += String(child);
    } else if (child && typeof child === 'object' && 'props' in child) {
      out += nodeText((child as { props: { children?: ReactNode } }).props.children);
    }
  });
  return out;
}

export function LegalDocRenderer({ title, markdown }: LegalDocRendererProps) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';

  return (
    <StaticDocShell
      eyebrow="Legal"
      title={title}
    >
        <Box
          style={{
            fontSize: 14.5,
            lineHeight: 1.7,
            color: isDark ? '#d4d4d4' : '#2a2a2a',
          }}
        >
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              h1: ({ children }) => {
                const id = slugify(nodeText(children));
                return (
                  <Title
                    order={2}
                    id={id}
                    mt={40}
                    mb={12}
                    style={{ scrollMarginTop: 64 }}
                  >
                    {children}
                  </Title>
                );
              },
              h2: ({ children }) => {
                const id = slugify(nodeText(children));
                return (
                  <Title
                    order={3}
                    id={id}
                    mt={32}
                    mb={10}
                    style={{ scrollMarginTop: 64 }}
                  >
                    {children}
                  </Title>
                );
              },
              h3: ({ children }) => {
                const id = slugify(nodeText(children));
                return (
                  <Title
                    order={4}
                    id={id}
                    mt={24}
                    mb={8}
                    style={{ scrollMarginTop: 64 }}
                  >
                    {children}
                  </Title>
                );
              },
              p: ({ children }) => (
                <Text component="p" my={10} style={{ lineHeight: 1.7 }}>
                  {children}
                </Text>
              ),
              ul: ({ children }) => (
                <Box component="ul" my={10} pl={24} style={{ lineHeight: 1.75 }}>
                  {children}
                </Box>
              ),
              ol: ({ children }) => (
                <Box component="ol" my={10} pl={24} style={{ lineHeight: 1.75 }}>
                  {children}
                </Box>
              ),
              li: ({ children }) => <li style={{ marginBottom: 4 }}>{children}</li>,
              a: ({ href, children }) => (
                <a
                  href={href}
                  style={{ color: isDark ? '#60a5fa' : '#2563eb', textDecoration: 'underline' }}
                >
                  {children}
                </a>
              ),
              code: ({ children }) => (
                <code
                  style={{
                    fontFamily: 'var(--mantine-font-family-monospace)',
                    fontSize: 13,
                    padding: '1px 6px',
                    borderRadius: 4,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
                  }}
                >
                  {children}
                </code>
              ),
              blockquote: ({ children }) => (
                <Box
                  component="blockquote"
                  my={16}
                  pl={16}
                  style={{
                    borderLeft: `3px solid ${isDark ? '#444' : '#ddd'}`,
                    color: isDark ? '#aaa' : '#666',
                    fontStyle: 'italic',
                  }}
                >
                  {children}
                </Box>
              ),
              table: ({ children }) => (
                <Box
                  component="div"
                  my={16}
                  style={{ overflowX: 'auto' }}
                >
                  <Box
                    component="table"
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      fontSize: 13,
                    }}
                  >
                    {children}
                  </Box>
                </Box>
              ),
              th: ({ children }) => (
                <th
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderBottom: `2px solid ${isDark ? '#333' : '#ddd'}`,
                    fontWeight: 600,
                  }}
                >
                  {children}
                </th>
              ),
              td: ({ children }) => (
                <td
                  style={{
                    padding: '8px 10px',
                    borderBottom: `1px solid ${isDark ? '#222' : '#eee'}`,
                    verticalAlign: 'top',
                  }}
                >
                  {children}
                </td>
              ),
            }}
          >
            {markdown}
          </ReactMarkdown>
        </Box>
    </StaticDocShell>
  );
}
