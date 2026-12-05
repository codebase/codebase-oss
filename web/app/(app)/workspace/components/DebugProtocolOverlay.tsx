'use client';

import { useEffect, useRef } from 'react';
import { ActionIcon, Box, Text, Tooltip } from '@mantine/core';
import { IconDeviceGamepad2, IconX } from '@tabler/icons-react';

interface DebugProtocolOverlayProps {
  opened: boolean;
  onClose: () => void;
  currentProgressStep?: string;
  isGenerating: boolean;
  buildFinished: boolean;
  buildSucceeded: boolean;
  isDark?: boolean;
}

export function DebugProtocolOverlay({
  opened,
  onClose,
  currentProgressStep = '',
  isGenerating,
  buildFinished,
  buildSucceeded,
  isDark = true,
}: DebugProtocolOverlayProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const buildStateRef = useRef({
    isGenerating,
    buildFinished,
    buildSucceeded,
    currentProgressStep,
  });

  buildStateRef.current = {
    isGenerating,
    buildFinished,
    buildSucceeded,
    currentProgressStep,
  };

  useEffect(() => {
    if (!opened || !isGenerating) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'arcade:build-progress', step: currentProgressStep },
      window.location.origin,
    );
  }, [opened, isGenerating, currentProgressStep]);

  useEffect(() => {
    if (!opened || isGenerating || !buildFinished) return;
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: 'arcade:build-complete',
        ok: buildSucceeded,
      },
      window.location.origin,
    );
  }, [opened, isGenerating, buildFinished, buildSucceeded]);

  useEffect(() => {
    if (!opened) return;

    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== iframeRef.current?.contentWindow
      ) {
        return;
      }

      if (event.data?.type === 'arcade:exit') {
        onClose();
        return;
      }

      if (event.data?.type === 'arcade:ready') {
        const state = buildStateRef.current;
        if (state.isGenerating) {
          iframeRef.current?.contentWindow?.postMessage(
            {
              type: 'arcade:build-progress',
              step: state.currentProgressStep,
            },
            window.location.origin,
          );
        } else if (state.buildFinished) {
          iframeRef.current?.contentWindow?.postMessage(
            {
              type: 'arcade:build-complete',
              ok: state.buildSucceeded,
            },
            window.location.origin,
          );
        }
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [opened, onClose]);

  if (!opened) return null;

  const status = isGenerating
    ? currentProgressStep || 'Build running'
    : buildFinished
      ? buildSucceeded
        ? 'Build ready'
        : 'Build needs attention'
      : 'Build paused';

  return (
    <Box
      role="dialog"
      aria-modal="true"
      aria-label="Debug Protocol"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'grid',
        gridTemplateRows: '52px minmax(0, 1fr)',
        background: '#05070a',
      }}
    >
      <Box
        style={{
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '0 12px 0 16px',
          borderBottom: '1px solid rgba(255,255,255,0.12)',
          background: isDark ? '#11151b' : '#171b22',
          color: '#f8fafc',
        }}
      >
        <IconDeviceGamepad2 size={18} style={{ color: '#60a5fa', flexShrink: 0 }} />
        <Text size="sm" fw={700} style={{ flexShrink: 0 }}>
          Debug Protocol
        </Text>
        <Box
          aria-live="polite"
          style={{
            minWidth: 0,
            marginLeft: 6,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Box
            aria-hidden="true"
            style={{
              width: 7,
              height: 7,
              flexShrink: 0,
              borderRadius: '50%',
              background: isGenerating
                ? '#60a5fa'
                : buildSucceeded
                  ? '#22c55e'
                  : '#f59e0b',
              boxShadow: isGenerating ? '0 0 10px rgba(96,165,250,0.8)' : 'none',
            }}
          />
          <Text
            size="xs"
            style={{
              minWidth: 0,
              color: 'rgba(255,255,255,0.66)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {status}
          </Text>
        </Box>
        <Tooltip label="Return to build" withArrow>
          <ActionIcon
            aria-label="Return to build"
            variant="subtle"
            color="gray"
            size="lg"
            onClick={onClose}
            style={{ marginLeft: 'auto', flexShrink: 0, color: '#f8fafc' }}
          >
            <IconX size={19} />
          </ActionIcon>
        </Tooltip>
      </Box>

      <iframe
        ref={iframeRef}
        src="/arcade/debug-protocol/index.html?embed=1"
        title="Debug Protocol"
        allow="fullscreen; autoplay"
        tabIndex={0}
        onLoad={(event) => event.currentTarget.focus()}
        style={{
          width: '100%',
          height: '100%',
          border: 0,
          background: '#000',
        }}
      />
    </Box>
  );
}
