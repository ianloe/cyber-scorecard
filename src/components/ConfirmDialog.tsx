import { useEffect, useId, useRef } from "react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  function handleClose() {
    const el = dialogRef.current;
    if (!el) return;
    const val = el.returnValue;
    el.returnValue = "";
    if (val === "confirm") {
      onConfirm();
    } else {
      onCancel();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleClose}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <h1 id={titleId} style={{ fontSize: "1.2rem", marginBottom: "0.5rem" }}>
        {title}
      </h1>
      <p style={{ margin: 0 }}>{message}</p>
      <form method="dialog" className="dialog-actions">
        {/* Safe action receives autofocus */}
        <button type="submit" value="cancel" className="btn btn-secondary" autoFocus>
          {cancelLabel}
        </button>
        <button
          type="submit"
          value="confirm"
          className={danger ? "btn btn-danger" : "btn btn-primary"}
        >
          {confirmLabel}
        </button>
      </form>
    </dialog>
  );
}
