import { useEffect } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, X } from 'lucide-react';

export default function Toast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      onClose();
    }, 4500);
    return () => clearTimeout(timer);
  }, [toast, onClose]);

  if (!toast) return null;

  const isSuccess = toast.type === 'success';
  const isWarning = toast.type === 'warning';
  const variantClass = isSuccess
    ? 'toast-success'
    : isWarning
      ? 'toast-warning'
      : 'toast-error';

  return (
    <div className={`toast-container ${variantClass}`}>
      <div className="toast-icon">
        {isSuccess ? (
          <CheckCircle2 size={20} />
        ) : isWarning ? (
          <AlertTriangle size={20} />
        ) : (
          <AlertCircle size={20} />
        )}
      </div>
      <div className="toast-content">
        <p className="toast-message">{toast.message}</p>
      </div>
      <button className="toast-close-btn" onClick={onClose} aria-label="Dismiss alert">
        <X size={16} />
      </button>
    </div>
  );
}
