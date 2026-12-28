import { useEffect } from 'react';
import { AlertCircle, Check, X } from 'lucide-react';

export interface ToastMessage {
  readonly id: number;
  readonly text: string;
  readonly variant: 'success' | 'error';
}

export interface ToastProps {
  readonly message: ToastMessage | null;
  readonly onDismiss: () => void;
}

export function Toast({ message, onDismiss }: ToastProps) {
  useEffect(() => {
    if (!message) return undefined;
    const timer = window.setTimeout(onDismiss, 4200);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss]);

  if (!message) return null;

  const isError = message.variant === 'error';

  return (
    <div
      className={`toast${isError ? ' error' : ''}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      <span className="toast-icon" aria-hidden="true">
        {isError ? <AlertCircle size={16} /> : <Check size={16} />}
      </span>
      <span>{message.text}</span>
      <button
        type="button"
        className="toast-close"
        aria-label="Fechar notificação"
        onClick={onDismiss}
      >
        <X size={16} />
      </button>
    </div>
  );
}
