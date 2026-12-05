// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CenteredPromptBar } from './CenteredPromptBar';

let compact = true;
const models = [
  { group: 'Codebase', items: [{ value: 'd4f', label: 'Codebase Auto' }] },
  { group: 'OpenRouter', items: [
    { value: 'z-ai/glm-5.3', label: 'GLM 5.3' },
    { value: 'qwen-large', label: 'Qwen 3.8', disabled: true, unavailableReason: 'No credit' },
  ] },
];

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => {
    const labels: Record<string, string> = {
      selectAiModel: 'Select AI model',
      selectModel: 'Select model',
      free: 'Free',
      create: 'Create',
      clearInput: 'Clear input',
      placeholder: 'Describe an app',
    };
    return labels[key] ?? key;
  },
}));

beforeEach(() => {
  compact = true;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: compact && query === '(max-width: 48em)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
});

function renderModelPicker(onModelChange = vi.fn()) {
  return render(
    <MantineProvider>
      <CenteredPromptBar
        value=""
        onChange={vi.fn()}
        onSend={vi.fn()}
        selectedModel="d4f"
        onModelChange={onModelChange}
        modelLabelMap={new Map([['d4f', 'Codebase Auto']])}
        modelPricingMap={new Map([['z-ai/glm-5.3', {
          provider: 'openrouter', inputCostPerMtok: 1.4, outputCostPerMtok: 4.4,
          isCheap: false, isFree: false,
        }]])}
        groupedModelData={models}
      />
    </MantineProvider>,
  );
}

describe('CenteredPromptBar mobile model picker', () => {
  it('uses the workspace command label without changing submission', async () => {
    const onSend = vi.fn();
    render(<MantineProvider><CenteredPromptBar value="Build a dashboard" onChange={vi.fn()} onSend={onSend} submitLabel="Build" /></MantineProvider>);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Build' }));
    expect(onSend).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('shows a flat model list without provider headings, preserving order and disabled states', async () => {
    const onModelChange = vi.fn();
    renderModelPicker(onModelChange);
    const picker = screen.getByRole('combobox', { name: 'Select AI model' });
    expect(picker.querySelector('optgroup')).toBeNull();
    expect(Array.from(picker.querySelectorAll('option')).map((item) => item.value))
      .toEqual(['d4f', 'z-ai/glm-5.3', 'qwen-large']);
    expect(screen.getByRole('option', { name: 'Qwen 3.8 — no credit' })).toBeDisabled();
    await userEvent.setup().selectOptions(picker, 'z-ai/glm-5.3');
    expect(onModelChange).toHaveBeenCalledWith('z-ai/glm-5.3');
  });

  it('uses a native select and changes models', async () => {
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    render(
      <MantineProvider>
        <CenteredPromptBar
          value=""
          onChange={vi.fn()}
          onSend={vi.fn()}
          selectedModel="auto"
          onModelChange={onModelChange}
          modelLabelMap={new Map([['auto', 'Codebase Auto']])}
          groupedModelData={[{
            group: 'Codebase',
            items: [
              { value: 'auto', label: 'Codebase Auto' },
              { value: 'qwen', label: 'Codebase Qwen' },
            ],
          }]}
        />
      </MantineProvider>,
    );

    const picker = screen.getByRole('combobox', { name: 'Select AI model' });
    await user.selectOptions(picker, 'qwen');
    expect(onModelChange).toHaveBeenCalledWith('qwen');
  });
});

describe('CenteredPromptBar desktop model picker', () => {
  it('omits provider headings while keeping model selection, price badges and unavailability', async () => {
    compact = false;
    const onModelChange = vi.fn();
    renderModelPicker(onModelChange);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Select AI model' }));
    const model = await screen.findByRole('button', { name: /^GLM 5.3/ });
    expect(screen.queryByText('Codebase', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText('OpenRouter', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByText('2x')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Qwen 3.8 — no credit/ })).toBeDisabled();
    await user.click(model);
    expect(onModelChange).toHaveBeenCalledWith('z-ai/glm-5.3');
  });
});
