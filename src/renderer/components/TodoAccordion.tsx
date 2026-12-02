import React, { useRef, useState } from 'react';
import { formatDateTimeGMT8 } from '../../shared/time.js';
import type { TodoItem } from '../../shared/types.js';
import { AlertIcon, PlusIcon, TrashIcon } from './Icons.js';

interface TodoAccordionProps {
  items: TodoItem[];
  expanded: boolean;
  compact: boolean;
  error: string | null;
  busyId: string | null;
  adding: boolean;
  onToggleExpanded: (expanded: boolean) => void;
  onAddTodo: (text: string) => Promise<boolean>;
  onToggleTodo: (id: string) => Promise<void>;
  onRequestDelete: (item: TodoItem) => void;
}

function buildTodoTooltip(item: TodoItem): string | undefined {
  const created = formatDateTimeGMT8(item.createdAt);
  const completed = item.completedAt ? formatDateTimeGMT8(item.completedAt) : null;
  const parts: string[] = [];
  if (created) {
    parts.push(`Added ${created.date} ${created.time} GMT+8`);
  }
  if (completed) {
    parts.push(`Done ${completed.date} ${completed.time} GMT+8`);
  }
  return parts.length > 0 ? parts.join(' • ') : undefined;
}

export const TodoAccordion: React.FC<TodoAccordionProps> = ({
  items,
  expanded,
  compact,
  error,
  busyId,
  adding,
  onToggleExpanded,
  onAddTodo,
  onToggleTodo,
  onRequestDelete,
}) => {
  const [draft, setDraft] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const remainingCount = items.filter((item) => !item.done).length;
  const allDone = items.length > 0 && remainingCount === 0;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) {
      setValidationError('Enter a todo item first.');
      inputRef.current?.focus();
      return;
    }
    setValidationError(null);
    const ok = await onAddTodo(trimmed);
    if (ok) {
      setDraft('');
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  };

  return (
    <details
      className="todo-accordion"
      open={expanded}
      onToggle={(e) => {
        const nextOpen = e.currentTarget.open;
        if (nextOpen !== expanded) {
          onToggleExpanded(nextOpen);
        }
      }}
    >
      <summary className="section-toggle todo-summary">
        <span className="todo-summary-title">Todo List</span>
        {items.length > 0 && (
          <span
            className="todo-count-badge"
            data-all-done={allDone}
            aria-label={
              allDone
                ? `All ${items.length} todos completed`
                : `${remainingCount} of ${items.length} todos remaining`
            }
          >
            {allDone ? `${items.length}/${items.length} done` : `${remainingCount} left`}
          </span>
        )}
      </summary>

      <div className="todo-panel" data-compact={compact}>
        {error && (
          <div className="error-banner todo-error-banner" role="alert">
            <AlertIcon />
            <div className="error-banner-body">
              <span className="error-banner-title">Todo Error</span>
              <span className="error-banner-detail">{error}</span>
            </div>
          </div>
        )}

        <form className="todo-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <input
            ref={inputRef}
            type="text"
            className="todo-input"
            placeholder="Add a todo…"
            aria-label="Add a new todo item"
            aria-invalid={validationError !== null}
            maxLength={500}
            value={draft}
            readOnly={adding}
            onChange={(e) => {
              setDraft(e.target.value);
              if (validationError) setValidationError(null);
            }}
          />
          <button
            type="submit"
            className="todo-add-btn"
            disabled={adding || draft.trim().length === 0}
            aria-label="Add todo"
            title="Add todo"
          >
            <PlusIcon size={13} />
            <span>Add</span>
          </button>
        </form>

        {validationError && (
          <p className="todo-validation-error" role="alert">
            {validationError}
          </p>
        )}

        {items.length === 0 ? (
          <p className="todo-empty" role="status">
            No todos yet. Type above and press Enter.
          </p>
        ) : (
          <ul className="todo-list" role="list">
            {items.map((item) => {
              const isBusy = busyId === item.id;
              return (
                <li
                  key={item.id}
                  className="todo-item"
                  data-done={item.done}
                  title={buildTodoTooltip(item)}
                >
                  <label className="todo-check-label">
                    <input
                      type="checkbox"
                      className="todo-checkbox"
                      checked={item.done}
                      disabled={isBusy}
                      onChange={() => void onToggleTodo(item.id)}
                    />
                    <span className="todo-text">{item.text}</span>
                  </label>

                  <button
                    type="button"
                    className="todo-delete-btn"
                    disabled={isBusy}
                    aria-label={`Delete todo "${item.text}"`}
                    title="Delete todo"
                    onClick={() => onRequestDelete(item)}
                  >
                    <TrashIcon size={12} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
};
