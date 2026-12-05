import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const BACKEND = path.resolve(process.cwd());

function source(relativePath: string): string {
  return readFileSync(path.join(BACKEND, relativePath), 'utf8');
}

describe('ordinary GUI planning contract', () => {
  it('asks one material prebuild question and permits proceeding after it', () => {
    const processor = source('codex/questionGeneration.js');
    const handlers = source('ws/questionHandlers.js');
    const glue = source('glue/glueClient.js');

    expect(processor).toContain('const MAX_QUESTIONS = 1;');
    expect(processor).toContain('Ask the single highest-value preference question');
    expect(glue).toContain('Ask the single highest-value preference question');
    expect(processor).toContain('NEVER ask about framework, language, rendering mode, or setup');
    expect(glue).toContain('NEVER ask about framework, language, rendering mode, or setup');
    expect(processor).not.toContain('usually after 3-5 questions');
    expect(glue).not.toContain('usually after 3-5 questions');
    expect(handlers).toContain('if (session.questionCount < 1)');
  });

  it('keeps ordinary plans and implementation prompts centered on a compact entry path', () => {
    const glue = source('glue/glueClient.js');
    const planHandlers = source('ws/planHandlers.js');
    const questionHandlers = source('ws/questionHandlers.js');
    const workflowPolicy = source('services/buildWorkflowPolicy.js');
    const workPrompt = source('agent/prompts/howToWork.js');

    expect(glue).toContain('prefer src/App.tsx + src/index.css and at most 1-2 supporting modules');
    expect(glue).toContain('prefer app/page.tsx + app/globals.css and at most 1-2 supporting modules');
    expect(planHandlers).toContain('Start with the smallest coherent primary experience');
    expect(planHandlers).toContain('at most 1-2 supporting modules');
    expect(planHandlers).toContain('create those dependencies first and switch the live entry page to them only after they exist');
    expect(planHandlers).not.toContain('Start by implementing the main entry page');
    expect(planHandlers).toContain('Do not create one-off component, data, hook, helper, or style-guide files');
    expect(planHandlers).toContain('This is a direct initial build');
    expect(planHandlers).toContain('Do not call \\`propose_plan\\`, \\`task_create\\`, \\`task_update\\`, or \\`task_list\\`');
    expect(planHandlers).not.toContain("Use the filenames from the plan's File Structure");
    expect(workflowPolicy).toContain("workflow.mode === 'direct' && !workflow.prebuildPlan");
    expect(questionHandlers).toContain('shouldGeneratePrebuildPlan(scaffoldId)');
    expect(workPrompt).toContain('Do not add planning or task bookkeeping for a single-screen app or an obvious follow-up');
    expect(workPrompt).toContain('Do not repeatedly list the same tree or inspect unrelated files');
    expect(workPrompt).toContain('do not create scratch verification artifacts');
    expect(workPrompt).toContain('The platform builds, type-checks and browser-tests your app after you finish');
    expect(workPrompt).not.toContain('call `propose_plan` once');
  });
});
