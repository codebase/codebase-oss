'use client';

import { Box, Code, CopyButton, Text, Title, Tooltip, ActionIcon } from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import { useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-async-light';
import oneDark from 'react-syntax-highlighter/dist/esm/styles/prism/one-dark';
import oneLight from 'react-syntax-highlighter/dist/esm/styles/prism/one-light';
import { resolveLanguage } from '@/lib/skills/codeLanguage';

/**
 * Renders a skill's SKILL.md body as documentation prose.
 *
 * The bodies are repo-authored markdown, heavy on fenced code. They are NOT
 * passed through a tag stripper the way chat messages are: stripping `<...>`
 * would destroy the JSX and HTML *inside* code fences, which is the part of a
 * skill an author most needs to read verbatim. Safety comes from react-markdown
 * refusing raw HTML by default (no rehypeRaw), so unfenced markup renders as
 * escaped text rather than live nodes.
 */
export function SkillInstructions({ body }: { body: string }) {
  // Scheme-dependent colours go through CSS light-dark() for the same reason
  // CatalogCard does: a JS colour-scheme boolean only resolves after hydration,
  // so the prose painted its dark rules under a light scheme.
  const rule = 'light-dark(rgba(15,23,42,0.10), rgba(255,255,255,0.10))';
  const muted = 'light-dark(rgba(15,23,42,0.55), rgba(255,255,255,0.55))';

  return (
    <Box style={{ fontSize: 14.5, lineHeight: 1.7 }}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <Title order={2} mt={40} mb={12}>{children}</Title>,
          h2: ({ children }) => <Title order={3} mt={34} mb={10}>{children}</Title>,
          h3: ({ children }) => <Title order={4} mt={26} mb={8}>{children}</Title>,
          h4: ({ children }) => <Title order={5} mt={22} mb={6}>{children}</Title>,
          p: ({ children }) => <Text component="p" my={12} style={{ lineHeight: 1.7 }}>{children}</Text>,
          ul: ({ children }) => <Box component="ul" my={12} pl={22} style={{ lineHeight: 1.75 }}>{children}</Box>,
          ol: ({ children }) => <Box component="ol" my={12} pl={22} style={{ lineHeight: 1.75 }}>{children}</Box>,
          li: ({ children }) => <li style={{ marginBottom: 6 }}>{children}</li>,
          hr: () => <Box my={28} style={{ borderTop: `1px solid ${rule}` }} />,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'light-dark(#2563eb, #60a5fa)', textDecoration: 'underline' }}
            >
              {children}
            </a>
          ),
          blockquote: ({ children }) => (
            <Box
              component="blockquote"
              my={16}
              pl={16}
              style={{ borderLeft: `3px solid ${rule}`, color: muted, fontStyle: 'italic' }}
            >
              {children}
            </Box>
          ),
          // react-markdown nests the fence's <code> inside a <pre>; the code
          // handler already renders the full block, so pre is a passthrough to
          // avoid wrapping a highlighted block in a second scroll container.
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }) => <CodeNode className={className}>{children}</CodeNode>,
          table: ({ children }) => (
            <Box my={18} style={{ overflowX: 'auto' }}>
              <Box component="table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                {children}
              </Box>
            </Box>
          ),
          th: ({ children }) => (
            <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: `2px solid ${rule}`, fontWeight: 600 }}>
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td style={{ padding: '8px 10px', borderBottom: `1px solid ${rule}`, verticalAlign: 'top' }}>
              {children}
            </td>
          ),
        }}
      >
        {body}
      </ReactMarkdown>
    </Box>
  );
}

/**
 * The colour scheme actually applied to the document.
 *
 * Read from `[data-mantine-color-scheme]` rather than Mantine's JS hooks: in
 * this app those report the provider default and disagree with the attribute
 * `ColorSchemeScript` sets, which is why every other colour on this page is a
 * CSS `light-dark()` value. Reading the attribute keeps the one unavoidable JS
 * colour on the same source of truth as the CSS ones, and tracks later toggles.
 */
