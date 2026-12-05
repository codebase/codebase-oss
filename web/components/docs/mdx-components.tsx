import type { ComponentPropsWithoutRef, PropsWithChildren } from 'react';
import type { MDXComponents } from 'mdx/types';
import {
  Anchor,
  Box,
  Code,
  Divider,
  List,
  ListItem,
  Table,
  TableTbody,
  TableTd,
  TableTh,
  TableThead,
  TableTr,
  Text,
  Title,
} from '@mantine/core';
import Link from 'next/link';

type HeadingProps = PropsWithChildren<Pick<ComponentPropsWithoutRef<'h2'>, 'id'>>;
type TextBlockProps = PropsWithChildren<ComponentPropsWithoutRef<'p'>>;
type LinkProps = PropsWithChildren<ComponentPropsWithoutRef<'a'>>;

function DocsHeading({ id, children, order }: HeadingProps & { order: 2 | 3 | 4 }) {
  const size = order === 2 ? 26 : order === 3 ? 21 : 18;

  return (
    <Title id={id} order={order} mt={order === 2 ? 34 : 24} mb="sm" size={size}>
      {children}
    </Title>
  );
}

function DocsParagraph({ children }: TextBlockProps) {
  return (
    <Text mb="md" style={{ lineHeight: 1.75 }}>
      {children}
    </Text>
  );
}

function DocsLink({ href = '', children, ...props }: LinkProps) {
  if (href.startsWith('/')) {
    return (
      <Anchor component={Link} href={href} {...props}>
        {children}
      </Anchor>
    );
  }

  return (
    <Anchor
      href={href}
      target={href.startsWith('http') ? '_blank' : undefined}
      rel={href.startsWith('http') ? 'noreferrer' : undefined}
      {...props}
    >
      {children}
    </Anchor>
  );
}

export function getMDXComponents(): MDXComponents {
  return {
    h2: (props) => <DocsHeading order={2} {...props} />,
    h3: (props) => <DocsHeading order={3} {...props} />,
    h4: (props) => <DocsHeading order={4} {...props} />,
    p: DocsParagraph,
    a: DocsLink,
    hr: () => <Divider my="xl" />,
    ul: ({ children }) => (
      <List spacing="xs" mb="md" pl="md">
        {children}
      </List>
    ),
    ol: ({ children }) => (
      <List type="ordered" spacing="xs" mb="md" pl="md">
        {children}
      </List>
    ),
    li: ({ children }) => <ListItem>{children}</ListItem>,
    code: ({ children }) => <Code>{children}</Code>,
    pre: ({ children }) => (
      <Box
        component="pre"
        mb="lg"
        p="md"
        style={{
          overflowX: 'auto',
          borderRadius: 10,
          background: 'rgba(15, 23, 42, 0.94)',
          color: '#e2e8f0',
          fontSize: 14,
          lineHeight: 1.65,
        }}
      >
        {children}
      </Box>
    ),
    table: ({ children }) => (
      <Table.ScrollContainer minWidth={640} mb="lg">
        <Table striped highlightOnHover withTableBorder withColumnBorders>
          {children}
        </Table>
      </Table.ScrollContainer>
    ),
    thead: TableThead,
    tbody: TableTbody,
    tr: TableTr,
    th: TableTh,
    td: TableTd,
  };
}
