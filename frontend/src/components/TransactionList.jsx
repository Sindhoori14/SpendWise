import { Edit2, Trash2, ArrowUpRight, ArrowDownRight, FileText, Inbox, Repeat, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatCurrency, formatDate, getCategoryColor } from '../utils/formatters';

export default function TransactionList({
  transactions = [],
  recurringRules = [],
  totalCount = 0,
  pageSize = 15,
  currentOffset = 0,
  loadedOffset = currentOffset,
  hasMore = false,
  onPageChange,
  loading = false,
  isFetching = false,
  onEdit,
  onDelete,
  onOpenAddModal,
}) {
  const safeRecurringRules = Array.isArray(recurringRules) ? recurringRules : [];
  const recurringKeys = new Set(
    safeRecurringRules.map(
      (r) => `${(r?.title || '').trim().toLowerCase()}|${r?.type}|${(r?.category || '').trim().toLowerCase()}`
    )
  );
  const safePageSize = pageSize > 0 ? pageSize : 15;
  const displayOffset = Number.isFinite(loadedOffset) ? loadedOffset : currentOffset;
  const totalPages = Math.max(1, Math.ceil((totalCount || 0) / safePageSize));
  const currentPage = Math.min(totalPages, Math.floor(displayOffset / safePageSize) + 1);
  const showPagination = Boolean(onPageChange) && (displayOffset > 0 || currentOffset > 0 || hasMore);

  if (loading && transactions.length === 0) {
    return (
      <div className="table-card" aria-busy="true">
        <div className="table-loading-skeleton">
          <div className="skeleton-row"></div>
          <div className="skeleton-row"></div>
          <div className="skeleton-row"></div>
        </div>
      </div>
    );
  }

  if (transactions.length === 0) {
    return (
      <div className="table-card empty-card" aria-busy={isFetching ? 'true' : undefined}>
        <div className="empty-state">
          <Inbox size={48} className="empty-icon" />
          <h4 className="empty-title">No transactions found</h4>
          <p className="empty-desc">
            No records matched your search or filters. Try adjusting your criteria or create a new transaction.
          </p>
          <button className="btn-primary" onClick={onOpenAddModal}>
            Add Transaction
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="table-card" aria-busy={isFetching ? 'true' : undefined}>
      <div className="table-header-meta">
        <div>
          <h3 className="section-title">Transactions Ledger</h3>
          <p className="section-subtitle">
            {totalCount > 0
              ? `Showing ${displayOffset + 1}–${displayOffset + transactions.length} of ${totalCount} record${totalCount === 1 ? '' : 's'}`
              : `Showing ${transactions.length} record${transactions.length === 1 ? '' : 's'}`}
          </p>
        </div>
        {isFetching && (
          <span className="pagination-loading-status" aria-live="polite">
            Loading page...
          </span>
        )}
      </div>

      <div className="table-responsive">
        <table className="transactions-table">
          <thead>
            <tr>
              <th>Transaction</th>
              <th>Category</th>
              <th>Date</th>
              <th className="text-right">Amount</th>
              <th className="text-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {transactions.map((tx, idx) => {
              const isIncome = tx.type === 'income';
              const categoryColor = getCategoryColor(tx.category, idx);
              const txKey = `${(tx.title || '').trim().toLowerCase()}|${tx.type}|${(tx.category || '').trim().toLowerCase()}`;
              const isRecurring = Boolean(tx.is_recurring) || recurringKeys.has(txKey);

              return (
                <tr key={tx.id} className="transaction-row">
                  {/* Title & Description */}
                  <td className="tx-col-title">
                    <div className="tx-item-flex">
                      <div className={`tx-type-icon ${isIncome ? 'icon-income-bg' : 'icon-expense-bg'}`}>
                        {isIncome ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
                      </div>
                      <div className="tx-details">
                        <span className="tx-title-row">
                          <span className="tx-title">{tx.title}</span>
                          {isRecurring && (
                            <span className="recurring-badge" title="Recurring transaction">
                              <Repeat size={11} />
                              <span>Recurring</span>
                            </span>
                          )}
                        </span>
                        {tx.description && (
                          <span className="tx-description" title={tx.description}>
                            <FileText size={12} className="inline-icon" />
                            {tx.description}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* Category Pill */}
                  <td className="tx-col-category">
                    <span
                      className="category-pill"
                      style={{
                        backgroundColor: `${categoryColor}18`,
                        color: categoryColor,
                        borderColor: `${categoryColor}35`,
                      }}
                    >
                      <span
                        className="cat-pill-dot"
                        style={{ backgroundColor: categoryColor }}
                      ></span>
                      {tx.category}
                    </span>
                  </td>

                  {/* Date */}
                  <td className="tx-col-date">
                    <span className="tx-date">{formatDate(tx.date)}</span>
                  </td>

                  {/* Amount in Indian Rupees */}
                  <td className={`tx-col-amount text-right ${isIncome ? 'amount-income' : 'amount-expense'}`}>
                    <span className="amount-value">
                      {isIncome ? `+${formatCurrency(tx.amount)}` : `-${formatCurrency(tx.amount)}`}
                    </span>
                  </td>

                  {/* Actions: Edit & Delete */}
                  <td className="tx-col-actions text-center">
                    <div className="action-buttons-group">
                      <button
                        className="btn-action btn-action-edit"
                        onClick={() => onEdit(tx)}
                        title="Edit transaction"
                        aria-label={`Edit ${tx.title}`}
                      >
                        <Edit2 size={15} />
                      </button>
                      <button
                        className="btn-action btn-action-delete"
                        onClick={() => onDelete(tx)}
                        title="Delete transaction"
                        aria-label={`Delete ${tx.title}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showPagination && (
        <nav className="pagination-bar" aria-label="Transactions pagination">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={isFetching || displayOffset <= 0}
            onClick={() => {
              if (!isFetching && displayOffset > 0) {
                onPageChange(Math.max(0, displayOffset - safePageSize));
              }
            }}
          >
            <ChevronLeft size={15} />
            <span>Previous</span>
          </button>
          <span className="pagination-page-info">
            Page {currentPage} of {totalPages}
          </span>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={isFetching || !hasMore}
            onClick={() => {
              if (!isFetching && hasMore) {
                onPageChange(displayOffset + safePageSize);
              }
            }}
          >
            <span>Next</span>
            <ChevronRight size={15} />
          </button>
        </nav>
      )}
    </div>
  );
}
