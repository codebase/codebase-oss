'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect, useMemo, useState } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const fingerprint = useMemo(() => {
    if (error?.digest) return error.digest;
    const rand = Math.random().toString(36).slice(2, 8);
    return `GLB-${Date.now().toString(36)}-${rand}`;
  }, [error?.digest]);

  const [copied, setCopied] = useState(false);
  const copyDetails = () => {
    const block = [
      `ref: ${fingerprint}`,
      `name: ${error?.name || 'Error'}`,
      `message: ${error?.message || '(no message)'}`,
      `route: ${typeof window !== 'undefined' ? window.location.pathname + window.location.search : ''}`,
      `time: ${new Date().toISOString()}`,
      error?.stack ? `stack: ${error.stack.split('\n').slice(0, 6).join(' | ')}` : '',
    ].filter(Boolean).join('\n');
    try {
      navigator.clipboard?.writeText(block);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  useEffect(() => {
    Sentry.captureException(error, { tags: { ref: fingerprint } });
  }, [error, fingerprint]);

  return (
    <html>
      <body style={{
        margin: 0,
        padding: 0,
        minHeight: '100vh',
        height: '100vh',
        background: '#060010',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        color: 'rgba(255,255,255,0.9)',
        overflow: 'hidden',
      }}>
        {/* Ambient glow */}
        <div style={{
          position: 'absolute',
          width: '120%',
          height: '120%',
          top: '-10%',
          left: '-10%',
          background: 'radial-gradient(ellipse at 40% 30%, rgba(59,130,246,0.12) 0%, transparent 60%), radial-gradient(ellipse at 65% 70%, rgba(139,92,246,0.08) 0%, transparent 55%)',
          pointerEvents: 'none',
        }} />

        <div style={{
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          textAlign: 'center',
          zIndex: 1,
          width: 'min(460px, calc(100vw - 48px))',
          padding: '0 24px',
        }}>
          {/* Brand: C favicon + wordmark */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0, marginBottom: 24 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span style={{
              fontSize: 22,
              fontWeight: 600,
              letterSpacing: '-0.02em',
              color: 'rgba(255,255,255,0.99)',
              marginLeft: -4,
              marginTop: 5,
            }}>
              odebase
            </span>
          </div>

          <h2 style={{
            fontSize: 'clamp(2rem, 6vw, 3rem)',
            fontWeight: 700,
            letterSpacing: '-0.03em',
            lineHeight: 1.1,
            margin: '0 0 16px',
            color: 'rgba(255,255,255,0.92)',
          }}>
            Something went wrong
          </h2>

          <p style={{
            color: 'rgba(255,255,255,0.4)',
            fontSize: 14,
            lineHeight: 1.6,
            margin: '0 0 16px',
          }}>
            We&apos;ve been notified and are looking into it.
          </p>

          {error?.message && (
            <p style={{
              color: 'rgba(239,68,68,0.7)',
              background: 'rgba(239,68,68,0.06)',
              border: '1px solid rgba(239,68,68,0.15)',
              borderRadius: 6,
              padding: '8px 12px',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 12,
              wordBreak: 'break-word',
              margin: '0 0 12px',
              textAlign: 'left',
            }}>
              {error.name && error.name !== 'Error' ? `${error.name}: ` : ''}
              {error.message.slice(0, 240)}
            </p>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 24 }}>
            <span style={{ color: 'rgba(255,255,255,0.35)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}>
              ref: {fingerprint}
            </span>
            <button
              onClick={copyDetails}
              style={{
                background: 'transparent',
                color: 'rgba(255,255,255,0.5)',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 6,
                padding: '4px 10px',
                fontSize: 11,
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {copied ? 'Copied' : 'Copy details'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
            <button
              onClick={reset}
              style={{
                background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)',
                color: '#fff',
                border: 'none',
                borderRadius: 20,
                padding: '10px 24px',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 2px 12px rgba(59,130,246,0.3)',
              }}
            >
              Try Again
            </button>
            <a
              href="/"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                background: 'rgba(255,255,255,0.06)',
                color: 'rgba(255,255,255,0.7)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: 20,
                padding: '10px 24px',
                fontSize: 14,
                fontWeight: 500,
                textDecoration: 'none',
                cursor: 'pointer',
              }}
            >
              Go Home
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
