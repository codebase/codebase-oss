'use client';

import { useRouter, usePathname } from 'next/navigation';
import { useEffect, useCallback } from 'react';
import {
  Spotlight,
  spotlight,
  type SpotlightActionGroupData,
} from '@mantine/spotlight';
import { useMantineColorScheme, Kbd, Group as MGroup } from '@mantine/core';
import {
  IconHome,
  IconHammer,
  IconPhoto,
  IconFolder,
  IconSearch,
  IconLayoutSidebar,
  IconLayoutSidebarRight,
  IconPlus,
  IconDownload,
  IconCreditCard,
  IconBolt,
  IconCode,
  IconShieldCheck,
  IconFileText,
  IconKey,
} from '@tabler/icons-react';

interface SearchSpotlightProps {
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onNewChat?: () => void;
}

const SEARCH_PAGES = [
  {
    id: 'home',
    label: 'Home',
    description: 'Go to the home page',
    href: '/',
    icon: IconHome,
    shortcut: ['⇧', 'H'],
    directKey: 'h',
    keywords: ['landing', 'main', 'dashboard'],
  },
  {
    id: 'build',
    label: 'Build',
    description: 'Open the workspace',
    href: '/workspace',
    icon: IconHammer,
    shortcut: ['⇧', 'W'],
    directKey: 'w',
    keywords: ['workspace', 'editor', 'code', 'chat'],
  },
  {
    id: 'base-builder',
    label: 'Base Builder',
    description: 'Create Base web apps',
    href: '/base-builder',
    icon: IconBolt,
    shortcut: ['⇧', 'B'],
    directKey: 'b',
    keywords: ['base', 'coinbase', 'farcaster', 'web app', 'builder'],
  },
  {
    id: 'downloads',
    label: 'Downloads',
    description: 'Get Codebase for desktop, CLI, and mobile',
    href: '/downloads',
    icon: IconDownload,
    keywords: ['install', 'desktop', 'mobile', 'mac', 'windows', 'linux'],
  },
  {
    id: 'pricing',
    label: 'Pricing',
    description: 'Compare plans and usage',
    href: '/pricing',
    icon: IconCreditCard,
    keywords: ['plans', 'billing', 'subscription', 'credits', 'cost'],
  },
  {
    id: 'gallery',
    label: 'Gallery',
    description: 'Browse the gallery',
    href: '/gallery',
    icon: IconPhoto,
    shortcut: ['⇧', 'G'],
    directKey: 'g',
    keywords: ['showcase', 'explore', 'community'],
  },
  {
    id: 'projects',
    label: 'Projects',
    description: 'View your projects',
    href: '/projects',
    icon: IconFolder,
    shortcut: ['⇧', 'P'],
    directKey: 'p',
    keywords: ['files', 'repos', 'my projects'],
  },
  {
    id: 'skills',
    label: 'Skills',
    description: 'Explore builder skills',
    href: '/skills',
    icon: IconBolt,
    keywords: ['capabilities', 'tools', 'agents'],
  },
  {
    id: 'agents',
    label: 'Agents',
    description: 'Let your AI agent build with an API key',
    href: '/agents',
    icon: IconKey,
    keywords: ['api', 'api key', 'automation', 'agent', 'rest'],
  },
  {
    id: 'ai-app-builder',
    label: 'AI App Builder',
    description: 'Build full-stack apps with AI',
    href: '/ai-app-builder',
    icon: IconCode,
    keywords: ['app', 'saas', 'full stack', 'seo'],
  },
  {
    id: 'ai-website-builder',
    label: 'AI Website Builder',
    description: 'Build websites with AI',
    href: '/ai-website-builder',
    icon: IconCode,
    keywords: ['website', 'landing page', 'seo'],
  },
  {
    id: 'changelog',
    label: 'Changelog',
    description: 'Read recent product updates',
    href: '/changelog',
    icon: IconFileText,
    keywords: ['release notes', 'updates', 'changes'],
  },
  {
    id: 'security',
    label: 'Security',
    description: 'Review security practices',
    href: '/security',
    icon: IconShieldCheck,
    keywords: ['privacy', 'compliance', 'trust'],
  },
];

const NAV_PAGES = SEARCH_PAGES.map((page) => page.href);

