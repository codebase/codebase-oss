/**
 * Unit tests for backend/agent/streamParser.js
 * Tier 1 — Pure functions: extractThinking, accumulateToolCallDeltas
 */
import { describe, it, expect } from 'vitest';
import { extractThinking, accumulateToolCallDeltas } from '../agent/streamParser.js';

// ────────────────────────────────────────────────────────────────────────
// extractThinking
// ────────────────────────────────────────────────────────────────────────
describe('extractThinking', () => {
  it('should return null thinking and full visible when no tags present', () => {
    const result = extractThinking('Hello world');
    expect(result.thinking).toBeNull();
    expect(result.visible).toBe('Hello world');
  });

  it('should extract complete <thinking> block', () => {
    const text = '<thinking>I need to analyze this</thinking>Here is my answer';
    const result = extractThinking(text);
    expect(result.thinking).toBe('I need to analyze this');
    expect(result.visible).toBe('Here is my answer');
  });

  it('should extract complete <think> block (MiniMax format)', () => {
    const text = '<think>Processing request</think>The result is 42';
    const result = extractThinking(text);
    expect(result.thinking).toBe('Processing request');
    expect(result.visible).toBe('The result is 42');
  });

  it('should handle unclosed thinking tag (streaming delta)', () => {
    const text = '<thinking>I am still thinking about';
    const result = extractThinking(text);
    expect(result.thinking).toBe('I am still thinking about');
    expect(result.visible).toBe('');
  });

  it('should handle multiple thinking blocks', () => {
    const text = '<thinking>First thought</thinking>Output one<thinking>Second thought</thinking>Output two';
    const result = extractThinking(text);
    expect(result.thinking).toBe('First thoughtSecond thought');
    expect(result.visible).toContain('Output one');
    expect(result.visible).toContain('Output two');
  });

  it('should handle empty thinking tags', () => {
    const text = '<thinking></thinking>All visible';
    const result = extractThinking(text);
    expect(result.thinking).toBeNull(); // empty string becomes null
    expect(result.visible).toContain('All visible');
  });

  it('should handle text before thinking tag', () => {
    const text = 'Before<thinking>inner</thinking>After';
    const result = extractThinking(text);
    expect(result.thinking).toBe('inner');
    expect(result.visible).toContain('Before');
    expect(result.visible).toContain('After');
  });

  it('should handle mixed <thinking> and <think> tags', () => {
    const text = '<thinking>thought1</thinking>mid<think>thought2</think>end';
    const result = extractThinking(text);
    expect(result.thinking).toContain('thought1');
    expect(result.thinking).toContain('thought2');
    expect(result.visible).toContain('mid');
    expect(result.visible).toContain('end');
  });
});

// ────────────────────────────────────────────────────────────────────────
// accumulateToolCallDeltas
// ────────────────────────────────────────────────────────────────────────
describe('accumulateToolCallDeltas', () => {
  it('should initialize a new tool call from first delta', () => {
    const acc: any[] = [];
    accumulateToolCallDeltas(acc, [
      { index: 0, id: 'call_abc', function: { name: 'shell', arguments: '' } },
    ]);
    expect(acc.length).toBe(1);
    expect(acc[0].id).toBe('call_abc');
    expect(acc[0].function.name).toBe('shell');
    expect(acc[0].type).toBe('function');
  });

  it('should accumulate arguments progressively', () => {
    const acc: any[] = [];
    accumulateToolCallDeltas(acc, [
      { index: 0, id: 'call_abc', function: { name: 'shell', arguments: '' } },
    ]);
    accumulateToolCallDeltas(acc, [
      { index: 0, function: { arguments: '{"com' } },
    ]);
    accumulateToolCallDeltas(acc, [
      { index: 0, function: { arguments: 'mand":' } },
    ]);
    accumulateToolCallDeltas(acc, [
      { index: 0, function: { arguments: ' "ls"}' } },
    ]);
    expect(acc[0].function.arguments).toBe('{"command": "ls"}');
  });

  it('should handle missing index (Gemini behavior) — default to array position', () => {
    const acc: any[] = [];
    accumulateToolCallDeltas(acc, [
      { id: 'call_1', function: { name: 'write_file', arguments: '{}' } },
    ]);
    expect(acc.length).toBe(1);
    expect(acc[0].function.name).toBe('write_file');
  });

  it('should handle multiple tool calls', () => {
    const acc: any[] = [];
    accumulateToolCallDeltas(acc, [
      { index: 0, id: 'call_1', function: { name: 'shell', arguments: '{"cmd":"ls"}' } },
      { index: 1, id: 'call_2', function: { name: 'write_file', arguments: '{}' } },
    ]);
    expect(acc.length).toBe(2);
    expect(acc[0].function.name).toBe('shell');
    expect(acc[1].function.name).toBe('write_file');
  });

  it('should preserve extra_content for Gemini 3.x thought_signature', () => {
    const acc: any[] = [];
    accumulateToolCallDeltas(acc, [
      {
        index: 0,
        id: 'call_1',
        function: { name: 'shell', arguments: '{}' },
        extra_content: { thought_signature: 'sig123' },
      },
    ]);
    expect(acc[0].extra_content).toEqual({ thought_signature: 'sig123' });
  });

  it('should fill id from a later delta if initial is empty', () => {
    const acc: any[] = [];
    accumulateToolCallDeltas(acc, [
      { index: 0, function: { name: 'shell', arguments: '' } },
    ]);
    expect(acc[0].id).toBe('');
    accumulateToolCallDeltas(acc, [
      { index: 0, id: 'call_late' },
    ]);
    expect(acc[0].id).toBe('call_late');
  });
});
