import { describe, it, expect } from 'vitest';
import { testAs } from './auth.helpers';
import { internal } from '../_generated/api';

describe('workspaceTasks', () => {
  it('creates a task with todo status', async () => {
    const t = testAs('u-1');
    await t.mutation(internal.workspaceTasks.create, {
      sessionId: 's-1', createdBy: 'u-1', displayName: 'Josh', title: 'Fix navbar alignment',
    });
    const list = await t.query(internal.workspaceTasks.listBySession, { sessionId: 's-1' });
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('todo');
    expect(list[0].title).toBe('Fix navbar alignment');
  });

  it('transitions status through todo → doing → done', async () => {
    const t = testAs('u-1');
    const id = await t.mutation(internal.workspaceTasks.create, {
      sessionId: 's-1', createdBy: 'u-1', displayName: 'Josh', title: 'Task A',
    });
    await t.mutation(internal.workspaceTasks.updateStatus, { taskId: id, status: 'doing' });
    let list = await t.query(internal.workspaceTasks.listBySession, { sessionId: 's-1' });
    expect(list[0].status).toBe('doing');

    await t.mutation(internal.workspaceTasks.updateStatus, { taskId: id, status: 'done' });
    list = await t.query(internal.workspaceTasks.listBySession, { sessionId: 's-1' });
    expect(list[0].status).toBe('done');
  });

  it('assigns a user to a task', async () => {
    const t = testAs('u-1');
    const id = await t.mutation(internal.workspaceTasks.create, {
      sessionId: 's-1', createdBy: 'u-1', displayName: 'Josh', title: 'Task B',
    });
    await t.mutation(internal.workspaceTasks.assign, { taskId: id, assignee: 'u-2', assigneeDisplayName: 'Alice' });
    const list = await t.query(internal.workspaceTasks.listBySession, { sessionId: 's-1' });
    expect(list[0].assignee).toBe('u-2');
    expect(list[0].assigneeDisplayName).toBe('Alice');
  });

  it('discards a task', async () => {
    const t = testAs('u-1');
    const id = await t.mutation(internal.workspaceTasks.create, {
      sessionId: 's-1', createdBy: 'u-1', displayName: 'Josh', title: 'Task C',
    });
    await t.mutation(internal.workspaceTasks.updateStatus, { taskId: id, status: 'discarded' });
    const list = await t.query(internal.workspaceTasks.listBySession, { sessionId: 's-1' });
    expect(list[0].status).toBe('discarded');
  });
});
