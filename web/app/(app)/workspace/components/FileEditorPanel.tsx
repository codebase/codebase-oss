'use client';

import { authedBackendFetch } from '@/lib/backendAuth';
import { getPreviewDomain } from '@/lib/previewOrigin';
import { useState, useCallback, useRef, useEffect } from 'react';
import { Box, Center, Loader, Text, Stack, ScrollArea } from '@mantine/core';
import { IconFile } from '@tabler/icons-react';
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-async-light';
import oneDark from 'react-syntax-highlighter/dist/esm/styles/prism/one-dark';
import DOMPurify from 'isomorphic-dompurify';
import dynamic from 'next/dynamic';
import type { FileInfo, EditorMode, ColorScheme } from '../types';
import { detectLanguage, detectMonacoLanguage, isImageFile, isSvgFile, isDiagramFile, getBackendHttpBase } from '../utils';
import { FileEditorHeader } from './FileEditorHeader';
import { DiagramViewer } from './DiagramViewer';
import type { DiagramViewMode } from './DiagramViewer';

// Lazy-load Monaco to avoid SSR issues and reduce initial bundle
const MonacoEditor = dynamic(() => import('@monaco-editor/react').then(mod => mod.default), {
  ssr: false,
  loading: () => (
    <Center style={{ height: '100%', minHeight: 200 }}>
      <Stack align="center" gap="xs">
        <Loader size="sm" />
        <Text size="xs" c="dimmed">Loading editor…</Text>
      </Stack>
    </Center>
  ),
});

export interface FileEditorPanelProps {
  file: FileInfo;
  projectId: string | null;
  isDark: boolean;
  colors: ColorScheme;
  modifiedFiles: Map<string, string>;
  onModifiedFilesChange: (files: Map<string, string>) => void;
  onClose: () => void;
  onSuggest: (file: FileInfo, content: string) => void;
  onFileContentUpdate: (filePath: string, content: string) => void;
}

