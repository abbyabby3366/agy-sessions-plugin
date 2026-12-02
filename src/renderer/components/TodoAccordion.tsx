import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatDateTimeGMT8 } from '../../shared/time.js';
import type { TodoItem, TodoStatus } from '../../shared/types.js';
import {
  AlertIcon,
  CheckIcon,
  CloseIcon,
  EditIcon,
  GripVerticalIcon,
  PlusIcon,
  TodoStatusIcon,
  TrashIcon,
} from './Icons.js';

interface TodoAccordionProps {
  items: TodoItem[];
  expanded: boolean;
  compact: boolean;
  error: string | null;
  busyId: string | null;
  adding: boolean;
  onToggleExpanded: (expanded: boolean) => void;
  onAddTodo: (text: string) => Promise<boolean>;
  onUpdateTodoText: (id: string, text: string) => Promise<boolean>;
  onCycleTodo: (id: string) => Promise<void>;
  onReorderTodos: (orderedIds: string[]) => Promise<void>;
  onRequestDelete: (item: TodoItem) => void;
}

interface PendingFlip {
  rects: Map<string, DOMRect>;
  movedId: string;
  restoreHandleFocus: boolean;
  settleMoved: boolean;
  scrollStart: number;
}

interface ActivePointerDrag {
  pointerId: number;
  itemId: string;
  fromIndex: number;
  handleEl: HTMLButtonElement;
  itemEl: HTMLLIElement;
  scrollContainer: HTMLElement | null;
  startClientY: number;
  lastClientY: number;
  startScrollTop: number;
  dropIndex: number | null;
  rafId: number | null;
  lastFrameTime: number;
}

const STATUS_LABEL: Record<TodoStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

const NEXT_STATUS_LABEL: Record<TodoStatus, string> = {
  todo: 'Doing',
  doing: 'Done',
  done: 'To do',
};

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function buildTodoTooltip(item: TodoItem): string | undefined {
  const created = formatDateTimeGMT8(item.createdAt);
  const started = item.startedAt ? formatDateTimeGMT8(item.startedAt) : null;
  const completed = item.completedAt ? formatDateTimeGMT8(item.completedAt) : null;
  const parts: string[] = [`Status: ${STATUS_LABEL[item.status]}`];
  if (created) {
    parts.push(`Added ${created.date} ${created.time} GMT+8`);
  }
  if (started && item.status !== 'todo') {
    parts.push(`Doing ${started.date} ${started.time} GMT+8`);
  }
  if (completed && item.status === 'done') {
    parts.push(`Done ${completed.date} ${completed.time} GMT+8`);
  }
  return parts.join(' • ');
}

function moveItemInIds(ids: string[], fromIndex: number, targetInsertIndex: number): string[] {
  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  const adjustedIndex =
    targetInsertIndex > fromIndex ? targetInsertIndex - 1 : targetInsertIndex;
  next.splice(adjustedIndex, 0, moved);
  return next;
}

