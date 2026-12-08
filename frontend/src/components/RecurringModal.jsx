import { useState, useEffect } from 'react';
import { X, Repeat, Play, Pause, Trash2, Edit2, AlertCircle, Check } from 'lucide-react';
import { formatCurrency, formatDate } from '../utils/formatters';

const DEFAULT_CATEGORIES = [
  'Food & Dining',
  'Groceries',
  'Housing & Rent',
  'Utilities',
  'Transportation',
  'Shopping',
  'Entertainment',
  'Healthcare',
  'Education',
  'Personal Care',
  'Travel',
  'Salary',
  'Freelance',
  'Investment',
  'Other',
];

function getTodayDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function RecurringModal({
  isOpen,
  onClose,
  recurringRules = [],
  categories = [],
  onSaveRecurring,
  onToggleActive,
  onDeleteRecurring,
  onProcessDue,
}) {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState('expense');
  const [category, setCategory] = useState('Utilities');
  const [frequency, setFrequency] = useState('monthly');
  const [nextRunDate, setNextRunDate] = useState(getTodayDate());
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const availableCategories = Array.from(
    new Set([...DEFAULT_CATEGORIES, ...(categories || [])])
  );

  useEffect(() => {
    if (isOpen) {
      setTitle('');
      setAmount('');
      setType('expense');
      setCategory('Utilities');
      setFrequency('monthly');
      setNextRunDate(getTodayDate());
      setEditingId(null);
      setError('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleStartEdit = (rule) => {
    setEditingId(rule.id);
    setTitle(rule.title);
    setAmount(String(rule.amount));
    setType(rule.type);
    setCategory(rule.category);
    setFrequency(rule.frequency);
    setNextRunDate(rule.next_run_date);
    setError('');
  };

  const handleResetForm = () => {
    setEditingId(null);
    setTitle('');
    setAmount('');
    setType('expense');
    setCategory('Utilities');
    setFrequency('monthly');
    setNextRunDate(getTodayDate());
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const cleanTitle = title.trim();
    const parsedAmount = Number(amount);
    if (!cleanTitle) {
      setError('Title is required.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0.01) {
      setError('Amount must be at least ₹0.01.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextRunDate)) {
      setError('Next run date must be YYYY-MM-DD.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSaveRecurring(
        {
          title: cleanTitle,
          amount: Math.round(parsedAmount * 100) / 100,
          type,
          category,
          frequency,
          next_run_date: nextRunDate,
        },
        editingId
      );
      handleResetForm();
    } catch (err) {
      setError(err.message || 'Failed to save recurring rule.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleProcess = async () => {
    setIsProcessing(true);
    try {
      await onProcessDue();
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-window budget-modal-window"
        role="dialog"
        aria-modal="true"
        aria-label="Recurring Bills and Subscriptions"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Recurring Bills & Subscriptions</h3>
            <p className="modal-subtitle">Automate scheduled income and expense entries</p>
          </div>
          <button className="modal-close-btn" onClick={onClose} aria-label="Close modal">
            <X size={20} />
          </button>
        </div>

        {error && (
          <div className="form-error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        <form className="modal-form" onSubmit={handleSubmit}>
          <div className="form-row-grid">
            <div className="form-group">
              <label className="form-label" htmlFor="rec-title">
                Title <span className="required-mark">*</span>
              </label>
              <input
                id="rec-title"
                type="text"
                className="form-input"
                placeholder="e.g., Netflix, Rent, Salary"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="rec-amount">
                Amount (₹) <span className="required-mark">*</span>
              </label>
              <input
                id="rec-amount"
                type="number"
                step="0.01"
                min="0.01"
                className="form-input"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="form-row-grid">
            <div className="form-group">
              <label className="form-label" htmlFor="rec-type">Type</label>
              <select
                id="rec-type"
                className="form-input"
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="rec-category">Category</label>
              <select
                id="rec-category"
                className="form-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-row-grid">
            <div className="form-group">
              <label className="form-label" htmlFor="rec-freq">Frequency</label>
              <select
                id="rec-freq"
                className="form-input"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value)}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="rec-next-date">Next Run Date</label>
              <input
                id="rec-next-date"
                type="date"
                className="form-input"
                value={nextRunDate}
                onChange={(e) => setNextRunDate(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="modal-actions">
            {editingId && (
              <button type="button" className="btn-secondary" onClick={handleResetForm}>
                Cancel Edit
              </button>
            )}
            <button type="submit" className="btn-primary" disabled={isSubmitting}>
              <Check size={16} />
              <span>{editingId ? 'Update Rule' : 'Add Recurring Rule'}</span>
            </button>
          </div>
        </form>

        <div className="budget-modal-list-section">
          <div className="recurring-list-header-row">
            <div className="budget-modal-list-header" style={{ marginBottom: 0 }}>
              <Repeat size={15} />
              <span>Scheduled Rules ({recurringRules.length})</span>
            </div>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={handleProcess}
              disabled={isProcessing || recurringRules.length === 0}
              title="Run any rules due today or earlier"
            >
              <Play size={13} />
              <span>{isProcessing ? 'Processing...' : 'Process Due'}</span>
            </button>
          </div>

          {recurringRules.length === 0 ? (
            <p className="budget-empty-note">
              No recurring rules configured yet. Add a subscription or bill above.
            </p>
          ) : (
            <div className="budget-modal-list">
              {recurringRules.map((rule) => (
                <div
                  key={rule.id}
                  className={`budget-modal-item ${!rule.is_active ? 'recurring-paused' : ''}`}
                >
                  <div className="budget-modal-item-info">
                    <span className="budget-modal-cat">
                      {rule.title}{' '}
                      <span className="recurring-freq-pill">{rule.frequency}</span>
                      {!rule.is_active && <span className="recurring-paused-pill">Paused</span>}
                    </span>
                    <span className="budget-modal-meta">
                      {formatCurrency(rule.amount)} • {rule.category} • Next: {formatDate(rule.next_run_date)}
                    </span>
                  </div>
                  <div className="budget-modal-item-actions">
                    <button
                      type="button"
                      className="btn-icon-sm"
                      onClick={() => onToggleActive(rule)}
                      title={rule.is_active ? 'Pause rule' : 'Resume rule'}
                    >
                      {rule.is_active ? <Pause size={14} /> : <Play size={14} />}
                    </button>
                    <button
                      type="button"
                      className="btn-icon-sm"
                      onClick={() => handleStartEdit(rule)}
                      title="Edit rule"
                    >
                      <Edit2 size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn-icon-sm btn-danger-icon"
                      onClick={() => onDeleteRecurring(rule.id)}
                      title="Delete rule"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
