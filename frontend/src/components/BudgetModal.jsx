import { useState, useEffect } from 'react';
import { X, Target, Trash2, Edit2, AlertCircle, Check } from 'lucide-react';
import { formatCurrency } from '../utils/formatters';

const DEFAULT_EXPENSE_CATEGORIES = [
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
  'Other',
];

function getCurrentMonthYear() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

export default function BudgetModal({
  isOpen,
  onClose,
  budgets = [],
  categories = [],
  onSaveBudget,
  onDeleteBudget,
  selectedMonthYear,
  onMonthYearChange,
}) {
  const [monthYear, setMonthYear] = useState(selectedMonthYear || getCurrentMonthYear());
  const [category, setCategory] = useState('Food & Dining');
  const [monthlyLimit, setMonthlyLimit] = useState('');
  const [editingBudgetId, setEditingBudgetId] = useState(null);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const availableCategories = Array.from(
    new Set([...DEFAULT_EXPENSE_CATEGORIES, ...(categories || [])])
  );

  useEffect(() => {
    if (isOpen) {
      setMonthYear(selectedMonthYear || getCurrentMonthYear());
      setEditingBudgetId(null);
      setCategory('Food & Dining');
      setMonthlyLimit('');
      setError('');
    }
  }, [isOpen, selectedMonthYear]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const monthBudgets = budgets.filter((b) => b.month_year === monthYear);

  const handleMonthChange = (e) => {
    const val = e.target.value;
    setMonthYear(val);
    setEditingBudgetId(null);
    setMonthlyLimit('');
    setError('');
    if (onMonthYearChange && /^\d{4}-\d{2}$/.test(val)) {
      onMonthYearChange(val);
    }
  };

  const handleStartEdit = (budget) => {
    setEditingBudgetId(budget.id);
    setCategory(budget.category);
    setMonthlyLimit(String(budget.monthly_limit));
    setMonthYear(budget.month_year);
    setError('');
  };

  const handleCancelEdit = () => {
    setEditingBudgetId(null);
    setMonthlyLimit('');
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!/^\d{4}-\d{2}$/.test(monthYear)) {
      setError('Please select a valid month (YYYY-MM).');
      return;
    }

    const parsedLimit = Number(monthlyLimit);
    if (!Number.isFinite(parsedLimit) || parsedLimit < 0.01) {
      setError('Monthly limit must be at least ₹0.01.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSaveBudget(
        {
          category: category.trim(),
          monthly_limit: Math.round(parsedLimit * 100) / 100,
          month_year: monthYear,
        },
        editingBudgetId
      );
      setEditingBudgetId(null);
      setMonthlyLimit('');
    } catch (err) {
      setError(err.message || 'Failed to save budget.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-window budget-modal-window"
        role="dialog"
        aria-modal="true"
        aria-label="Monthly Category Budgets"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Monthly Category Budgets</h3>
            <p className="modal-subtitle">Set spending caps in ₹ and track monthly utilization</p>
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
              <label className="form-label" htmlFor="budget-month">
                Month <span className="required-mark">*</span>
              </label>
              <input
                id="budget-month"
                type="month"
                className="form-input"
                value={monthYear}
                onChange={handleMonthChange}
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="budget-category">
                Category <span className="required-mark">*</span>
              </label>
              <select
                id="budget-category"
                className="form-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                disabled={Boolean(editingBudgetId)}
              >
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="budget-limit">
              Monthly Cap (₹) <span className="required-mark">*</span>
            </label>
            <div className="budget-limit-row">
              <input
                id="budget-limit"
                type="number"
                step="0.01"
                min="0.01"
                placeholder="e.g., 5000"
                className="form-input"
                value={monthlyLimit}
                onChange={(e) => setMonthlyLimit(e.target.value)}
                required
              />
              <button type="submit" className="btn-primary" disabled={isSubmitting}>
                <Check size={16} />
                <span>{editingBudgetId ? 'Update Cap' : 'Set Budget'}</span>
              </button>
              {editingBudgetId && (
                <button type="button" className="btn-secondary" onClick={handleCancelEdit}>
                  Cancel
                </button>
              )}
            </div>
          </div>
        </form>

        <div className="budget-modal-list-section">
          <div className="budget-modal-list-header">
            <Target size={15} />
            <span>Configured Budgets for {monthYear} ({monthBudgets.length})</span>
          </div>

          {monthBudgets.length === 0 ? (
            <p className="budget-empty-note">
              No budgets set for {monthYear} yet. Add a category cap above.
            </p>
          ) : (
            <div className="budget-modal-list">
              {monthBudgets.map((b) => {
                const isExceeded = b.utilization_percentage >= 100;
                const isWarning = b.utilization_percentage >= 80 && !isExceeded;
                const badgeClass = isExceeded
                  ? 'budget-pct-danger'
                  : isWarning
                    ? 'budget-pct-warning'
                    : '';
                return (
                  <div key={b.id} className="budget-modal-item">
                    <div className="budget-modal-item-info">
                      <span className="budget-modal-cat">{b.category}</span>
                      <span className="budget-modal-meta">
                        {formatCurrency(b.spent)} spent of {formatCurrency(b.monthly_limit)}{' '}
                        <span className={`budget-pct-badge ${badgeClass}`}>
                          {b.utilization_percentage}%
                        </span>
                      </span>
                    </div>
                    <div className="budget-modal-item-actions">
                      <button
                        type="button"
                        className="btn-icon-sm"
                        onClick={() => handleStartEdit(b)}
                        title="Edit budget"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn-icon-sm btn-danger-icon"
                        onClick={() => onDeleteBudget(b.id)}
                        title="Delete budget"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