function getTodoScrollContainer(listEl: HTMLUListElement | null): HTMLElement | null {
  if (!listEl) return null;
  if (listEl.scrollHeight > listEl.clientHeight + 1) {
    return listEl;
  }
  return listEl.closest('.scroll-area') as HTMLElement | null;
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
  onUpdateTodoText,
  onCycleTodo,
  onReorderTodos,
  onRequestDelete,
}) => {
  const [draft, setDraft] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [kbGrabbedId, setKbGrabbedId] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const inputRef = useRef<HTMLInputElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const itemElsRef = useRef<Map<string, HTMLLIElement>>(new Map());
  const handleElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const dragRef = useRef<ActivePointerDrag | null>(null);
  const pendingFlipRef = useRef<PendingFlip | null>(null);
  const kbOriginalOrderRef = useRef<string[] | null>(null);
  const ignoreHandleBlurRef = useRef(false);
  const announceTimerRef = useRef<number | null>(null);
  const dragGenRef = useRef(0);
  const itemsRef = useRef(items);
  const onReorderRef = useRef(onReorderTodos);

  itemsRef.current = items;
  onReorderRef.current = onReorderTodos;

  const doingCount = items.filter((item) => item.status === 'doing').length;
  const todoCount = items.filter((item) => item.status === 'todo').length;
  const remainingCount = doingCount + todoCount;
  const allDone = items.length > 0 && remainingCount === 0;
  const isReordering = draggingId !== null || kbGrabbedId !== null;

  const announce = useCallback((message: string) => {
    if (announceTimerRef.current !== null) {
      window.clearTimeout(announceTimerRef.current);
      announceTimerRef.current = null;
    }
    setLiveAnnouncement('');
    announceTimerRef.current = window.setTimeout(() => {
      setLiveAnnouncement(message);
      announceTimerRef.current = null;
    }, 80);
  }, []);

  useEffect(() => {
    return () => {
      if (announceTimerRef.current !== null) {
        window.clearTimeout(announceTimerRef.current);
      }
      if (dragRef.current?.rafId !== null && dragRef.current?.rafId !== undefined) {
        window.cancelAnimationFrame(dragRef.current.rafId);
      }
      document.documentElement.classList.remove('is-dragging-todo');
    };
  }, []);

  const clearDropMarker = useCallback(() => {
    const listEl = listRef.current;
    if (!listEl) return;
    listEl.removeAttribute('data-drop');
    listEl.style.removeProperty('--drop-x');
    listEl.style.removeProperty('--drop-y');
    listEl.style.removeProperty('--drop-w');
  }, []);

  const updateDropMarkerAndTarget = useCallback((drag: ActivePointerDrag) => {
    const listEl = listRef.current;
    if (!listEl) return;

    const currentItems = itemsRef.current;
    const listRect = listEl.getBoundingClientRect();
    const clampedClientY = Math.min(
      Math.max(drag.lastClientY, listRect.top),
      listRect.bottom
    );
    const localY = clampedClientY - listRect.top - listEl.clientTop + listEl.scrollTop;

    let dropIndex = currentItems.length;
    for (let i = 0; i < currentItems.length; i++) {
      const siblingEl = itemElsRef.current.get(currentItems[i].id);
      if (!siblingEl) continue;
      const midpoint = siblingEl.offsetTop + siblingEl.offsetHeight / 2;
      if (localY < midpoint) {
        dropIndex = i;
        break;
      }
    }

    drag.dropIndex = dropIndex;

    // Skip no-op drops (dropping into the item's own slot)
    if (dropIndex === drag.fromIndex || dropIndex === drag.fromIndex + 1) {
      clearDropMarker();
      return;
    }

    let markerY: number;
    if (dropIndex === 0) {
      const firstEl = itemElsRef.current.get(currentItems[0].id);
      markerY = firstEl ? firstEl.getBoundingClientRect().top : listRect.top;
    } else if (dropIndex >= currentItems.length) {
      const lastEl = itemElsRef.current.get(currentItems[currentItems.length - 1].id);
      markerY = lastEl ? lastEl.getBoundingClientRect().bottom : listRect.bottom;
    } else {
      const prevEl = itemElsRef.current.get(currentItems[dropIndex - 1].id);
      const nextEl = itemElsRef.current.get(currentItems[dropIndex].id);
      if (prevEl && nextEl) {
        const prevRect = prevEl.getBoundingClientRect();
        const nextRect = nextEl.getBoundingClientRect();
        markerY = (prevRect.bottom + nextRect.top) / 2;
      } else {
        markerY = listRect.top;
      }
    }

    const clampedMarkerY = Math.min(Math.max(markerY, listRect.top), listRect.bottom);
    listEl.setAttribute('data-drop', 'true');
    listEl.style.setProperty('--drop-x', `${Math.round(listRect.left)}px`);
    listEl.style.setProperty('--drop-y', `${Math.round(clampedMarkerY)}px`);
    listEl.style.setProperty('--drop-w', `${Math.round(listEl.clientWidth)}px`);
  }, [clearDropMarker]);

  const updateDraggedTranslate = useCallback((drag: ActivePointerDrag) => {
    const scrollDelta = drag.scrollContainer
      ? drag.scrollContainer.scrollTop - drag.startScrollTop
      : 0;
    const dy = drag.lastClientY - drag.startClientY + scrollDelta;
    drag.itemEl.style.translate = `0 ${dy}px`;
  }, []);

  const captureRects = useCallback((): Map<string, DOMRect> => {
    const map = new Map<string, DOMRect>();
    for (const item of itemsRef.current) {
      const el = itemElsRef.current.get(item.id);
      if (el) {
        map.set(item.id, el.getBoundingClientRect());
      }
    }
    return map;
  }, []);

  const animateBackFromRect = useCallback((itemEl: HTMLLIElement, fromRect: DOMRect, gen: number) => {
    if (prefersReducedMotion()) return;
    itemEl.getAnimations().forEach((anim) => anim.finish());
    const toRect = itemEl.getBoundingClientRect();
    const dx = fromRect.left - toRect.left;
    const dy = fromRect.top - toRect.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

    itemEl.setAttribute('data-settling', 'true');
    const anim = itemEl.animate(
      [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }],
      {
        duration: 180,
        easing: 'cubic-bezier(0, 0, 0.2, 1)',
      }
    );
    const cleanup = () => {
      if (dragGenRef.current === gen) {
        itemEl.removeAttribute('data-settling');
      }
    };
    anim.addEventListener('finish', cleanup, { once: true });
    anim.addEventListener('cancel', cleanup, { once: true });
  }, []);

  const finishPointerDrag = useCallback(
    (mode: 'commit' | 'cancel') => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      const gen = dragGenRef.current;

      if (drag.rafId !== null) {
        window.cancelAnimationFrame(drag.rafId);
        drag.rafId = null;
      }

      if (drag.handleEl.hasPointerCapture(drag.pointerId)) {
        try {
          drag.handleEl.releasePointerCapture(drag.pointerId);
        } catch {
          // Pointer capture may already have been released
        }
      }

      document.documentElement.classList.remove('is-dragging-todo');
      clearDropMarker();

      // Measure lifted item's painted rect BEFORE removing its drag translate
      const draggedPaintedRect = drag.itemEl.getBoundingClientRect();
      const currentItems = itemsRef.current;
      const fromIndex = currentItems.findIndex((t) => t.id === drag.itemId);
      const dropIndex = drag.dropIndex;
      const isNoOp =
        mode === 'cancel' ||
        fromIndex === -1 ||
        dropIndex === null ||
        dropIndex === fromIndex ||
        dropIndex === fromIndex + 1;

      if (isNoOp) {
        drag.itemEl.style.translate = '';
        setDraggingId(null);
        if (mode === 'cancel') {
          drag.itemEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          animateBackFromRect(drag.itemEl, draggedPaintedRect, gen);
          announce('Reorder cancelled.');
        } else {
          animateBackFromRect(drag.itemEl, draggedPaintedRect, gen);
        }
        return;
      }

      // Finish sibling in-flight animations before recording pre-move rects
      for (const item of currentItems) {
        if (item.id === drag.itemId) continue;
        const el = itemElsRef.current.get(item.id);
        el?.getAnimations().forEach((anim) => anim.finish());
      }

      const rects = captureRects();
      rects.set(drag.itemId, draggedPaintedRect);

      drag.itemEl.style.translate = '';
      setDraggingId(null);

      const currentIds = currentItems.map((t) => t.id);
      const nextIds = moveItemInIds(currentIds, fromIndex, dropIndex);
      const newPosition = nextIds.indexOf(drag.itemId) + 1;
      const movedItem = currentItems[fromIndex];

      pendingFlipRef.current = {
        rects,
        movedId: drag.itemId,
        restoreHandleFocus: false,
        settleMoved: true,
        scrollStart: drag.scrollContainer ? drag.scrollContainer.scrollTop : 0,
      };

      void onReorderRef.current(nextIds);
      announce(
        `Moved ${movedItem.text} to position ${newPosition} of ${nextIds.length}.`
      );
    },
    [animateBackFromRect, announce, captureRects, clearDropMarker]
  );

  // Attach global pointer/key listeners while a pointer drag is active
  useEffect(() => {
    if (draggingId === null) return;

    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.lastClientY = e.clientY;
      updateDraggedTranslate(drag);
      updateDropMarkerAndTarget(drag);
    };

    const handlePointerUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      finishPointerDrag('commit');
    };

    const handlePointerCancel = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      finishPointerDrag('cancel');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragRef.current) {
        e.preventDefault();
        finishPointerDrag('cancel');
      }
    };

    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', handlePointerCancel);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', handlePointerCancel);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [draggingId, finishPointerDrag, updateDraggedTranslate, updateDropMarkerAndTarget]);

  // Run FLIP animation + scroll-into-view + focus restoration after items order commits
  useLayoutEffect(() => {
    const pending = pendingFlipRef.current;
    if (!pending) return;
    pendingFlipRef.current = null;

    const movedEl = itemElsRef.current.get(pending.movedId);
    if (movedEl) {
      movedEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    if (pending.restoreHandleFocus) {
      const handleEl = handleElsRef.current.get(pending.movedId);
      if (handleEl) {
        ignoreHandleBlurRef.current = true;
        handleEl.focus({ preventScroll: true });
        requestAnimationFrame(() => {
          ignoreHandleBlurRef.current = false;
        });
      }
    }

    if (prefersReducedMotion()) return;

    const scrollContainer = getTodoScrollContainer(listRef.current);
    const scrollDelta = scrollContainer
      ? scrollContainer.scrollTop - pending.scrollStart
      : 0;
    const gen = dragGenRef.current;

    for (const [id, oldRect] of pending.rects.entries()) {
      const el = itemElsRef.current.get(id);
      if (!el) continue;
      el.getAnimations().forEach((anim) => anim.finish());
      const newRect = el.getBoundingClientRect();
      const dx = oldRect.left - newRect.left;
      const dy =
        oldRect.top -
        newRect.top -
        (id === pending.movedId && pending.settleMoved ? 0 : scrollDelta);
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

      if (pending.settleMoved && id === pending.movedId) {
        el.setAttribute('data-settling', 'true');
      }

      const anim = el.animate(
        [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }],
        {
          duration: 180,
          easing: 'cubic-bezier(0, 0, 0.2, 1)',
        }
      );

      if (pending.settleMoved && id === pending.movedId) {
        const cleanup = () => {
          if (dragGenRef.current === gen) {
            el.removeAttribute('data-settling');
          }
        };
        anim.addEventListener('finish', cleanup, { once: true });
        anim.addEventListener('cancel', cleanup, { once: true });
      }
    }
  }, [items]);

  const startAutoScrollLoop = useCallback(
    (drag: ActivePointerDrag) => {
      const step = (now: number) => {
        if (dragRef.current !== drag) return;
        const dt = drag.lastFrameTime ? Math.min(64, now - drag.lastFrameTime) : 16;
        drag.lastFrameTime = now;

        const scroller = drag.scrollContainer;
        if (scroller && scroller.scrollHeight > scroller.clientHeight) {
          const rect = scroller.getBoundingClientRect();
          const itemHeight = drag.itemEl.offsetHeight || 36;
          const zone = Math.min(itemHeight, rect.height / 3);
          let velocity = 0;

          if (drag.lastClientY < rect.top + zone) {
            const depth = rect.top + zone - drag.lastClientY;
            velocity = -Math.min(480, (depth / Math.max(1, zone)) * 220);
          } else if (drag.lastClientY > rect.bottom - zone) {
            const depth = drag.lastClientY - (rect.bottom - zone);
            velocity = Math.min(480, (depth / Math.max(1, zone)) * 220);
          }

          if (velocity !== 0) {
            const prevTop = scroller.scrollTop;
            scroller.scrollTop += (velocity * dt) / 1000;
            if (scroller.scrollTop !== prevTop) {
              updateDraggedTranslate(drag);
              updateDropMarkerAndTarget(drag);
            }
          }
        }

        drag.rafId = window.requestAnimationFrame(step);
      };

      drag.rafId = window.requestAnimationFrame(step);
    },
    [updateDraggedTranslate, updateDropMarkerAndTarget]
  );

  const handleDragPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    item: TodoItem,
    index: number
  ) => {
    if (e.button !== 0 || items.length <= 1 || busyId !== null) return;
    if (dragRef.current !== null) return;

    const itemEl = itemElsRef.current.get(item.id);
    if (!itemEl) return;

    // Exit keyboard grab or inline edit mode if active
    if (kbGrabbedId !== null) {
      setKbGrabbedId(null);
      kbOriginalOrderRef.current = null;
    }
    if (editingId !== null) {
      setEditingId(null);
      setEditDraft('');
      setEditError(null);
    }

    e.preventDefault();
    dragGenRef.current += 1;
    itemEl.removeAttribute('data-settling');
    itemEl.getAnimations().forEach((anim) => anim.finish());

    const handleEl = e.currentTarget;
    handleEl.setPointerCapture(e.pointerId);

    const scrollContainer = getTodoScrollContainer(listRef.current);
    const drag: ActivePointerDrag = {
      pointerId: e.pointerId,
      itemId: item.id,
      fromIndex: index,
      handleEl,
      itemEl,
      scrollContainer,
      startClientY: e.clientY,
      lastClientY: e.clientY,
      startScrollTop: scrollContainer ? scrollContainer.scrollTop : 0,
      dropIndex: index,
      rafId: null,
      lastFrameTime: 0,
    };

    dragRef.current = drag;
    document.documentElement.classList.add('is-dragging-todo');
    setDraggingId(item.id);
    updateDropMarkerAndTarget(drag);
    startAutoScrollLoop(drag);
  };

  const handleDragLostPointerCapture = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    finishPointerDrag('cancel');
  };

  const handleHandleKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    item: TodoItem,
    index: number
  ) => {
    if (items.length <= 1 || busyId !== null) return;

    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (kbGrabbedId === item.id) {
        const orig = kbOriginalOrderRef.current;
        const origIdx = orig ? orig.indexOf(item.id) : index;
        setKbGrabbedId(null);
        kbOriginalOrderRef.current = null;
        if (origIdx !== index) {
          announce(`Dropped ${item.text} at position ${index + 1} of ${items.length}.`);
        } else {
          announce(`Dropped ${item.text}.`);
        }
      } else {
        kbOriginalOrderRef.current = items.map((t) => t.id);
        setKbGrabbedId(item.id);
        announce(
          `Grabbed ${item.text}, position ${index + 1} of ${items.length}. Use Up and Down arrow keys to reorder, Space or Enter to drop, Escape to cancel.`
        );
      }
      return;
    }

    if (kbGrabbedId !== item.id) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      const origOrder = kbOriginalOrderRef.current;
      setKbGrabbedId(null);
      kbOriginalOrderRef.current = null;
      if (origOrder) {
        const currentIds = items.map((t) => t.id);
        const changed = origOrder.some((id, idx) => id !== currentIds[idx]);
        if (changed && origOrder.length === currentIds.length) {
          const scrollContainer = getTodoScrollContainer(listRef.current);
          pendingFlipRef.current = {
            rects: captureRects(),
            movedId: item.id,
            restoreHandleFocus: true,
            settleMoved: false,
            scrollStart: scrollContainer ? scrollContainer.scrollTop : 0,
          };
          void onReorderTodos(origOrder);
        }
        const origPos = origOrder.indexOf(item.id) + 1;
        announce(
          `Reorder cancelled. ${item.text} returned to position ${origPos} of ${origOrder.length}.`
        );
      } else {
        announce('Reorder cancelled.');
      }
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const delta = e.key === 'ArrowUp' ? -1 : 1;
      const targetIndex = index + delta;
      if (targetIndex < 0 || targetIndex >= items.length) return;

      const scrollContainer = getTodoScrollContainer(listRef.current);
      pendingFlipRef.current = {
        rects: captureRects(),
        movedId: item.id,
        restoreHandleFocus: true,
        settleMoved: false,
        scrollStart: scrollContainer ? scrollContainer.scrollTop : 0,
      };

      const nextIds = items.map((t) => t.id);
      const [moved] = nextIds.splice(index, 1);
      nextIds.splice(targetIndex, 0, moved);

      void onReorderTodos(nextIds);
      const direction = delta < 0 ? 'up' : 'down';
      announce(
        `Moved ${item.text} ${direction} to position ${targetIndex + 1} of ${nextIds.length}.`
      );
    }
  };

  const handleHandleBlur = (item: TodoItem) => {
    if (ignoreHandleBlurRef.current) return;
    if (kbGrabbedId === item.id) {
      setKbGrabbedId(null);
      kbOriginalOrderRef.current = null;
    }
  };

  const handleListFocusIn = (e: React.FocusEvent<HTMLUListElement>) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    if (!target.matches(':focus-visible')) return;
    const itemEl = target.closest('.todo-item');
    if (!(itemEl instanceof HTMLElement)) return;
    if (itemEl.getAnimations().some((a) => a.playState === 'running')) return;
    itemEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  useEffect(() => {
    if (editingId === null) return;
    requestAnimationFrame(() => {
      const el = editInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }, [editingId]);

  useEffect(() => {
    if (editingId !== null && !items.some((item) => item.id === editingId)) {
      setEditingId(null);
      setEditDraft('');
      setEditError(null);
    }
  }, [editingId, items]);

  const startEditing = (item: TodoItem) => {
    if (kbGrabbedId !== null) {
      setKbGrabbedId(null);
      kbOriginalOrderRef.current = null;
    }
    setEditingId(item.id);
    setEditDraft(item.text);
    setEditError(null);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditDraft('');
    setEditError(null);
  };

  const handleEditSubmit = async (
    e: React.FormEvent<HTMLFormElement>,
    item: TodoItem
  ) => {
    e.preventDefault();
    const trimmed = editDraft.trim();
    if (!trimmed) {
      setEditError('Todo text cannot be empty.');
      editInputRef.current?.focus();
      return;
    }
    if (trimmed === item.text) {
      cancelEditing();
      return;
    }
    setEditError(null);
    const ok = await onUpdateTodoText(item.id, trimmed);
    if (ok) {
      cancelEditing();
    }
  };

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
      if (listRef.current) {
        listRef.current.scrollTop = 0;
      }
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  };

  return (
    <details
      className="todo-accordion"
      data-reordering={isReordering}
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
          <span className="todo-summary-badges">
            {doingCount > 0 && (
              <span
                className="todo-count-badge todo-count-doing"
                aria-label={`${doingCount} in progress`}
              >
                {doingCount} doing
              </span>
            )}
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
          </span>
        )}
      </summary>

      <div className="todo-panel" data-compact={compact}>
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {liveAnnouncement}
        </div>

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
          <ul
            ref={listRef}
            className="todo-list"
            role="list"
            onFocus={handleListFocusIn}
          >
            {items.map((item, index) => {
              const isBusy = busyId === item.id;
              const isEditing = editingId === item.id;
              const isDragged = draggingId === item.id;
              const isKbGrabbed = kbGrabbedId === item.id;
              const canReorder = items.length > 1 && !isBusy && !isEditing;

              return (
                <li
                  key={item.id}
                  ref={(el) => {
                    if (el) {
                      itemElsRef.current.set(item.id, el);
                    } else {
                      itemElsRef.current.delete(item.id);
                    }
                  }}
                  className="todo-item"
                  data-status={item.status}
                  data-dragging={isDragged}
                  data-kb-grabbed={isKbGrabbed}
                  data-editing={isEditing}
                  title={isEditing ? undefined : buildTodoTooltip(item)}
                >
                  <button
                    ref={(el) => {
                      if (el) {
                        handleElsRef.current.set(item.id, el);
                      } else {
                        handleElsRef.current.delete(item.id);
                      }
                    }}
                    type="button"
                    className="todo-drag-handle"
                    disabled={!canReorder}
                    aria-label={`Reorder "${item.text}", position ${index + 1} of ${items.length}`}
                    aria-pressed={isKbGrabbed}
                    title={
                      items.length > 1
                        ? 'Drag to reorder priority (or press Space + Arrow keys)'
                        : 'Add another item to reorder'
                    }
                    onPointerDown={(e) => handleDragPointerDown(e, item, index)}
                    onLostPointerCapture={handleDragLostPointerCapture}
                    onKeyDown={(e) => handleHandleKeyDown(e, item, index)}
                    onBlur={() => handleHandleBlur(item)}
                  >
                    <GripVerticalIcon size={12} />
                  </button>

                  <button
                    type="button"
                    className="todo-status-btn"
                    data-status={item.status}
                    disabled={isBusy || isEditing}
                    aria-label={`${item.text} — ${STATUS_LABEL[item.status]}. Click to mark ${NEXT_STATUS_LABEL[item.status]}`}
                    title={`${STATUS_LABEL[item.status]} — click to mark ${NEXT_STATUS_LABEL[item.status]}`}
                    onClick={() => void onCycleTodo(item.id)}
                  >
                    <TodoStatusIcon status={item.status} size={15} />
                  </button>

                  {isEditing ? (
                    <form
                      className="todo-edit-form"
                      onSubmit={(e) => void handleEditSubmit(e, item)}
                      noValidate
                    >
                      <div className="todo-edit-field">
                        <input
                          ref={editInputRef}
                          type="text"
                          className="todo-edit-input"
                          aria-label="Edit todo text"
                          aria-invalid={editError !== null}
                          maxLength={500}
                          value={editDraft}
                          readOnly={isBusy}
                          onChange={(e) => {
                            setEditDraft(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              cancelEditing();
                            }
                          }}
                        />
                        {editError && (
                          <span className="todo-edit-error" role="alert">
                            {editError}
                          </span>
                        )}
                      </div>
                      <div className="todo-row-actions">
                        <button
                          type="submit"
                          className="todo-row-btn todo-save-btn"
                          disabled={isBusy || editDraft.trim().length === 0}
                          aria-label="Save todo"
                          title="Save (Enter)"
                        >
                          <CheckIcon size={12} />
                        </button>
                        <button
                          type="button"
                          className="todo-row-btn"
                          disabled={isBusy}
                          aria-label="Cancel editing"
                          title="Cancel (Esc)"
                          onClick={cancelEditing}
                        >
                          <CloseIcon size={12} />
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="todo-content">
                        <span className="todo-text">{item.text}</span>
                        {items.length > 1 && (
                          <span className="todo-kb-hint" aria-hidden="true">
                            {isKbGrabbed
                              ? '↑/↓ move · Space drop · Esc cancel'
                              : 'Space to reorder'}
                          </span>
                        )}
                      </div>

                      <div className="todo-row-actions">
                        <button
                          type="button"
                          className="todo-row-btn todo-edit-btn"
                          disabled={isBusy}
                          aria-label={`Edit todo "${item.text}"`}
                          title="Edit todo"
                          onClick={() => startEditing(item)}
                        >
                          <EditIcon size={12} />
                        </button>
                        <button
                          type="button"
                          className="todo-row-btn todo-delete-btn"
                          disabled={isBusy}
                          aria-label={`Delete todo "${item.text}"`}
                          title="Delete todo"
                          onClick={() => onRequestDelete(item)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
};
