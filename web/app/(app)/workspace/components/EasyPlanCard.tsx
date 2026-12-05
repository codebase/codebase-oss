'use client';

import { useState } from 'react';
import { Button, Group, Paper, Stack, Text, Textarea, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import DOMPurify from 'isomorphic-dompurify';
import { renderChatMarkdown } from '../utils';

/**
 * The plan, shown to the user before anything is built. Easy Mode used to
 * approve it 300 ms after it arrived without showing it (product audit B5).
 * Collapsed by default so a phone sees the decision, not a wall of text.
 */
export function EasyPlanCard({
  planMarkdown,
  isDark,
  busy,
  onApprove,
  onRevise,
}: {
  planMarkdown: string;
  isDark: boolean;
  busy: boolean;
  onApprove: () => void;
  onRevise: (feedback: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [revising, setRevising] = useState(false);
  const [feedback, setFeedback] = useState('');
  const html = DOMPurify.sanitize(renderChatMarkdown(planMarkdown, isDark));

  return (
    <Paper
      className="easy-enter"
      radius="lg"
      p="md"
      data-testid="easy-plan-card"
      style={{
        width: 'min(560px, 94vw)',
        background: isDark ? 'rgba(22,22,30,0.85)' : 'rgba(255,255,255,0.92)',
        border: isDark ? '1px solid rgba(255,255,255,0.10)' : '1px solid rgba(0,0,0,0.08)',
        backdropFilter: 'blur(10px)',
      }}
    >
      <Stack gap="sm">
        <div>
          <Text fw={750} size="lg">Here&apos;s the plan</Text>
          <Text size="sm" c="dimmed">Read it over. Build when it looks right, or tell me what to change.</Text>
        </div>
        <div
          className="chat-markdown"
          style={{ maxHeight: expanded ? undefined : 180, overflow: 'hidden', position: 'relative', fontSize: 14, lineHeight: 1.5 }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
        <UnstyledButton onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          <Text size="xs" c="dimmed" fw={600}>{expanded ? 'Show less' : 'Read the whole plan'}</Text>
          {expanded ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />}
        </UnstyledButton>
        {revising ? (
          <Stack gap="xs">
            <Textarea
              autoFocus
              minRows={2}
              placeholder="What should be different?"
              value={feedback}
              onChange={(e) => setFeedback(e.currentTarget.value)}
              disabled={busy}
            />
            <Group gap="xs" justify="flex-end">
              <Button size="xs" variant="subtle" color="gray" onClick={() => setRevising(false)} disabled={busy}>Cancel</Button>
              <Button size="xs" onClick={() => { onRevise(feedback); setFeedback(''); setRevising(false); }} disabled={busy || !feedback.trim()}>
                Update the plan
              </Button>
            </Group>
          </Stack>
        ) : (
          <Group gap="xs" justify="flex-end">
            <Button size="sm" variant="subtle" color="gray" onClick={() => setRevising(true)} disabled={busy} data-testid="easy-plan-revise">
              Change something
            </Button>
            <Button size="sm" color="green" onClick={onApprove} disabled={busy} data-testid="easy-plan-approve">
              Build it
            </Button>
          </Group>
        )}
      </Stack>
    </Paper>
  );
}
