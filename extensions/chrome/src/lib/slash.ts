// Slash-command parser used by both popup and side panel composers.
// Extension is text-only; commands act as client-side intents that the
// caller dispatches.

import { docsUrl, DOCS_LINKS } from './docs';

export interface SlashCommand {
  name: string;
  description: string;
  run(args: string): SlashAction;
}

export type SlashAction =
  | { kind: 'open-url'; url: string }
  | { kind: 'open-options' }
  | { kind: 'clear' }
  | { kind: 'set-room'; query: string }
  | { kind: 'help'; commands: SlashCommand[] }
  | { kind: 'noop' };

export const COMMANDS: SlashCommand[] = [
  {
    name: 'docs',
    description: 'Open the API docs (chat | api-keys | rate-limits | authentication)',
    run(args) {
      const slug = args.trim().toLowerCase();
      if (!slug) return { kind: 'open-url', url: docsUrl('chat') };
      const link = DOCS_LINKS.find((l) => l.slug === slug || l.label.toLowerCase() === slug);
      return { kind: 'open-url', url: link ? link.url : docsUrl('chat') };
    },
  },
  {
    name: 'help',
    description: 'List available slash commands',
    run() { return { kind: 'help', commands: COMMANDS }; },
  },
  {
    name: 'settings',
    description: 'Open the extension options page',
    run() { return { kind: 'open-options' }; },
  },
  {
    name: 'clear',
    description: 'Clear the message list (local view only)',
    run() { return { kind: 'clear' }; },
  },
  {
    name: 'room',
    description: 'Switch to a room by name',
    run(args) { return { kind: 'set-room', query: args.trim() }; },
  },
];

export function parse(input: string): { command: SlashCommand; args: string } | null {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('/')) return null;
  const space = trimmed.indexOf(' ');
  const name = (space === -1 ? trimmed.slice(1) : trimmed.slice(1, space)).toLowerCase();
  const args = space === -1 ? '' : trimmed.slice(space + 1);
  const command = COMMANDS.find((c) => c.name === name);
  return command ? { command, args } : null;
}

export function suggest(input: string): SlashCommand[] {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('/')) return [];
  const partial = trimmed.slice(1).toLowerCase();
  return COMMANDS.filter((c) => c.name.startsWith(partial));
}
