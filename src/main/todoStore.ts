import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { TodoItem } from '../shared/types.js';

interface TodoFilePayload {
  version: number;
  items: TodoItem[];
}

const CURRENT_TODO_VERSION = 1;
const MAX_TODO_TEXT_LENGTH = 500;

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
  if (typeof obj.done !== 'boolean') {
    throw new Error(`Invalid todo completion state at index ${index}`);
  }
  if (typeof obj.createdAt !== 'string' || obj.createdAt.trim().length === 0) {
    throw new Error(`Invalid todo createdAt timestamp at index ${index}`);
  }
  if (obj.completedAt !== null && (typeof obj.completedAt !== 'string' || obj.completedAt.trim().length === 0)) {
    throw new Error(`Invalid todo completedAt timestamp at index ${index}`);
  }

  return {
    id: obj.id,
    text: obj.text,
    done: obj.done,
    createdAt: obj.createdAt,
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
    done: false,
    createdAt: nowIso,
    completedAt: null,
  };
  const updated = [nextItem, ...current];
  saveTodos(filePath, updated);
  return updated;
}

export function toggleTodoItem(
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
    const nextDone = !item.done;
    return {
      ...item,
      done: nextDone,
      completedAt: nextDone ? nowIso : null,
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
