import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  addTodoItem,
  cycleTodoItem,
  deleteTodoItem,
  loadTodos,
  reorderTodoItems,
  updateTodoItemText,
} from '../dist-electron/main/todoStore.js';
import {
  loadPersistedState,
  savePersistedState,
  DEFAULT_BOUNDS,
  DEFAULT_PREFERENCES,
} from '../dist-electron/main/preferences.js';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agy-todo-test-'));
}

describe('todoStore', () => {
  it('returns an empty list when the todo file does not exist yet', () => {
    const dir = createTempDir();
    try {
      const filePath = path.join(dir, 'todos.json');
      assert.deepEqual(loadTodos(filePath), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adds, cycles todo -> doing -> done -> todo, and deletes items with full ISO timestamps', () => {
    const dir = createTempDir();
    try {
      const filePath = path.join(dir, 'todos.json');
      const createdAt1 = '2026-12-02T11:00:00.000Z';
      const createdAt2 = '2026-12-02T11:05:00.000Z';
      const startedAt1 = '2026-12-02T11:08:00.000Z';
      const completedAt1 = '2026-12-02T11:10:00.000Z';

      const afterFirst = addTodoItem(filePath, '  Review PR #42  ', createdAt1);
      assert.equal(afterFirst.length, 1);
      assert.equal(afterFirst[0].text, 'Review PR #42');
      assert.equal(afterFirst[0].status, 'todo');
      assert.equal(afterFirst[0].createdAt, createdAt1);
      assert.equal(afterFirst[0].startedAt, null);
      assert.equal(afterFirst[0].completedAt, null);

      const afterSecond = addTodoItem(filePath, 'Ship release notes', createdAt2);
      assert.equal(afterSecond.length, 2);
      assert.equal(afterSecond[0].text, 'Ship release notes');
      assert.equal(afterSecond[1].text, 'Review PR #42');

      const firstId = afterFirst[0].id;

      // todo -> doing
      const afterDoing = cycleTodoItem(filePath, firstId, startedAt1);
      const doingItem = afterDoing.find((t) => t.id === firstId);
      assert.ok(doingItem);
      assert.equal(doingItem.status, 'doing');
      assert.equal(doingItem.startedAt, startedAt1);
      assert.equal(doingItem.completedAt, null);

      // doing -> done
      const afterDone = cycleTodoItem(filePath, firstId, completedAt1);
      const doneItem = afterDone.find((t) => t.id === firstId);
      assert.ok(doneItem);
      assert.equal(doneItem.status, 'done');
      assert.equal(doneItem.startedAt, startedAt1);
      assert.equal(doneItem.completedAt, completedAt1);

      // done -> todo
      const afterReset = cycleTodoItem(filePath, firstId, '2026-12-02T11:12:00.000Z');
      const resetItem = afterReset.find((t) => t.id === firstId);
      assert.ok(resetItem);
      assert.equal(resetItem.status, 'todo');
      assert.equal(resetItem.startedAt, null);
      assert.equal(resetItem.completedAt, null);

      const afterDelete = deleteTodoItem(filePath, firstId);
      assert.equal(afterDelete.length, 1);
      assert.equal(afterDelete[0].text, 'Ship release notes');

      // Reload from disk to confirm persistence
      const reloaded = loadTodos(filePath);
      assert.deepEqual(reloaded, afterDelete);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('edits todo text cleanly while preserving status and timestamps, and rejects empty text', () => {
    const dir = createTempDir();
    try {
      const filePath = path.join(dir, 'todos.json');
      const createdAt = '2026-12-02T11:00:00.000Z';
      const startedAt = '2026-12-02T11:05:00.000Z';
      const added = addTodoItem(filePath, 'Original task', createdAt);
      const id = added[0].id;
      cycleTodoItem(filePath, id, startedAt);

      const edited = updateTodoItemText(filePath, id, '  Updated task text  ');
      assert.equal(edited.length, 1);
      assert.equal(edited[0].text, 'Updated task text');
      assert.equal(edited[0].status, 'doing');
      assert.equal(edited[0].createdAt, createdAt);
      assert.equal(edited[0].startedAt, startedAt);

      assert.equal(loadTodos(filePath)[0].text, 'Updated task text');
      assert.throws(() => updateTodoItemText(filePath, id, '   '), /cannot be empty/i);
      assert.throws(() => updateTodoItemText(filePath, 'missing-id', 'Valid'), /not found/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('manually reorders todos by priority and rejects invalid permutations loudly', () => {
    const dir = createTempDir();
    try {
      const filePath = path.join(dir, 'todos.json');
      const r1 = addTodoItem(filePath, 'Low priority', '2026-12-02T11:00:00.000Z');
      const r2 = addTodoItem(filePath, 'Medium priority', '2026-12-02T11:01:00.000Z');
      const r3 = addTodoItem(filePath, 'High priority', '2026-12-02T11:02:00.000Z');
      const lowId = r1[0].id;
      const medId = r2[0].id;
      const highId = r3[0].id;

      // Move Low to top, High to bottom
      const reordered = reorderTodoItems(filePath, [lowId, medId, highId]);
      assert.deepEqual(
        reordered.map((t) => t.text),
        ['Low priority', 'Medium priority', 'High priority']
      );

      // Reload from disk to confirm priority order persists
      assert.deepEqual(
        loadTodos(filePath).map((t) => t.id),
        [lowId, medId, highId]
      );

      // Reject mismatched count, duplicates, or unknown IDs without altering stored order
      assert.throws(() => reorderTodoItems(filePath, [lowId, medId]), /count/i);
      assert.throws(() => reorderTodoItems(filePath, [lowId, lowId, highId]), /duplicate/i);
      assert.throws(() => reorderTodoItems(filePath, [lowId, medId, 'unknown-id']), /not found/i);

      assert.deepEqual(
        loadTodos(filePath).map((t) => t.id),
        [lowId, medId, highId]
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migrates legacy v1 boolean done items seamlessly on load', () => {
    const dir = createTempDir();
    try {
      const filePath = path.join(dir, 'todos.json');
      fs.writeFileSync(
        filePath,
        JSON.stringify({
          version: 1,
          items: [
            {
              id: 'legacy-1',
              text: 'Old unchecked',
              done: false,
              createdAt: '2026-12-01T08:00:00.000Z',
              completedAt: null,
            },
            {
              id: 'legacy-2',
              text: 'Old checked',
              done: true,
              createdAt: '2026-12-01T08:05:00.000Z',
              completedAt: '2026-12-01T09:00:00.000Z',
            },
          ],
        }),
        'utf-8'
      );

      const loaded = loadTodos(filePath);
      assert.equal(loaded.length, 2);
      assert.equal(loaded[0].status, 'todo');
      assert.equal(loaded[0].startedAt, null);
      assert.equal(loaded[1].status, 'done');
      assert.equal(loaded[1].completedAt, '2026-12-01T09:00:00.000Z');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects empty text, unknown ids, and corrupted files loudly without silent fallback', () => {
    const dir = createTempDir();
    try {
      const filePath = path.join(dir, 'todos.json');
      assert.throws(() => addTodoItem(filePath, '   '), /cannot be empty/i);
      assert.throws(() => cycleTodoItem(filePath, 'missing-id'), /not found/i);
      assert.throws(() => deleteTodoItem(filePath, 'missing-id'), /not found/i);

      fs.writeFileSync(filePath, '{not valid json', 'utf-8');
      assert.throws(() => loadTodos(filePath), /corrupted/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists todoExpanded preference cleanly', () => {
    const dir = createTempDir();
    try {
      const statePath = path.join(dir, 'window-state.json');
      savePersistedState(statePath, {
        preferences: { ...DEFAULT_PREFERENCES, todoExpanded: true },
        bounds: { ...DEFAULT_BOUNDS },
        dismissedUnread: {},
      });
      const loaded = loadPersistedState(statePath);
      assert.equal(loaded.preferences.todoExpanded, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
