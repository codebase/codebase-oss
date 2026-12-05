'use client';

import { useState } from 'react';
import { Box, Stack, Text, Group, Paper, Button, Badge, Center, Loader, ScrollArea, Select, Alert } from '@mantine/core';
import { IconGitBranch, IconChevronDown, IconChevronRight, IconGitMerge, IconHistory } from '@tabler/icons-react';
import dynamic from 'next/dynamic';
import type { AttemptDiff, ColorScheme } from '../types';
import type { GitBranch, GitBranchDiff, GitCommit } from '../hooks/useGitHistory';

// Lazy-load Monaco DiffEditor to avoid SSR issues
const MonacoDiffEditor = dynamic(
  () => import('@monaco-editor/react').then(mod => mod.DiffEditor),
  {
    ssr: false,
    loading: () => (
      <Center style={{ height: 300 }}>
        <Stack align="center" gap="xs">
          <Loader size="sm" />
          <Text size="xs" c="dimmed">Loading diff viewer…</Text>
        </Stack>
      </Center>
    ),
  },
);

export interface GitHistoryTabPanelProps {
  projectId: string | null;
  gitCommits: GitCommit[];
  gitBranches: GitBranch[];
  currentBranch: string;
  branchLoading: boolean;
  branchActionLoading: boolean;
  branchDiff: GitBranchDiff | null;
  branchDiffLoading: boolean;
  gitExpandedCommit: string | null;
  gitDiffContent: string;
  gitDiffLoading: boolean;
  gitReverting: boolean;
  isDark: boolean;
  colors: ColorScheme;
  onShowDiff: (hash: string) => void;
  onRevert: (hash: string) => void;
  onSwitchBranch: (branch: string) => void;
  onShowBranchDiff: (from: string, to: string) => void;
  onMergeBranch: (source: string) => void;
  onRefreshCommits: () => void;
  onRefreshBranches: () => void;
  /** A failed follow-up the backend kept after rolling back, when its diff was requested. */
  attemptDiff?: AttemptDiff | null;
  /** Keep that attempt anyway. */
  onKeepAttempt?: (ref: string) => void;
}

/**
 * Parse a unified diff into per-file chunks.
 * Returns an array of { filename, originalContent, modifiedContent, language }.
 */
interface DiffFile {
  filename: string;
  originalContent: string;
  modifiedContent: string;
  language: string;
}

function detectLangFromFilename(name: string): string {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '';
  const map: Record<string, string> = {
    '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
    '.ts': 'typescript', '.tsx': 'typescript',
    '.html': 'html', '.htm': 'html',
    '.css': 'css', '.scss': 'scss', '.less': 'less',
    '.json': 'json', '.md': 'markdown', '.mdx': 'markdown',
    '.py': 'python', '.sh': 'shell', '.yml': 'yaml', '.yaml': 'yaml',
    '.xml': 'xml', '.svg': 'xml', '.sql': 'sql', '.rs': 'rust', '.go': 'go',
  };
  return map[ext] || 'plaintext';
}

function parseDiffToFiles(diffText: string): DiffFile[] {
  if (!diffText || diffText === 'No changes') return [];

  const files: DiffFile[] = [];
  // Split by diff headers
  const fileSections = diffText.split(/^diff --git /gm).filter(Boolean);

  for (const section of fileSections) {
    const lines = section.split('\n');
    // Extract filename from "a/filename b/filename" line
    const headerMatch = lines[0]?.match(/a\/(.+?)\s+b\/(.+)/);
    const filename = headerMatch ? headerMatch[2]! : 'unknown';

    const originalLines: string[] = [];
    const modifiedLines: string[] = [];
    let inHunk = false;

    for (const line of lines) {
      if (line.startsWith('@@')) {
        inHunk = true;
        continue;
      }
      if (!inHunk) continue;

      if (line.startsWith('-') && !line.startsWith('---')) {
        originalLines.push(line.slice(1));
      } else if (line.startsWith('+') && !line.startsWith('+++')) {
        modifiedLines.push(line.slice(1));
      } else if (!line.startsWith('\\')) {
        // Context line (no prefix or space prefix)
        const content = line.startsWith(' ') ? line.slice(1) : line;
        originalLines.push(content);
        modifiedLines.push(content);
      }
    }

    if (originalLines.length > 0 || modifiedLines.length > 0) {
      files.push({
        filename,
        originalContent: originalLines.join('\n'),
        modifiedContent: modifiedLines.join('\n'),
        language: detectLangFromFilename(filename),
      });
    }
  }

  return files;
}

