import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isQuestionOverdue, sortConversations } from '../shared/status.js';
import type {
  MonitorSnapshot,
  QuotaState,
  TodoItem,
  WindowPreferences,
} from '../shared/types.js';
import { ConfirmDeleteDialog } from './components/ConfirmDeleteDialog.js';
import { ConversationRow } from './components/ConversationRow.js';
import { AlertIcon, AntigravityAppIcon, ChevronRightIcon } from './components/Icons.js';
import { SettingsDialog } from './components/SettingsDialog.js';
import { TitleBar, type HeaderSeverity } from './components/TitleBar.js';
import { TodoAccordion } from './components/TodoAccordion.js';

const INITIAL_PREFS: WindowPreferences = {
  stickyMode: 'on_question',
  compactMode: false,
  showIdleRecent: true,
  idleExpanded: false,
  todoExpanded: false,
  includeCli: true,
  sortMode: 'action_needed',
  themePreference: 'system',
  opacity: 0.96,
};

function formatIpcError(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback;
  return err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<MonitorSnapshot | null>(null);
  const [quota, setQuota] = useState<QuotaState>({ status: 'loading' });
  const [preferences, setPreferences] = useState<WindowPreferences>(INITIAL_PREFS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [todoError, setTodoError] = useState<string | null>(null);
  const [todoBusyId, setTodoBusyId] = useState<string | null>(null);
  const [todoAdding, setTodoAdding] = useState(false);
  const [pendingDeleteTodo, setPendingDeleteTodo] = useState<TodoItem | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const contentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (preferences.themePreference === 'system') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', preferences.themePreference);
    }
  }, [preferences.themePreference]);

  useEffect(() => {
    let active = true;
    const api = window.stickyMonitor;

    void api
      .getPreferences()
      .then((prefs) => {
        if (active) setPreferences(prefs);
      })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(
            err instanceof Error ? err.message : 'Failed to load window preferences'
          );
        }
      });

    void api
      .getSnapshot()
      .then((snap) => {
        if (active) {
          setSnapshot(snap);
          setLoadError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(
            err instanceof Error ? err.message : 'Failed to read Antigravity database'
          );
        }
      });

    const unsubSnapshot = api.onSnapshot((snap) => {
      if (!active) return;
      setSnapshot(snap);
      setLoadError(null);
    });

    const unsubPrefs = api.onPreferencesChanged((prefs) => {
      if (!active) return;
      setPreferences(prefs);
    });

    void api
      .getQuota()
      .then((nextQuota) => {
        if (active) setQuota(nextQuota);
      })
      .catch((err: unknown) => {
        if (active) {
          setQuota({
            status: 'error',
            error: err instanceof Error ? err.message : 'Failed to query model quota',
            fetchedAt: new Date().toISOString(),
          });
        }
      });

    const unsubQuota = api.onQuotaChanged((nextQuota) => {
      if (!active) return;
      setQuota(nextQuota);
    });

    void api
      .getTodos()
      .then((loadedTodos) => {
        if (active) {
          setTodos(loadedTodos);
          setTodoError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setTodoError(formatIpcError(err, 'Failed to load todo list'));
        }
      });

    return () => {
      active = false;
      unsubSnapshot();
      unsubPrefs();
      unsubQuota();
    };
  }, []);

  const handleUpdatePrefs = (patch: Partial<WindowPreferences>) => {
    setPreferences((prev) => ({ ...prev, ...patch }));
    void window.stickyMonitor.updatePreferences(patch).then(
      (saved) => setPreferences(saved),
      (err: unknown) => {
        setActionError(
          err instanceof Error ? err.message : 'Could not update monitor settings'
        );
      }
    );
  };

  const handleOpenPath = async (targetPath: string) => {
    setActionError(null);
    const res = await window.stickyMonitor.openPath(targetPath);
    if (!res.ok) {
      setActionError(res.error ?? `Failed to open ${targetPath}`);
    }
  };

  const handleOpenInIde = async (workspacePath: string) => {
    setActionError(null);
    const res = await window.stickyMonitor.openInIde(workspacePath);
    if (!res.ok) {
      setActionError(res.error ?? `Failed to open ${workspacePath} in Antigravity IDE`);
    }
  };

  const handleFocusAntigravityApp = async () => {
    setActionError(null);
    const res = await window.stickyMonitor.focusAntigravityApp();
    if (!res.ok) {
      setActionError(res.error ?? 'Failed to focus Antigravity app');
    }
  };

  const handleRevealFile = async (targetPath: string) => {
    setActionError(null);
    const res = await window.stickyMonitor.revealFile(targetPath);
    if (!res.ok) {
      setActionError(res.error ?? `Failed to reveal ${targetPath}`);
    }
  };

  const handleCopyId = async (conversationId: string) => {
    setActionError(null);
    const res = await window.stickyMonitor.copyText(conversationId);
    if (!res.ok) {
      setActionError(res.error ?? 'Failed to copy conversation ID');
    }
  };

  const handleMarkRead = async (conversationIds: string[]) => {
    setActionError(null);
    const res = await window.stickyMonitor.markUnreadRead(conversationIds);
    if (!res.ok) {
      setActionError(res.error ?? 'Failed to mark conversation as read');
    }
  };

  const handleAddTodo = async (text: string): Promise<boolean> => {
    setTodoAdding(true);
    setTodoError(null);
    try {
      const updated = await window.stickyMonitor.addTodo(text);
      setTodos(updated);
      return true;
    } catch (err: unknown) {
      setTodoError(formatIpcError(err, 'Failed to add todo item'));
      return false;
    } finally {
      setTodoAdding(false);
    }
  };

  const handleUpdateTodoText = async (id: string, text: string): Promise<boolean> => {
    setTodoBusyId(id);
    setTodoError(null);
    try {
      const updated = await window.stickyMonitor.updateTodoText(id, text);
      setTodos(updated);
      return true;
    } catch (err: unknown) {
      setTodoError(formatIpcError(err, 'Failed to update todo item'));
      return false;
    } finally {
      setTodoBusyId(null);
    }
  };

  const handleCycleTodo = async (id: string): Promise<void> => {
    setTodoBusyId(id);
    setTodoError(null);
    try {
      const updated = await window.stickyMonitor.cycleTodo(id);
      setTodos(updated);
    } catch (err: unknown) {
      setTodoError(formatIpcError(err, 'Failed to update todo item'));
    } finally {
      setTodoBusyId(null);
    }
  };

  const handleReorderTodos = async (orderedIds: string[]): Promise<void> => {
    const previous = todos;
    const byId = new Map(previous.map((item) => [item.id, item]));
    const optimistic = orderedIds
      .map((id) => byId.get(id))
      .filter((item): item is TodoItem => item !== undefined);
    if (optimistic.length === previous.length) {
      setTodos(optimistic);
    }
    setTodoError(null);
    try {
      const saved = await window.stickyMonitor.reorderTodos(orderedIds);
      setTodos(saved);
    } catch (err: unknown) {
      setTodos(previous);
      setTodoError(formatIpcError(err, 'Failed to reorder todo list'));
    }
  };

  const handleConfirmDeleteTodo = async (item: TodoItem): Promise<void> => {
    setPendingDeleteTodo(null);
    setTodoBusyId(item.id);
    setTodoError(null);
    try {
      const updated = await window.stickyMonitor.deleteTodo(item.id);
      setTodos(updated);
    } catch (err: unknown) {
      setTodoError(formatIpcError(err, 'Failed to delete todo item'));
    } finally {
      setTodoBusyId(null);
    }
  };

  const sortMode = preferences.sortMode;

  const sortedRunning = useMemo(
    () => (snapshot ? sortConversations(snapshot.running, sortMode, nowMs) : []),
    [snapshot, sortMode, nowMs]
  );

  const unreadItems = useMemo(() => snapshot?.unread ?? [], [snapshot]);
  const unreadCount = unreadItems.length;

  const waitingCount = useMemo(
    () => sortedRunning.filter((c) => c.phase === 'waiting_input').length,
    [sortedRunning]
  );

  const stalledCount = useMemo(
    () => sortedRunning.filter((c) => c.phase === 'stalled').length,
    [sortedRunning]
  );

  const overdueCount = useMemo(
    () => sortedRunning.filter((c) => isQuestionOverdue(c, nowMs)).length,
    [sortedRunning, nowMs]
  );

  const headerSeverity: HeaderSeverity =
    overdueCount > 0
      ? 'overdue'
      : waitingCount > 0 || stalledCount > 0
        ? 'warning'
        : sortedRunning.length > 0
          ? 'running'
          : unreadCount > 0
            ? 'unread'
            : 'idle';

  const statusSummary = useMemo(() => {
    if (sortedRunning.length === 0) {
      return unreadCount > 0
        ? `0 active, ${unreadCount} unread finished`
        : '0 active conversations';
    }
    const notes: string[] = [];
    if (overdueCount > 0) notes.push(`${overdueCount} overdue >5m`);
    const freshWaiting = waitingCount - overdueCount;
    if (freshWaiting > 0) notes.push(`${freshWaiting} waiting input`);
    if (stalledCount > 0) notes.push(`${stalledCount} stalled`);
    if (unreadCount > 0) notes.push(`${unreadCount} unread`);
    return notes.length > 0
      ? `${sortedRunning.length} active (${notes.join(', ')})`
      : `${sortedRunning.length} active`;
  }, [sortedRunning.length, unreadCount, overdueCount, waitingCount, stalledCount]);

  const failingSources = useMemo(
    () => (snapshot ? snapshot.sources.filter((s) => !s.ok) : []),
    [snapshot]
  );

  useLayoutEffect(() => {
    const syncHeight = () => {
      const contentEl = contentRef.current;
      if (!contentEl) return;
      const titlebarEl = document.querySelector('.titlebar');
      const titlebarHeight =
        titlebarEl instanceof HTMLElement ? titlebarEl.offsetHeight : 38;
      const naturalHeight = titlebarHeight + contentEl.offsetHeight + 2;
      const minDialogHeight = settingsOpen ? 440 : pendingDeleteTodo ? 220 : 0;
      const desired = Math.max(naturalHeight, minDialogHeight);
      void window.stickyMonitor.setContentHeight(desired);
    };

    syncHeight();

    const contentEl = contentRef.current;
    if (!contentEl) return;
    const observer = new ResizeObserver(() => {
      syncHeight();
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [
    settingsOpen,
    pendingDeleteTodo,
    preferences.compactMode,
    preferences.showIdleRecent,
    preferences.idleExpanded,
    preferences.todoExpanded,
    sortedRunning.length,
    unreadCount,
    snapshot?.recentIdle.length,
    todos.length,
    todoError,
    expandedId,
    loadError,
    actionError,
    failingSources.length,
    quota.status,
  ]);

  return (
    <>
      <TitleBar
        runningCount={sortedRunning.length}
        severity={headerSeverity}
        statusSummary={statusSummary}
        quota={quota}
        onOpenSettings={() => setSettingsOpen(true)}
        onMinimize={() => void window.stickyMonitor.minimizeWindow()}
        onClose={() => void window.stickyMonitor.closeWindow()}
      />

      <main className="scroll-area">
        <div ref={contentRef} className="scroll-content">
          {loadError && (
          <div className="error-banner" role="alert">
            <AlertIcon />
            <div className="error-banner-body">
              <span className="error-banner-title">Monitor Read Error</span>
              <span className="error-banner-detail">{loadError}</span>
            </div>
          </div>
        )}

        {quota.status === 'error' && (
          <div className="error-banner" role="alert">
            <AlertIcon />
            <div className="error-banner-body">
              <span className="error-banner-title">Quota Read Error</span>
              <span className="error-banner-detail">{quota.error}</span>
            </div>
          </div>
        )}

        {actionError && (
          <div className="error-banner" role="alert">
            <AlertIcon />
            <div className="error-banner-body">
              <span className="error-banner-title">Action Failed</span>
              <span className="error-banner-detail">{actionError}</span>
            </div>
          </div>
        )}

        {failingSources.map((src) => (
          <div key={src.source} className="error-banner" role="alert">
            <AlertIcon />
            <div className="error-banner-body">
              <span className="error-banner-title">{src.label} Unavailable</span>
              <span className="error-banner-detail">
                {src.error ?? `Unable to read ${src.dbPath}`}
              </span>
            </div>
          </div>
        ))}

        <div className="section-header">
          <span>Active Runs</span>
          <button
            type="button"
            className="section-action-btn"
            aria-label="Focus Antigravity app"
            title="Focus Antigravity App"
            onClick={() => void handleFocusAntigravityApp()}
          >
            <AntigravityAppIcon />
          </button>
        </div>

        {!snapshot && !loadError ? (
          <div className="empty-state" role="status">
            <p className="empty-title">Connecting to local Antigravity state…</p>
            <p className="empty-subtitle">Reading conversation summaries.</p>
          </div>
        ) : sortedRunning.length === 0 ? (
          <div className="empty-state" role="status">
            <p className="empty-title">No conversations currently running</p>
            <p className="empty-subtitle">
              Active sessions appear here automatically as soon as a turn starts.
            </p>
          </div>
        ) : (
          <ul
            className="conv-list"
            role="list"
            data-compact={preferences.compactMode}
          >
            {sortedRunning.map((item) => (
              <ConversationRow
                key={`${item.source}:${item.conversationId}`}
                item={item}
                nowMs={nowMs}
                compact={preferences.compactMode}
                expanded={expandedId === item.conversationId}
                onToggleExpand={(id) =>
                  setExpandedId((curr) => (curr === id ? null : id))
                }
                onOpenPath={handleOpenPath}
                onOpenInIde={handleOpenInIde}
                onRevealFile={handleRevealFile}
                onCopyId={handleCopyId}
              />
            ))}
          </ul>
        )}

        {unreadItems.length > 0 && (
          <>
            <div className="section-header section-header-unread">
              <span className="section-header-title">
                <span>Unread Finished</span>
                <span className="section-count-badge">{unreadItems.length}</span>
              </span>
              <button
                type="button"
                className="section-text-btn"
                title="Mark all unread runs as read"
                onClick={() =>
                  void handleMarkRead(unreadItems.map((item) => item.conversationId))
                }
              >
                Mark all read
              </button>
            </div>

            <ul
              className="conv-list"
              role="list"
              data-compact={preferences.compactMode}
            >
              {unreadItems.map((item) => (
                <ConversationRow
                  key={`unread:${item.source}:${item.conversationId}`}
                  item={item}
                  nowMs={nowMs}
                  compact={preferences.compactMode}
                  expanded={expandedId === item.conversationId}
                  onToggleExpand={(id) =>
                    setExpandedId((curr) => (curr === id ? null : id))
                  }
                  onOpenPath={handleOpenPath}
                  onOpenInIde={handleOpenInIde}
                  onRevealFile={handleRevealFile}
                  onCopyId={handleCopyId}
                  onMarkRead={(id) => handleMarkRead([id])}
                />
              ))}
            </ul>
          </>
        )}

        {preferences.showIdleRecent && snapshot && snapshot.recentIdle.length > 0 && (
          <>
            <button
              type="button"
              className="section-toggle"
              aria-expanded={preferences.idleExpanded}
              onClick={() =>
                handleUpdatePrefs({ idleExpanded: !preferences.idleExpanded })
              }
            >
              <span className="section-toggle-label">
                <ChevronRightIcon className="section-chevron" />
                <span>Last {snapshot.recentIdle.length} Idle Runs</span>
              </span>
            </button>

            {preferences.idleExpanded && (
              <ul
                className="conv-list"
                role="list"
                data-compact={preferences.compactMode}
              >
                {snapshot.recentIdle.map((item) => (
                  <ConversationRow
                    key={`idle:${item.source}:${item.conversationId}`}
                    item={item}
                    nowMs={nowMs}
                    compact={preferences.compactMode}
                    expanded={expandedId === item.conversationId}
                    onToggleExpand={(id) =>
                      setExpandedId((curr) => (curr === id ? null : id))
                    }
                    onOpenPath={handleOpenPath}
                    onOpenInIde={handleOpenInIde}
                    onRevealFile={handleRevealFile}
                    onCopyId={handleCopyId}
                  />
                ))}
              </ul>
            )}
          </>
        )}

        <TodoAccordion
          items={todos}
          expanded={preferences.todoExpanded}
          compact={preferences.compactMode}
          error={todoError}
          busyId={todoBusyId}
          adding={todoAdding}
          onToggleExpanded={(nextExpanded) =>
            handleUpdatePrefs({ todoExpanded: nextExpanded })
          }
          onAddTodo={handleAddTodo}
          onUpdateTodoText={handleUpdateTodoText}
          onCycleTodo={handleCycleTodo}
          onReorderTodos={handleReorderTodos}
          onRequestDelete={(item) => setPendingDeleteTodo(item)}
        />
        </div>
      </main>

      <SettingsDialog
        open={settingsOpen}
        preferences={preferences}
        onUpdate={handleUpdatePrefs}
        onHideToTray={() => void window.stickyMonitor.hideToTray()}
        onClose={() => setSettingsOpen(false)}
      />

      <ConfirmDeleteDialog
        item={pendingDeleteTodo}
        onConfirm={(item) => void handleConfirmDeleteTodo(item)}
        onCancel={() => setPendingDeleteTodo(null)}
      />
    </>
  );
};