export function FileEditorPanel({
  file,
  projectId,
  isDark,
  colors,
  modifiedFiles,
  onModifiedFilesChange,
  onClose,
  onSuggest,
  onFileContentUpdate,
}: FileEditorPanelProps) {
  // Auto-open in edit mode for empty/new files so user can start typing
  const isNewEmptyFile = !file.content && file.size === undefined;
  const [mode, setMode] = useState<EditorMode>(isNewEmptyFile ? 'advanced' : 'view');
  const [content, setContent] = useState<string>(file.content || '');
  const [originalContent, setOriginalContent] = useState<string>(file.content || '');
  const [isLoading, setIsLoading] = useState(!file.content);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editorRef = useRef<unknown>(null);
  const currentFileRef = useRef<string>(file.path);
  const [diagramViewMode, setDiagramViewMode] = useState<DiagramViewMode>('preview');

  const isModified = content !== originalContent;
  const isDiagram = isDiagramFile(file.name);

  // ---------- Load file content ----------
  useEffect(() => {
    // If the file changed, reset state
    if (currentFileRef.current !== file.path) {
      currentFileRef.current = file.path;
      // Open new empty files in edit mode so user can start typing
      const isEmpty = !file.content && file.size === undefined;
      setMode(isEmpty ? 'advanced' : 'view');
      setError(null);
    }

    // Check if we have modified content in the buffer
    const buffered = modifiedFiles.get(file.path);
    if (buffered !== undefined) {
      setContent(buffered);
      setOriginalContent(file.content || '');
      setIsLoading(false);
      return;
    }

    // Use inline content if available
    if (file.content) {
      setContent(file.content);
      setOriginalContent(file.content);
      setIsLoading(false);
      return;
    }

    // Fetch from backend
    if (!projectId) {
      setError('Project files are not available yet.');
      setIsLoading(false);
      return;
    }

    const fetchContent = async () => {
      setIsLoading(true);
      setError(null);
      const base = getBackendHttpBase();
      const encodedPath = file.path
        .split('/')
        .map(s => encodeURIComponent(s))
        .join('/');

      try {
        // Image files — store URL
        if (isImageFile(file.name)) {
          const url = `${base}/preview/${encodeURIComponent(projectId)}/${encodedPath}`;
          setContent(url);
          setOriginalContent(url);
          setIsLoading(false);
          return;
        }

        // Try the same-origin preview route first, then read-file. With a
        // preview domain that route redirects to the project's own origin,
        // which refuses a private preview to a fetch without its cookie.
        let text: string | null = null;
        if (!getPreviewDomain()) {
          try {
            const resp = await fetch(`${base}/preview/${encodeURIComponent(projectId)}/${encodedPath}`);
            if (resp.ok) text = await resp.text();
          } catch { /* fallback */ }
        }

        if (!text) {
          const resp = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/read-file?path=${encodeURIComponent(file.path)}`);
          if (resp.ok) text = await resp.text();
        }

        if (!text) throw new Error('File content not available. It may load once the build completes.');

        setContent(text);
        setOriginalContent(text);
        onFileContentUpdate(file.path, text);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load file');
      } finally {
        setIsLoading(false);
      }
    };

    fetchContent();
  }, [file.path, file.content, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Handle content change from Monaco ----------
  const handleEditorChange = useCallback((value: string | undefined) => {
    const newContent = value ?? '';
    setContent(newContent);

    // Update modified files map
    const next = new Map(modifiedFiles);
    if (newContent !== originalContent) {
      next.set(file.path, newContent);
    } else {
      next.delete(file.path);
    }
    onModifiedFilesChange(next);
  }, [file.path, originalContent, modifiedFiles, onModifiedFilesChange]);

  // ---------- Save ----------
  const handleSave = useCallback(async () => {
    if (!projectId || !isModified) return;
    setIsSaving(true);
    try {
      const base = getBackendHttpBase();
      const resp = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/write-file`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: file.path, content }),
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({ error: 'Save failed' }));
        throw new Error(data.error || `Save failed (${resp.status})`);
      }

      setOriginalContent(content);
      onFileContentUpdate(file.path, content);

      // Remove from modified files map
      const next = new Map(modifiedFiles);
      next.delete(file.path);
      onModifiedFilesChange(next);
    } catch (err) {
      console.error('Failed to save file:', err);
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setIsSaving(false);
    }
  }, [projectId, isModified, file.path, content, modifiedFiles, onModifiedFilesChange, onFileContentUpdate]);

  // ---------- Keyboard shortcut: Cmd+S ----------
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        if (mode === 'advanced' && isModified) {
          handleSave();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [mode, isModified, handleSave]);

  // ---------- Monaco mount ----------
  const handleEditorMount = useCallback((editor: unknown) => {
    editorRef.current = editor;
  }, []);

  // ---------- Render: Loading ----------
  if (isLoading) {
    return (
      <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: colors.panelBg }}>
        <FileEditorHeader
          file={file}
          mode={mode}
          isModified={false}
          isSaving={false}
          isDark={isDark}
          colors={colors}
          content=""
          onModeChange={setMode}
          onSave={handleSave}
          onClose={onClose}
          onSuggest={() => onSuggest(file, content)}
        />
        <Center style={{ flex: 1 }}>
          <Stack align="center" gap="xs">
            <Loader size="sm" />
            <Text size="xs" c={colors.textMuted}>Loading file…</Text>
          </Stack>
        </Center>
      </Box>
    );
  }

  // ---------- Render: Error ----------
  if (error) {
    return (
      <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: colors.panelBg }}>
        <FileEditorHeader
          file={file}
          mode={mode}
          isModified={false}
          isSaving={false}
          isDark={isDark}
          colors={colors}
          content=""
          onModeChange={setMode}
          onSave={handleSave}
          onClose={onClose}
          onSuggest={() => onSuggest(file, content)}
        />
        <Center style={{ flex: 1, padding: 24 }}>
          <Stack align="center" gap="sm">
            <Box
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(239, 68, 68, 0.08)',
                border: '1px solid rgba(239, 68, 68, 0.12)',
              }}
            >
              <IconFile size={20} color="rgba(239, 68, 68, 0.6)" />
            </Box>
            <Text size="sm" fw={500} c={colors.textSecondary}>Unable to load file</Text>
            <Text size="xs" c={colors.textMuted} maw={320} ta="center" style={{ lineHeight: 1.5 }}>
              {error}
            </Text>
          </Stack>
        </Center>
      </Box>
    );
  }

  // ---------- Render: Image ----------
  if (isImageFile(file.name)) {
    return (
      <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: colors.panelBg }}>
        <FileEditorHeader
          file={file}
          mode="view"
          isModified={false}
          isSaving={false}
          isDark={isDark}
          colors={colors}
          content={content}
          onModeChange={() => {}} // No mode toggle for images
          onSave={handleSave}
          onClose={onClose}
          onSuggest={() => onSuggest(file, content)}
        />
        <Center style={{ flex: 1, padding: 24 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={content}
            alt={file.name}
            style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 8, objectFit: 'contain' }}
          />
        </Center>
      </Box>
    );
  }

  // ---------- Render: SVG ----------
  if (isSvgFile(file.name)) {
    return (
      <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: colors.panelBg }}>
        <FileEditorHeader
          file={file}
          mode={mode}
          isModified={isModified}
          isSaving={isSaving}
          isDark={isDark}
          colors={colors}
          content={content}
          onModeChange={setMode}
          onSave={handleSave}
          onClose={onClose}
          onSuggest={() => onSuggest(file, content)}
        />
        {mode === 'view' ? (
          <Center style={{ flex: 1, padding: 24 }}>
            <Box
              style={{
                maxWidth: '100%',
                maxHeight: '100%',
                background: isDark ? '#1a1a1a' : '#eef0f4',
                borderRadius: 8,
                padding: 24,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              dangerouslySetInnerHTML={{
                __html: DOMPurify.sanitize(content || '', { USE_PROFILES: { svg: true, svgFilters: true } }),
              }}
            />
          </Center>
        ) : (
          <Box style={{ flex: 1, minHeight: 0 }}>
            <MonacoEditor
              height="100%"
              language="xml"
              theme={isDark ? 'vs-dark' : 'light'}
              value={content}
              onChange={handleEditorChange}
              onMount={handleEditorMount}
              options={{
                fontSize: 13,
                lineHeight: 20,
                minimap: { enabled: true, scale: 1 },
                scrollBeyondLastLine: false,
                wordWrap: 'on',
                renderWhitespace: 'selection',
                bracketPairColorization: { enabled: true },
                padding: { top: 8, bottom: 8 },
                smoothScrolling: true,
                cursorBlinking: 'smooth',
                cursorSmoothCaretAnimation: 'on',
              }}
            />
          </Box>
        )}
      </Box>
    );
  }

  // ---------- Render: Code file ----------
  // For diagram files, support code/preview/split modes
  if (isDiagram) {
    const showCode = diagramViewMode === 'code' || diagramViewMode === 'split';
    const showPreview = diagramViewMode === 'preview' || diagramViewMode === 'split';

    return (
      <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: colors.panelBg }}>
        {/* Diagram toolbar replaces the standard header */}
        <DiagramViewer
          source={content}
          fileName={file.name}
          isDark={isDark}
          colors={colors}
          viewMode={diagramViewMode}
          onViewModeChange={setDiagramViewMode}
          onSourceChange={(newSource) => {
            setContent(newSource);
            const next = new Map(modifiedFiles);
            if (newSource !== originalContent) {
              next.set(file.path, newSource);
            } else {
              next.delete(file.path);
            }
            onModifiedFilesChange(next);
          }}
        />
        {showCode && !showPreview && (
          <Box style={{ flex: 1, minHeight: 0 }}>
            <MonacoEditor
              height="100%"
              language={detectMonacoLanguage(file.name)}
              theme={isDark ? 'vs-dark' : 'light'}
              value={content}
              onChange={handleEditorChange}
              onMount={handleEditorMount}
              options={{
                fontSize: 13,
                lineHeight: 20,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                wordWrap: 'on',
                renderWhitespace: 'selection',
                padding: { top: 8, bottom: 8 },
                smoothScrolling: true,
                cursorBlinking: 'smooth',
                cursorSmoothCaretAnimation: 'on',
                tabSize: 2,
              }}
            />
          </Box>
        )}
        {showCode && showPreview && (
          <Box style={{ flex: 1, display: 'flex', minHeight: 0 }}>
            <Box style={{ flex: 1, minWidth: 0, borderRight: `1px solid ${colors.border}` }}>
              <MonacoEditor
                height="100%"
                language={detectMonacoLanguage(file.name)}
                theme={isDark ? 'vs-dark' : 'light'}
                value={content}
                onChange={handleEditorChange}
                onMount={handleEditorMount}
                options={{
                  fontSize: 13,
                  lineHeight: 20,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  wordWrap: 'on',
                  padding: { top: 8, bottom: 8 },
                  smoothScrolling: true,
                  cursorBlinking: 'smooth',
                  cursorSmoothCaretAnimation: 'on',
                  tabSize: 2,
                }}
              />
            </Box>
            <Box style={{ flex: 1, minWidth: 0 }}>
              {/* Preview pane is already rendered inside DiagramViewer */}
            </Box>
          </Box>
        )}
      </Box>
    );
  }

  // ---------- Render: Standard code file ----------
  return (
    <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: colors.panelBg }}>
      <FileEditorHeader
        file={file}
        mode={mode}
        isModified={isModified}
        isSaving={isSaving}
        isDark={isDark}
        colors={colors}
        content={content}
        onModeChange={setMode}
        onSave={handleSave}
        onClose={onClose}
        onSuggest={() => onSuggest(file, content)}
      />
      {mode === 'view' ? (
        <ScrollArea style={{ flex: 1 }} scrollbarSize={8}>
          <SyntaxHighlighter
            language={detectLanguage(file.name)}
            style={oneDark}
            showLineNumbers
            wrapLongLines
            customStyle={{
              margin: 0,
              borderRadius: 0,
              fontSize: '0.8rem',
              lineHeight: 1.6,
              border: 'none',
              background: isDark ? '#0c0816' : '#eef0f4',
              minHeight: '100%',
            }}
          >
            {content || '// File is empty'}
          </SyntaxHighlighter>
        </ScrollArea>
      ) : (
        <Box style={{ flex: 1, minHeight: 0 }}>
          <MonacoEditor
            height="100%"
            language={detectMonacoLanguage(file.name)}
            theme={isDark ? 'vs-dark' : 'light'}
            value={content}
            onChange={handleEditorChange}
            onMount={handleEditorMount}
            options={{
              fontSize: 13,
              lineHeight: 20,
              minimap: { enabled: true, scale: 1 },
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              renderWhitespace: 'selection',
              bracketPairColorization: { enabled: true },
              padding: { top: 8, bottom: 8 },
              smoothScrolling: true,
              cursorBlinking: 'smooth',
              cursorSmoothCaretAnimation: 'on',
              formatOnPaste: true,
              formatOnType: true,
              autoIndent: 'full',
              tabSize: 2,
              folding: true,
              foldingStrategy: 'indentation',
              quickSuggestions: true,
            }}
          />
        </Box>
      )}
    </Box>
  );
}
