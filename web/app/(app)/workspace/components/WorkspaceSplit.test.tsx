// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceSplit } from './WorkspaceSplit';
import { DesktopWorkspaceFrame } from './DesktopWorkspaceFrame';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('workspace resizing', () => {
  it('offers bounded keyboard resizing for both axes', () => {
    render(<WorkspaceSplit label="Chat width" first="Chat" second="Build" />);
    const separator = screen.getByRole('separator', { name: 'Chat width' });
    fireEvent.keyDown(separator, { key: 'ArrowRight' });
    expect(separator).toHaveAttribute('aria-valuenow', '36');
    for (let i = 0; i < 40; i++) fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator).toHaveAttribute('aria-valuenow', '24');
    cleanup();
    render(<WorkspaceSplit vertical label="Dock height" initial={70} first="Build" second="Logs" />);
    const dock = screen.getByRole('separator', { name: 'Dock height' });
    fireEvent.keyDown(dock, { key: 'ArrowUp' });
    expect(dock).toHaveAttribute('aria-valuenow', '68');
    expect(dock).toHaveAttribute('aria-orientation', 'horizontal');
  });

  it('restores page interaction styles after an interrupted drag', () => {
    vi.stubGlobal('PointerEvent', MouseEvent);
    document.body.style.cursor = 'crosshair';
    document.body.style.userSelect = 'text';
    const { unmount } = render(<WorkspaceSplit label="Chat width" first="Chat" second="Build" />);
    const separator = screen.getByRole('separator');
    fireEvent.pointerDown(separator, { button: 0 });
    expect(document.body.style.cursor).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');
    unmount();
    expect(document.body.style.cursor).toBe('crosshair');
    expect(document.body.style.userSelect).toBe('text');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  });

  it('preserves the composer and preview across chat collapse', () => {
    const mounted = vi.fn();
    function Preview() { mounted(); return <iframe title="Preview" />; }
    render(<MantineProvider><DesktopWorkspaceFrame desktop conversation="Conversation" composer={<textarea aria-label="Prompt" />}><Preview /></DesktopWorkspaceFrame></MantineProvider>);
    const preview = screen.getByTitle('Preview');
    const prompt = screen.getByRole('textbox', { name: 'Prompt' });
    fireEvent.change(prompt, { target: { value: 'Keep my draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Collapse conversation' }));
    expect(screen.queryByRole('textbox', { name: 'Prompt' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand conversation' }));
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toBe(prompt);
    expect(prompt).toHaveValue('Keep my draft');
    expect(screen.getByTitle('Preview')).toBe(preview);
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it('does not mount desktop chat or resizing on compact screens', () => {
    render(<DesktopWorkspaceFrame desktop={false} conversation="Desktop chat" composer={<textarea aria-label="Desktop prompt" />}><div>Compact workspace</div></DesktopWorkspaceFrame>);
    expect(screen.getByText('Compact workspace')).toBeInTheDocument();
    expect(screen.queryByText('Desktop chat')).not.toBeInTheDocument();
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
  });

  it('reopens a collapsed composer when a tool hands a request back to chat', () => {
    const frame = (focusRequest: number) => <MantineProvider><DesktopWorkspaceFrame desktop focusRequest={focusRequest} conversation="Conversation" composer={<textarea aria-label="Prompt" />}><div>Build</div></DesktopWorkspaceFrame></MantineProvider>;
    const { rerender } = render(frame(0));
    fireEvent.click(screen.getByRole('button', { name: 'Collapse conversation' }));
    rerender(frame(1));
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toBeVisible();
  });
});