function DiffFileViewer({ file, isDark, colors, defaultExpanded }: {
  file: DiffFile;
  isDark: boolean;
  colors: ColorScheme;
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const addedLines = file.modifiedContent.split('\n').length - file.originalContent.split('\n').filter(l => file.modifiedContent.includes(l)).length;
  const removedLines = file.originalContent.split('\n').length - file.modifiedContent.split('\n').filter(l => file.originalContent.includes(l)).length;

  return (
    <Box style={{
      border: `1px solid ${colors.border}`,
      borderRadius: 6,
      overflow: 'hidden',
      marginBottom: 8,
    }}>
      {/* File diff header */}
      <Group
        px="sm"
        py={6}
        gap={8}
        align="center"
        wrap="nowrap"
        style={{
          backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
          borderBottom: expanded ? `1px solid ${colors.border}` : 'none',
          cursor: 'pointer',
          userSelect: 'none',
        }}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded
          ? <IconChevronDown size={14} color={colors.textMuted} />
          : <IconChevronRight size={14} color={colors.textMuted} />
        }
        <Text size="xs" fw={600} c={colors.text} style={{ fontFamily: 'monospace', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {file.filename}
        </Text>
        <Group gap={4}>
          {addedLines > 0 && (
            <Badge size="xs" variant="light" color="green" styles={{ root: { fontFamily: 'monospace' } }}>
              +{addedLines}
            </Badge>
          )}
          {removedLines > 0 && (
            <Badge size="xs" variant="light" color="red" styles={{ root: { fontFamily: 'monospace' } }}>
              −{removedLines}
            </Badge>
          )}
        </Group>
      </Group>

      {/* Monaco Diff Editor */}
      {expanded && (
        <Box style={{ height: Math.min(Math.max(file.modifiedContent.split('\n').length, file.originalContent.split('\n').length) * 20 + 40, 150), maxHeight: 500 }}>
          <MonacoDiffEditor
            original={file.originalContent}
            modified={file.modifiedContent}
            language={file.language}
            theme={isDark ? 'vs-dark' : 'light'}
            options={{
              readOnly: true,
              renderSideBySide: true,
              scrollBeyondLastLine: false,
              minimap: { enabled: false },
              fontSize: 12,
              lineHeight: 18,
              padding: { top: 4, bottom: 4 },
              renderOverviewRuler: false,
              scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
              enableSplitViewResizing: true,
              ignoreTrimWhitespace: false,
              renderIndicators: true,
              originalEditable: false,
              diffWordWrap: 'on',
            }}
          />
        </Box>
      )}
    </Box>
  );
}

/**
 * The diff of a follow-up that failed its checks and was rolled back. It is
 * not applied; the user can read it here and keep it anyway.
 */
function AttemptDiffSection({ attemptDiff, isDark, colors, onKeep }: {
  attemptDiff: AttemptDiff;
  isDark: boolean;
  colors: ColorScheme;
  onKeep?: (ref: string) => void;
}) {
  const files = parseDiffToFiles(attemptDiff.patch);
  return (
    <Paper
      p="xs"
      radius="sm"
      data-testid="attempt-diff"
      style={{ backgroundColor: isDark ? colors.cardBg : '#f8f8f8', border: `1px solid ${colors.accentBorder}` }}
    >
      <Stack gap={8}>
        <Group justify="space-between" align="center" gap={8} wrap="wrap">
          <Group gap={6}>
            <IconHistory size={14} color={colors.textMuted} />
            <Text size="xs" fw={700} c={colors.text}>Saved change (not applied)</Text>
            <Badge size="xs" variant="light" color="yellow">{attemptDiff.files.length} file(s)</Badge>
          </Group>
          {onKeep && (
            <Button size="compact-xs" variant="light" onClick={() => onKeep(attemptDiff.ref)} data-testid="attempt-diff-keep">
              Keep my change anyway
            </Button>
          )}
        </Group>
        {attemptDiff.truncated && (
          <Text size="xs" c={colors.textMuted}>This change is large; only the start of the diff is shown.</Text>
        )}
        {files.length > 0 ? files.map((file, index) => (
          <DiffFileViewer key={file.filename} file={file} isDark={isDark} colors={colors} defaultExpanded={index === 0} />
        )) : (
          <Stack gap={2}>
            {attemptDiff.files.map((file) => (
              <Text key={file.path} size="xs" c={colors.textSecondary} ff="monospace">{file.status} {file.path}</Text>
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

export function GitHistoryTabPanel({
  projectId,
  gitCommits,
  gitBranches,
  currentBranch,
  branchLoading,
  branchActionLoading,
  branchDiff,
  branchDiffLoading,
  gitExpandedCommit,
  gitDiffContent,
  gitDiffLoading,
  gitReverting,
  isDark,
  colors,
  onShowDiff,
  onRevert,
  onSwitchBranch,
  onShowBranchDiff,
  onMergeBranch,
  onRefreshCommits,
  onRefreshBranches,
  attemptDiff = null,
  onKeepAttempt,
}: GitHistoryTabPanelProps) {
  const attemptSection = attemptDiff ? (
    <AttemptDiffSection attemptDiff={attemptDiff} isDark={isDark} colors={colors} onKeep={onKeepAttempt} />
  ) : null;
  if (!projectId) {
    return (
      <Box style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Stack align="center" gap="xs">
          <IconGitBranch size={24} color={colors.textMuted} style={{ opacity: 0.5 }} />
          <Text size="xs" c={colors.textMuted}>Build a project to see commit history</Text>
        </Stack>
      </Box>
    );
  }
  if (gitCommits.length === 0 && !attemptSection) {
    return (
      <Box style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Stack align="center" gap="xs">
          <IconGitBranch size={24} color={colors.textMuted} style={{ opacity: 0.5 }} />
          <Text size="xs" c={colors.textMuted}>No commits yet</Text>
          <Button size="compact-xs" variant="subtle" color="gray" onClick={onRefreshCommits}>
            Refresh
          </Button>
        </Stack>
      </Box>
    );
  }
  return (
    <Box style={{ height: '100%', overflow: 'hidden', position: 'relative' }}>
      <ScrollArea style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} px="sm" py="xs" scrollbarSize={6}>
        <Stack gap={8}>
          {attemptSection}
          <Paper p="xs" radius="sm" style={{ backgroundColor: isDark ? colors.cardBg : '#f8f8f8', border: `1px solid ${colors.border}` }}>
            <Stack gap={8}>
              <Group justify="space-between" align="center" gap={8}>
                <Group gap={6}>
                  <IconGitBranch size={14} color={colors.textMuted} />
                  <Text size="xs" fw={700} c={colors.text}>Branch and version</Text>
                  <Badge size="xs" variant="light" color="blue">{currentBranch}</Badge>
                </Group>
                <Button size="compact-xs" variant="subtle" color="gray" loading={branchLoading} onClick={() => { onRefreshBranches(); onRefreshCommits(); }}>
                  Refresh
                </Button>
              </Group>
              <Group gap={8} align="end" wrap="wrap">
                <Select
                  label="Active branch"
                  size="xs"
                  value={currentBranch}
                  data={gitBranches.map((branch) => ({
                    value: branch.name,
                    label: `${branch.name}${branch.isActive ? ' (active)' : ''}`,
                  }))}
                  onChange={(value) => { if (value) onSwitchBranch(value); }}
                  disabled={branchActionLoading || gitBranches.length === 0}
                  style={{ flex: '1 1 180px' }}
                />
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconGitMerge size={14} />}
                  disabled={branchActionLoading || gitBranches.filter((branch) => branch.name !== currentBranch).length === 0}
                  onClick={() => {
                    const source = gitBranches.find((branch) => branch.name !== currentBranch)?.name;
                    if (source) onMergeBranch(source);
                  }}
                >
                  Merge other branch
                </Button>
                <Button
                  size="xs"
                  variant="subtle"
                  disabled={gitBranches.length < 2 || branchDiffLoading}
                  loading={branchDiffLoading}
                  onClick={() => {
                    const base = gitBranches.find((branch) => branch.name === 'main')?.name || gitBranches[0]?.name;
                    if (base) onShowBranchDiff(base, currentBranch || 'HEAD');
                  }}
                >
                  Compare with main
                </Button>
              </Group>
              {branchDiff ? (
                <Alert color={branchDiff.files.length ? 'blue' : 'gray'} variant="light" py={6}>
                  <Text size="xs" fw={700}>{branchDiff.from} → {branchDiff.to}</Text>
                  <Text size="xs" c="dimmed">
                    {branchDiff.files.length ? `${branchDiff.files.length} changed file${branchDiff.files.length === 1 ? '' : 's'}` : 'No branch changes detected.'}
                  </Text>
                  {branchDiff.summary ? (
                    <Text size="xs" c="dimmed" mt={4} style={{ whiteSpace: 'pre-wrap', fontFamily: 'monospace' }}>{branchDiff.summary}</Text>
                  ) : null}
                </Alert>
              ) : null}
            </Stack>
          </Paper>
            {gitCommits.map((commit, idx) => {
              const isExpanded = gitExpandedCommit === commit.hash;
              const isCurrent = idx === 0;
              const isLastGood = !isCurrent && /qa|pass|deploy|publish|release/i.test(commit.message || '');
              const version = gitCommits.length - idx;
              const diffFiles = isExpanded ? parseDiffToFiles(gitDiffContent) : [];

              return (
                <Box key={commit.hash}>
                  <Paper
                    p="xs"
                    radius="sm"
                    style={{
                      backgroundColor: isCurrent
                        ? (isDark ? 'rgba(59, 130, 246, 0.08)' : 'rgba(59, 130, 246, 0.05)')
                        : (isDark ? colors.cardBg : '#f8f8f8'),
                      border: `1px solid ${isCurrent ? (isDark ? 'rgba(59, 130, 246, 0.2)' : 'rgba(59, 130, 246, 0.15)') : colors.border}`,
                    }}
                  >
                    <Group justify="space-between" align="flex-start" wrap="nowrap">
                      <Box style={{ flex: 1, minWidth: 0 }}>
                        <Group gap={6} wrap="nowrap">
                          <Badge size="xs" variant="filled" color={isCurrent ? 'blue' : 'gray'} style={{ fontFamily: 'monospace', flexShrink: 0, minWidth: 28, textAlign: 'center' }}>
                            v{version}
                          </Badge>
                          <Badge size="xs" variant="light" color={isCurrent ? 'blue' : 'gray'} style={{ fontFamily: 'monospace', flexShrink: 0 }}>
                          {commit.hash}
                          </Badge>
                          {isCurrent && <Badge size="xs" color="green" variant="light">HEAD</Badge>}
                          {isLastGood && <Badge size="xs" color="teal" variant="light">Last good</Badge>}
                        </Group>
                        <Text size="xs" c={colors.text} mt={4} style={{ wordBreak: 'break-word' }}>
                          {commit.message}
                        </Text>
                        <Text size="xs" c={colors.textMuted} mt={2} style={{ fontSize: 10 }}>
                          {new Date(commit.date).toLocaleString()}
                        </Text>
                      </Box>
                      <Group gap={4} style={{ flexShrink: 0 }}>
                        <Button
                          size="compact-xs"
                          variant={isExpanded ? 'light' : 'subtle'}
                          color={isExpanded ? 'blue' : 'gray'}
                          styles={{ root: { fontSize: 11 } }}
                          onClick={() => onShowDiff(commit.hash)}
                        >
                          {isExpanded ? 'Hide diff' : 'Diff'}
                        </Button>
                        {!isCurrent && (
                          <Button
                            size="compact-xs"
                            variant={isLastGood ? 'light' : 'subtle'}
                            color={isLastGood ? 'teal' : 'orange'}
                            leftSection={isLastGood ? <IconHistory size={12} /> : undefined}
                            styles={{ root: { fontSize: 11 } }}
                            loading={gitReverting}
                            onClick={() => onRevert(commit.hash)}
                          >
                            {isLastGood ? 'Rollback' : 'Revert'}
                          </Button>
                        )}
                      </Group>
                    </Group>
                  </Paper>

                  {/* Inline Monaco Diff per file */}
                  {isExpanded && (
                    <Box mt={4} mb={8}>
                      {gitDiffLoading ? (
                        <Center p="md">
                          <Stack align="center" gap="xs">
                            <Loader size="xs" />
                            <Text size="xs" c={colors.textMuted}>Loading diff…</Text>
                          </Stack>
                        </Center>
                      ) : diffFiles.length > 0 ? (
                        <>
                          <Group gap={8} mb={6} px={4}>
                            <Text size="xs" c={colors.textMuted} style={{ fontSize: 10 }}>
                              {diffFiles.length} file{diffFiles.length !== 1 ? 's' : ''} changed
                            </Text>
                          </Group>
                          {diffFiles.map((file, fIdx) => (
                            <DiffFileViewer
                              key={`${commit.hash}-${file.filename}`}
                              file={file}
                              isDark={isDark}
                              colors={colors}
                              defaultExpanded={fIdx === 0}
                            />
                          ))}
                        </>
                      ) : (
                        /* Fallback to raw diff if parsing yields nothing */
                        <Box style={{
                          backgroundColor: isDark ? '#0c0816' : '#eef0f4',
                          border: `1px solid ${colors.border}`,
                          borderRadius: 4,
                          overflow: 'auto',
                          maxHeight: 400,
                        }}>
                          <pre style={{
                            margin: 0,
                            padding: 8,
                            fontSize: 11,
                            fontFamily: 'monospace',
                            lineHeight: 1.5,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-all',
                          }}>
                            {gitDiffContent.split('\n').map((line, i) => {
                              let color = colors.text;
                              let bg = 'transparent';
                              if (line.startsWith('+') && !line.startsWith('+++')) { color = '#22c55e'; bg = isDark ? 'rgba(34,197,94,0.08)' : 'rgba(34,197,94,0.1)'; }
                              else if (line.startsWith('-') && !line.startsWith('---')) { color = '#ef4444'; bg = isDark ? 'rgba(239,68,68,0.08)' : 'rgba(239,68,68,0.1)'; }
                              else if (line.startsWith('@@')) { color = '#8b5cf6'; }
                              else if (line.startsWith('diff ') || line.startsWith('index ')) { color = colors.textMuted; }
                              return <div key={i} style={{ color, backgroundColor: bg, padding: '0 4px' }}>{line || '\u00A0'}</div>;
                            })}
                          </pre>
                        </Box>
                      )}
                    </Box>
                  )}
                </Box>
              );
            })}
        </Stack>
      </ScrollArea>
    </Box>
  );
}