export function SearchSpotlight({ sidebarCollapsed = true, onToggleSidebar, onNewChat }: SearchSpotlightProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Skip if typing in an input/textarea
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.target as HTMLElement)?.isContentEditable) return;

      const isMod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      // Cmd+B or Ctrl+B — toggle sidebar
      if (onToggleSidebar && isMod && key === 'b' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        onToggleSidebar();
      }

      // Cmd+[ or Ctrl+[ — collapse sidebar
      if (onToggleSidebar && isMod && e.key === '[' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (!sidebarCollapsed) onToggleSidebar();
      }

      // Cmd+] or Ctrl+] — expand sidebar
      if (onToggleSidebar && isMod && e.key === ']' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (sidebarCollapsed) onToggleSidebar();
      }

      // Shift+[ — navigate to previous page
      if (e.shiftKey && e.key === '[' && !isMod && !e.altKey) {
        e.preventDefault();
        const base = '/' + (pathname.split('/')[1] || '');
        const idx = NAV_PAGES.indexOf(base);
        const prev = idx <= 0 ? NAV_PAGES[NAV_PAGES.length - 1] : NAV_PAGES[idx - 1];
        router.push(prev!);
      }

      // Shift+] — navigate to next page
      if (e.shiftKey && e.key === ']' && !isMod && !e.altKey) {
        e.preventDefault();
        const base = '/' + (pathname.split('/')[1] || '');
        const idx = NAV_PAGES.indexOf(base);
        const next = idx >= NAV_PAGES.length - 1 || idx === -1 ? NAV_PAGES[0] : NAV_PAGES[idx + 1];
        router.push(next!);
      }

      // Shift+<key> — direct page navigation
      if (e.shiftKey && !isMod && !e.altKey) {
        const NAV_KEYS = Object.fromEntries(
          SEARCH_PAGES.flatMap((page) => (page.directKey ? [[page.directKey, page.href]] : [])),
        );
        const dest = key === 'n' ? '__new_chat__' : NAV_KEYS[key];
        if (dest) {
          e.preventDefault();
          if (dest === '__new_chat__') {
            if (onNewChat) onNewChat(); else router.push('/workspace');
          } else {
            router.push(dest);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onNewChat, onToggleSidebar, sidebarCollapsed, pathname, router]);

  const navigate = useCallback(
    (href: string) => {
      router.push(href);
    },
    [router],
  );

  // Small keyboard shortcut badge for spotlight action rows
  const kbd = (...keys: string[]) => (
    <MGroup gap={4} wrap="nowrap">
      {keys.map((k, i) => (
        <Kbd key={i} size="xs" style={{ fontSize: 11, padding: '2px 6px', minWidth: 0 }}>{k}</Kbd>
      ))}
    </MGroup>
  );

  const actions: SpotlightActionGroupData[] = [
    {
      group: 'Navigation',
      actions: SEARCH_PAGES.map((page) => {
        const Icon = page.icon;
        return {
          id: page.id,
          label: page.label,
          description: page.description,
          leftSection: <Icon size={18} />,
          rightSection: page.shortcut ? kbd(...page.shortcut) : undefined,
          onClick: () => navigate(page.href),
          keywords: page.keywords,
        };
      }),
    },
    {
      group: 'Actions',
      actions: [
        {
          id: 'new-chat',
          label: 'New Chat',
          description: 'Start a new workspace chat session',
          leftSection: <IconPlus size={18} />,
          rightSection: kbd('⇧', 'N'),
          onClick: () => {
            if (onNewChat) {
              onNewChat();
            } else {
              navigate('/workspace');
            }
          },
          keywords: ['new', 'chat', 'session', 'workspace', 'create', 'start'],
        },
        ...(onToggleSidebar ? [{
          id: 'toggle-sidebar',
          label: sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar',
          description: sidebarCollapsed ? 'Show the navigation sidebar' : 'Hide the navigation sidebar',
          leftSection: sidebarCollapsed ? <IconLayoutSidebar size={18} /> : <IconLayoutSidebarRight size={18} />,
          rightSection: kbd('⌘', 'B'),
          onClick: onToggleSidebar,
          keywords: ['sidebar', 'nav', 'toggle', 'collapse', 'expand', 'hide', 'show'],
        }] : []),
      ],
    },
  ];

  return (
    <Spotlight
      actions={actions}
      shortcut={['mod + K']}
      nothingFound="No results found"
      highlightQuery
      searchProps={{
        leftSection: <IconSearch size={18} />,
        placeholder: 'Search pages and actions...',
      }}
      styles={{
        content: {
          backgroundColor: isDark ? '#141414' : '#fff',
          border: `1px solid ${isDark ? '#2a2a2a' : '#e0e0e0'}`,
          borderRadius: 12,
        },
        search: {
          backgroundColor: 'transparent',
          borderBottom: `1px solid ${isDark ? '#2a2a2a' : '#eee'}`,
        },
        action: {
          borderRadius: 8,
        },
      }}
    />
  );
}

/** Open the spotlight programmatically (e.g. from sidebar search button) */
export { spotlight };
