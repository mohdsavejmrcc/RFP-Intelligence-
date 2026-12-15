import type { ReactNode } from 'react';
import { Button } from '../ui/button';

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive,
  loading,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;

  return (
    <>
      <button
        type="button"
        aria-label="Dismiss"
        className="fixed inset-0 z-[60] bg-ink/45 backdrop-blur-[2px]"
        onClick={onCancel}
      />
      <div
        className="fixed left-1/2 top-1/2 z-[70] w-[min(100%,24rem)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-panel p-6 shadow-2xl"
        role="alertdialog"
        aria-modal="true"
      >
        <h3 className="font-display text-lg font-semibold text-text">{title}</h3>
        <div className="mt-2 text-sm leading-relaxed text-mute">{description}</div>
        <div className="mt-6 flex gap-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={destructive ? 'danger' : 'default'}
            className="flex-1"
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? 'Please wait…' : confirmLabel}
          </Button>
        </div>
      </div>
    </>
  );
}