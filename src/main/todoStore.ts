import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { TodoItem, TodoStatus } from '../shared/types.js';

interface TodoFilePayload {
  version: number;
  items: TodoItem[];
}

const CURRENT_TODO_VERSION = 2;
const MAX_TODO_TEXT_LENGTH = 500;

function isValidStatus(value: unknown): value is TodoStatus {
  return value === 'todo' || value === 'doing' || value === 'done';
}

export function getNextTodoStatus(status: TodoStatus): TodoStatus {
  if (status === 'todo') return 'doing';
  if (status === 'doing') return 'done';
  return 'todo';
}

function assertValidTodoItem(raw: unknown, index: number): TodoItem {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Invalid todo entry at index ${index}`);
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.trim().length === 0) {
    throw new Error(`Invalid todo id at index ${index}`);
  }
  if (typeof obj.text !== 'string' || obj.text.trim().length === 0) {
    throw new Error(`Invalid todo text at index ${index}`);
  }

  let status: TodoStatus;
  if (isValidStatus(obj.status)) {
    status = obj.status;
  } else if (typeof obj.done === 'boolean') {
    // Seamless upgrade from v1 boolean done schema
    status = obj.done ? 'done' : 'todo';
  } else {
    throw new Error(`Invalid todo status at index ${index}`);
  }

  if (typeof obj.createdAt !== 'string' || obj.createdAt.trim().length === 0) {
    throw new Error(`Invalid todo createdAt timestamp at index ${index}`);
  }

  let startedAt: string | null = null;
  if (obj.startedAt !== undefined && obj.startedAt !== null) {
    if (typeof obj.startedAt !== 'string' || obj.startedAt.trim().length === 0) {
      throw new Error(`Invalid todo startedAt timestamp at index ${index}`);
    }
    startedAt = obj.startedAt;
  }

  if (
    obj.completedAt !== null &&
    (typeof obj.completedAt !== 'string' || obj.completedAt.trim().length === 0)
  ) {
    throw new Error(`Invalid todo completedAt timestamp at index ${index}`);
  }

  return {
    id: obj.id,
    text: obj.text,
    status,
    createdAt: obj.createdAt,
    startedAt,
    completedAt: obj.completedAt,
  };
}

export function loadTodos(filePath: string): TodoItem[] {
  if (!fs.existsSync(filePath)) {
    return [];
  }

  const rawText = fs.readFileSync(filePath, 'utf-8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Todo file is corrupted (${filePath}): ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Todo file has unexpected root format (${filePath})`);
  }

  const payload = parsed as Record<string, unknown>;
  if (!Array.isArray(payload.items)) {
    throw new Error(`Todo file is missing an items array (${filePath})`);
  }

  return payload.items.map((item, idx) => assertValidTodoItem(item, idx));
}

export function saveTodos(filePath: string, items: TodoItem[]): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const payload: TodoFilePayload = {
    version: CURRENT_TODO_VERSION,
    items,
  };
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

export function addTodoItem(
  filePath: string,
  rawText: string,
  nowIso: string = new Date().toISOString()
): TodoItem[] {
  if (typeof rawText !== 'string') {
    throw new Error('Todo text must be a string');
  }
  const text = rawText.trim();
  if (text.length === 0) {
    throw new Error('Todo text cannot be empty');
  }
  if (text.length > MAX_TODO_TEXT_LENGTH) {
    throw new Error(`Todo text cannot exceed ${MAX_TODO_TEXT_LENGTH} characters`);
  }

  const current = loadTodos(filePath);
  const nextItem: TodoItem = {
    id: crypto.randomUUID(),
    text,
    status: 'todo',
    createdAt: nowIso,
    startedAt: null,
    completedAt: null,
  };
  const updated = [nextItem, ...current];
  saveTodos(filePath, updated);
  return updated;
}

export function updateTodoItemText(
  filePath: string,
  id: string,
  rawText: string
): TodoItem[] {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Todo id is required');
  }
  if (typeof rawText !== 'string') {
    throw new Error('Todo text must be a string');
  }
  const text = rawText.trim();
  if (text.length === 0) {
    throw new Error('Todo text cannot be empty');
  }
  if (text.length > MAX_TODO_TEXT_LENGTH) {
    throw new Error(`Todo text cannot exceed ${MAX_TODO_TEXT_LENGTH} characters`);
  }

  const current = loadTodos(filePath);
  let found = false;
  const updated = current.map((item) => {
    if (item.id !== id) return item;
    found = true;
    return {
      ...item,
      text,
    };
  });

  if (!found) {
    throw new Error(`Todo item not found: ${id}`);
  }

  saveTodos(filePath, updated);
  return updated;
}

export function cycleTodoItem(
  filePath: string,
  id: string,
  nowIso: string = new Date().toISOString()
): TodoItem[] {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Todo id is required');
  }
  const current = loadTodos(filePath);
  let found = false;
  const updated = current.map((item) => {
    if (item.id !== id) return item;
    found = true;
    const nextStatus = getNextTodoStatus(item.status);
    if (nextStatus === 'doing') {
      return {
        ...item,
        status: 'doing' as const,
        startedAt: nowIso,
        completedAt: null,
      };
    }
    if (nextStatus === 'done') {
      return {
        ...item,
        status: 'done' as const,
        completedAt: nowIso,
      };
    }
    return {
      ...item,
      status: 'todo' as const,
      startedAt: null,
      completedAt: null,
    };
  });

  if (!found) {
    throw new Error(`Todo item not found: ${id}`);
  }

  saveTodos(filePath, updated);
  return updated;
}

export function deleteTodoItem(filePath: string, id: string): TodoItem[] {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Todo id is required');
  }
  const current = loadTodos(filePath);
  const updated = current.filter((item) => item.id !== id);
  if (updated.length === current.length) {
    throw new Error(`Todo item not found: ${id}`);
  }

  saveTodos(filePath, updated);
  return updated;
}

export function reorderTodoItems(filePath: string, orderedIds: string[]): TodoItem[] {
  if (!Array.isArray(orderedIds)) {
    throw new Error('Ordered todo ids must be an array');
  }
  const current = loadTodos(filePath);
  if (orderedIds.length !== current.length) {
    throw new Error(
      `Ordered todo ids count (${orderedIds.length}) does not match stored count (${current.length})`
    );
  }

  const byId = new Map<string, TodoItem>();
  for (const item of current) {
    byId.set(item.id, item);
  }

  const seen = new Set<string>();
  const reordered: TodoItem[] = [];
  for (const id of orderedIds) {
    if (typeof id !== 'string' || seen.has(id)) {
      throw new Error(`Invalid or duplicate todo id in reorder request: ${String(id)}`);
    }
    const found = byId.get(id);
    if (!found) {
      throw new Error(`Todo item not found: ${id}`);
    }
    seen.add(id);
    reordered.push(found);
  }

  saveTodos(filePath, reordered);
  return reordered;
}
