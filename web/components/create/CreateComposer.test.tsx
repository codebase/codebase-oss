// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateComposer, useCreateComposer } from './CreateComposer';
import { buildCreateAgentPrompt, createHandoffStorageKey } from '@/lib/createDraft';

const mocks = vi.hoisted(() => ({
  push: vi.fn(), breakpoint: { isMobile: false, isTouchLikely: false },
  upload: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/hooks/useBreakpoint', () => ({ useBreakpoint: () => mocks.breakpoint }));
vi.mock('@/lib/fileAttachment', () => ({ uploadFiles: mocks.upload }));
vi.mock('@/app/(app)/workspace/hooks/useModels', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/(app)/workspace/hooks/useModels')>();
  return { modelItemLabel: actual.modelItemLabel, useModels: () => ({ selectedModel: 'd4f', groupedModelData: [], setSelectedModel: vi.fn() }) };
});
vi.mock('@/app/(app)/workspace/hooks/useSuggestions', () => ({ useSuggestions: () => [] }));
vi.mock('@/components/effects', () => ({ TextType: () => null }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));

describe('homepage and Create destination', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.clearAllMocks();
    mocks.breakpoint = { isMobile: false, isTouchLikely: false };
  });

  it.each([
    ['desktop', false, false],
    ['touchscreen laptop', false, true],
    ['narrow desktop window', true, false],
    ['phone', true, true],
  ])('routes %s to the one workspace without losing private prompt or uploaded references', async (_name, isMobile, isTouchLikely) => {
    mocks.breakpoint = { isMobile: Boolean(isMobile), isTouchLikely: Boolean(isTouchLikely) };
    const attachment = { name: 'reference.png', base64: 'aW1hZ2U=', type: 'image', mimeType: 'image/png' };
    mocks.upload.mockResolvedValue({ attachments: [attachment], errors: [] });
    const view = renderHook(() => useCreateComposer());
    act(() => {
      view.result.current.setBrief('A private task board');
      view.result.current.handleReferences([new File(['image'], 'reference.png')] as unknown as FileList);
    });
    await act(async () => { await view.result.current.handleCreate(); });
    expect(mocks.push).toHaveBeenCalledTimes(1);
    const url = new URL(mocks.push.mock.calls[0]![0], 'https://codebase.design');
    const draftId = url.searchParams.get('draft')!;
    expect(url.pathname).toBe(`/workspace/${draftId}`);
    expect(url.searchParams.has('mode')).toBe(false);
    expect(url.searchParams.get('create')).toBe('1');
    expect(url.href).not.toContain('private');
    expect(url.href).not.toContain('reference');
    expect(JSON.parse(sessionStorage.getItem(createHandoffStorageKey(draftId))!)).toMatchObject({
      brief: 'A private task board', agentPrompt: buildCreateAgentPrompt('A private task board', 'auto', 'blank'), modelId: 'd4f', attachments: [attachment],
    });
    view.unmount();
  });
});

describe('Create model picker', () => {
  it('omits provider groups without changing model IDs, order or availability', async () => {
    const hook = renderHook(() => useCreateComposer());
    const setSelectedModel = vi.fn();
    render(
      <MantineProvider>
        <CreateComposer controller={{
          ...hook.result.current,
          setSelectedModel,
          modelLabel: 'Codebase Auto',
          groupedModelData: [
            { group: 'Codebase', items: [{ value: 'd4f', label: 'Codebase Auto' }] },
            { group: 'OpenRouter', items: [
              { value: 'z-ai/glm-5.3', label: 'GLM 5.3' },
              { value: 'qwen-large', label: 'Qwen 3.8', disabled: true, unavailableReason: 'No credit' },
            ] },
          ],
        }} />
      </MantineProvider>,
    );
    const picker = screen.getByRole('combobox', { name: 'AI model' });
    expect(picker.querySelector('optgroup')).toBeNull();
    expect(Array.from(picker.querySelectorAll('option')).map((item) => item.value))
      .toEqual(['d4f', 'z-ai/glm-5.3', 'qwen-large']);
    expect(screen.getByRole('option', { name: 'Qwen 3.8 — no credit' })).toBeDisabled();
    await userEvent.setup().selectOptions(picker, 'z-ai/glm-5.3');
    expect(setSelectedModel).toHaveBeenCalledWith('z-ai/glm-5.3');
    hook.unmount();
  });
});
