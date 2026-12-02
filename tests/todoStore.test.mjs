import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  addTodoItem,
  deleteTodoItem,
  loadTodos,
  toggleTodoItem,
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

  it('adds, persists, ticks/unticks, and deletes todo items with full ISO timestamps', () => {
    const dir = createTempDir();
    try {
      const filePath = path.join(dir, 'todos.json');
      const createdAt1 = '2026-12-02T11:00:00.000Z';
      const createdAt2 = '2026-12-02T11:05:00.000Z';
      const completedAt1 = '2026-12-02T11:10:00.000Z';

      const afterFirst = addTodoItem(filePath, '  Review PR #42  ', createdAt1);
      assert.equal(afterFirst.length, 1);
      assert.equal(afterFirst[0].text, 'Review PR #42');
      assert.equal(afterFirst[0].done, false);
      assert.equal(afterFirst[0].createdAt, createdAt1);
      assert.equal(afterFirst[0].completedAt, null);

      const afterSecond = addTodoItem(filePath, 'Ship release notes', createdAt2);
      assert.equal(afterSecond.length, 2);
      assert.equal(afterSecond[0].text, 'Ship release notes');
      assert.equal(afterSecond[1].text, 'Review PR #42');

      const firstId = afterFirst[0].id;
      const afterTick = toggleTodoItem(filePath, firstId, completedAt1);
      const ticked = afterTick.find((t) => t.id === firstId);
      assert.ok(ticked);
      assert.equal(ticked.done, true);
      assert.equal(ticked.completedAt, completedAt1);

      const afterUntick = toggleTodoItem(filePath, firstId, '2026-12-02T11:12:00.000Z');
      const unticked = afterUntick.find((t) => t.id === firstId);
      assert.ok(unticked);
      assert.equal(unticked.done, false);
      assert.equal(unticked.completedAt, null);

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

  it('rejects empty text, unknown ids, and corrupted files loudly without silent fallback', () => {
    const dir = createTempDir();
    try {
      const filePath = path.join(dir, 'todos.json');
      assert.throws(() => addTodoItem(filePath, '   '), /cannot be empty/i);
      assert.throws(() => toggleTodoItem(filePath, 'missing-id'), /not found/i);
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
