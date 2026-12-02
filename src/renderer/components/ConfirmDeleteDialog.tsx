import React, { useEffect, useId, useRef } from 'react';
import type { TodoItem } from '../../shared/types.js';
import { CloseIcon } from './Icons.js';

interface ConfirmDeleteDialogProps {
  item: TodoItem | null;
  onConfirm: (item: TodoItem) => void;
  onCancel: () => void;
}

export const ConfirmDeleteDialog: React.FC<ConfirmDeleteDialogProps> = ({
  item,
  onConfirm,
  onCancel,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const itemRef = useRef<TodoItem | null>(item);
  const onConfirmRef = useRef(onConfirm);
  const onCancelRef = useRef(onCancel);

  itemRef.current = item;
  onConfirmRef.current = onConfirm;
  onCancelRef.current = onCancel;

  useEffect(() => {
    // React does not reflect JSX autoFocus as the HTML autofocus content attribute;
    // set it directly so native dialog.showModal() focuses Cancel on every open.
    cancelBtnRef.current?.setAttribute('autofocus', '');
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;

    const handleClose = () => {
      const choice = el.returnValue;
      el.returnValue = '';
      const activeItem = itemRef.current;
      if (choice === 'delete' && activeItem) {
        onConfirmRef.current(activeItem);
      } else if (activeItem) {
        onCancelRef.current();
      }
    };

    el.addEventListener('close', handleClose);

    // Fallback for engines lacking native closedby="any" light-dismiss
    let cleanupLightDismiss: (() => void) | null = null;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        return (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        );
      };
      const handlePointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const handlePointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e) && el.open) {
          el.close('cancel');
        }
      };
      el.addEventListener('pointerdown', handlePointerDown);
      el.addEventListener('pointerup', handlePointerUp);
      cleanupLightDismiss = () => {
        el.removeEventListener('pointerdown', handlePointerDown);
        el.removeEventListener('pointerup', handlePointerUp);
      };
    }

    return () => {
      el.removeEventListener('close', handleClose);
      cleanupLightDismiss?.();
    };
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (item && !el.open) {
      el.returnValue = '';
      el.showModal();
    } else if (!item && el.open) {
      el.close('');
    }
  }, [item]);

  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <form method="dialog" className="confirm-dialog-form">
        <div className="dialog-header">
          <h1 id={titleId} className="dialog-title">
            Delete Todo?
          </h1>
          <button
            type="submit"
            value="cancel"
            className="icon-btn"
            aria-label="Cancel deletion"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="dialog-body">
          <p id={descId} className="confirm-dialog-message">
            This will permanently delete the following item:
          </p>
          {item && <p className="confirm-dialog-preview">&ldquo;{item.text}&rdquo;</p>}

          <div className="confirm-dialog-actions">
            <button
              ref={cancelBtnRef}
              type="submit"
              value="cancel"
              className="action-btn"
            >
              Cancel
            </button>
            <button
              type="submit"
              value="delete"
              className="action-btn action-btn-danger"
            >
              Delete
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
};