function useAppliedColorScheme(): 'light' | 'dark' {
  // Starts dark to match the prerendered HTML (the app's default scheme), then
  // corrects in an effect — same hydration contract as Mantine's own hooks.
  const [scheme, setScheme] = useState<'light' | 'dark'>('dark');

  useEffect(() => {
    const root = document.documentElement;
    const read = () =>
      setScheme(root.getAttribute('data-mantine-color-scheme') === 'light' ? 'light' : 'dark');
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['data-mantine-color-scheme'] });
    return () => observer.disconnect();
  }, []);

  return scheme;
}

function CodeNode({ className, children }: { className?: string; children?: ReactNode }) {
  const code = String(children).replace(/\n$/, '');
  const language = /language-(\w+)/.exec(className ?? '')?.[1] ?? null;

  // react-markdown v10 no longer passes an `inline` flag, so infer it: a node
  // with no language class and no newline came from single backticks.
  if (!language && !code.includes('\n')) {
    return <Code style={{ fontSize: '0.85em', padding: '2px 6px' }}>{code}</Code>;
  }

  return <CodeSurface code={code} language={language} />;
}

/**
 * A highlighted code block with a copy affordance. Shared by the fenced blocks
 * inside a skill body and by the raw SKILL.md view, so both read identically.
 */
export function CodeSurface({
  code,
  language,
  showLineNumbers = false,
  maxHeight,
  copyLabel = 'Copy code',
  hideCopy = false,
}: {
  code: string;
  language?: string | null;
  showLineNumbers?: boolean;
  maxHeight?: number | string;
  copyLabel?: string;
  /** Suppress the in-block copy button when the caller already offers one. */
  hideCopy?: boolean;
}) {
  // The highlighter takes a JS theme object, so this is the one colour here
  // that genuinely cannot be a CSS light-dark() value.
  const isDark = useAppliedColorScheme() === 'dark';
  // The badge keeps the author's own tag; only the grammar lookup is canonicalised.
  const grammar = resolveLanguage(language);

  return (
    <Box my={16} style={{ position: 'relative', borderRadius: 8, overflow: 'hidden' }}>
      {language && (
        <Text
          span
          style={{
            position: 'absolute', top: 6, left: 12, zIndex: 2,
            fontSize: 10, fontFamily: 'var(--mantine-font-family-monospace)',
            textTransform: 'uppercase', letterSpacing: '0.06em',
            color: 'light-dark(rgba(15,23,42,0.40), rgba(255,255,255,0.40))',
            userSelect: 'none',
          }}
        >
          {language}
        </Text>
      )}
      {!hideCopy && (
        <Box style={{ position: 'absolute', top: 4, right: 4, zIndex: 2 }}>
          <CopyButton value={code}>
            {({ copied, copy }) => (
              <Tooltip label={copied ? 'Copied' : copyLabel} withArrow position="left">
                <ActionIcon
                  size="sm"
                  variant="subtle"
                  color={copied ? 'teal' : 'gray'}
                  onClick={copy}
                  aria-label={copied ? 'Copied' : copyLabel}
                >
                  {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
                </ActionIcon>
              </Tooltip>
            )}
          </CopyButton>
        </Box>
      )}
      {/* The rounded outer box clips, so scrolling has to happen on this inner
          element — otherwise long lines are silently cut off rather than
          reachable, which for an instruction set loses content. */}
      <Box style={{ maxHeight, overflow: 'auto' }}>
        <SyntaxHighlighter
          style={isDark ? oneDark : oneLight}
          language={grammar ?? 'text'}
          PreTag="div"
          showLineNumbers={showLineNumbers}
          customStyle={{
            margin: 0,
            borderRadius: 8,
            padding: language ? '26px 14px 14px' : '14px',
            fontSize: '0.8rem',
            lineHeight: 1.6,
            overflow: 'visible',
          }}
        >
          {code}
        </SyntaxHighlighter>
      </Box>
    </Box>
  );
}
