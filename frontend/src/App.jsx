import { useState, useEffect, useCallback, useRef } from 'react';
import Header from './components/Header';
import SummaryCards from './components/SummaryCards';
import CategoryChart from './components/CategoryChart';
import FilterBar from './components/FilterBar';
import TransactionList from './components/TransactionList';
import TransactionModal from './components/TransactionModal';
import DeleteModal from './components/DeleteModal';
import Toast from './components/Toast';
import {
  fetchSummary,
  fetchPaginatedTransactions,
  fetchCategories,
  createTransaction,
  updateTransaction,
  deleteTransaction,
} from './api';
import { AlertCircle, RefreshCw } from 'lucide-react';

const SEARCH_DEBOUNCE_MS = 250;
const DEFAULT_PAGE_LIMIT = 50;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

function validateDateRange(startValue, endValue) {
  const cleanStart = typeof startValue === 'string' ? startValue.trim() : '';
  const cleanEnd = typeof endValue === 'string' ? endValue.trim() : '';

  if (cleanStart && !isValidIsoCalendarDate(cleanStart)) {
    return {
      valid: false,
      startDate: cleanStart,
      endDate: cleanEnd,
      error: 'Start date must be a valid YYYY-MM-DD date.',
    };
  }
  if (cleanEnd && !isValidIsoCalendarDate(cleanEnd)) {
    return {
      valid: false,
      startDate: cleanStart,
      endDate: cleanEnd,
      error: 'End date must be a valid YYYY-MM-DD date.',
    };
  }
  if (cleanStart && cleanEnd && cleanStart > cleanEnd) {
    return {
      valid: false,
      startDate: cleanStart,
      endDate: cleanEnd,
      error: 'Start date cannot be later than end date.',
    };
  }

  return {
    valid: true,
    startDate: cleanStart,
    endDate: cleanEnd,
    error: null,
  };
}

export default function App() {
  const [summary, setSummary] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [categories, setCategories] = useState([]);

  // Filter states
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [appliedDateRange, setAppliedDateRange] = useState({ startDate: '', endDate: '' });
  const [dateRangeError, setDateRangeError] = useState(null);

  // Pagination states
  const [limit] = useState(DEFAULT_PAGE_LIMIT);
  const [offset, setOffset] = useState(0);
  const [loadedOffset, setLoadedOffset] = useState(0);
  const [totalTransactions, setTotalTransactions] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  // UI state
  const [initialDashboardLoading, setInitialDashboardLoading] = useState(true);
  const [initialTxLoading, setInitialTxLoading] = useState(true);
  const [isTxFetching, setIsTxFetching] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [summaryError, setSummaryError] = useState(null);
  const [categoriesError, setCategoriesError] = useState(null);
  const [transactionsError, setTransactionsError] = useState(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [deletingTransaction, setDeletingTransaction] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Toast notifications
  const [toast, setToast] = useState(null);

  // In-flight request cancellation and ordering guards
  const summaryAbortRef = useRef(null);
  const summaryRequestIdRef = useRef(0);
  const categoriesAbortRef = useRef(null);
  const categoriesRequestIdRef = useRef(0);
  const txAbortRef = useRef(null);
  const txRequestIdRef = useRef(0);
  const skipNextTxEffectRef = useRef(false);
  const refreshIdRef = useRef(0);

  const loading = initialDashboardLoading || initialTxLoading;
  const dashboardError = summaryError || categoriesError;
  const connectionErrors = [dashboardError, transactionsError].filter(Boolean);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
  };

  // Load summary metrics for the active date range
  const loadSummary = useCallback(async ({
    startDate: filterStartDate = '',
    endDate: filterEndDate = '',
    signal: externalSignal,
  } = {}) => {
    if (summaryAbortRef.current) {
      summaryAbortRef.current.abort();
    }
    const controller = new AbortController();
    summaryAbortRef.current = controller;
    const requestId = ++summaryRequestIdRef.current;

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const sumData = await fetchSummary({
        startDate: filterStartDate,
        endDate: filterEndDate,
        signal: controller.signal,
      });
      if (requestId !== summaryRequestIdRef.current || controller.signal.aborted) {
        return null;
      }
      setSummary(sumData);
      setSummaryError(null);
      return true;
    } catch (err) {
      if (
        err?.name === 'AbortError' ||
        controller.signal.aborted ||
        requestId !== summaryRequestIdRef.current
      ) {
        return null;
      }
      console.error('Error fetching dashboard summary:', err);
      setSummaryError(
        'Unable to connect to SpendWise backend. Please ensure the FastAPI server is running on http://127.0.0.1:8000.'
      );
      return false;
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
      if (summaryAbortRef.current === controller) {
        summaryAbortRef.current = null;
      }
      if (!controller.signal.aborted && requestId === summaryRequestIdRef.current) {
        setInitialDashboardLoading(false);
      }
    }
  }, []);

  // Load categories independently (does not depend on date range or ledger filters)
  const loadCategories = useCallback(async ({ signal: externalSignal } = {}) => {
    if (categoriesAbortRef.current) {
      categoriesAbortRef.current.abort();
    }
    const controller = new AbortController();
    categoriesAbortRef.current = controller;
    const requestId = ++categoriesRequestIdRef.current;

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const catData = await fetchCategories({ signal: controller.signal });
      if (requestId !== categoriesRequestIdRef.current || controller.signal.aborted) {
        return null;
      }
      setCategories(Array.isArray(catData) ? catData : []);
      setCategoriesError(null);
      return true;
    } catch (err) {
      if (
        err?.name === 'AbortError' ||
        controller.signal.aborted ||
        requestId !== categoriesRequestIdRef.current
      ) {
        return null;
      }
      console.error('Error fetching categories:', err);
      setCategoriesError(
        'Unable to connect to SpendWise backend. Please ensure the FastAPI server is running on http://127.0.0.1:8000.'
      );
      return false;
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
      if (categoriesAbortRef.current === controller) {
        categoriesAbortRef.current = null;
      }
    }
  }, []);

  // Load paginated transactions based on provided filters, date range, and page bounds
  const loadTransactions = useCallback(async ({
    search: query,
    type,
    category,
    startDate: filterStartDate = '',
    endDate: filterEndDate = '',
    limit: pageLimit = DEFAULT_PAGE_LIMIT,
    offset: pageOffset = 0,
    signal: externalSignal,
  }) => {
    if (txAbortRef.current) {
      txAbortRef.current.abort();
    }
    const controller = new AbortController();
    txAbortRef.current = controller;
    const requestId = ++txRequestIdRef.current;
    setIsTxFetching(true);

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      let currentOffset = pageOffset;
      let data = await fetchPaginatedTransactions({
        search: query,
        type,
        category,
        startDate: filterStartDate,
        endDate: filterEndDate,
        limit: pageLimit,
        offset: currentOffset,
        signal: controller.signal,
      });
      if (requestId !== txRequestIdRef.current || controller.signal.aborted) {
        return null;
      }

      if (data.items.length === 0 && data.total > 0 && currentOffset > 0) {
        const previousValidOffset = Math.max(
          0,
          Math.min(
            currentOffset - pageLimit,
            Math.floor((data.total - 1) / pageLimit) * pageLimit
          )
        );
        if (previousValidOffset !== currentOffset) {
          currentOffset = previousValidOffset;
          skipNextTxEffectRef.current = true;
          setOffset(previousValidOffset);
          data = await fetchPaginatedTransactions({
            search: query,
            type,
            category,
            startDate: filterStartDate,
            endDate: filterEndDate,
            limit: pageLimit,
            offset: currentOffset,
            signal: controller.signal,
          });
          if (requestId !== txRequestIdRef.current || controller.signal.aborted) {
            return null;
          }
        }
      }

      setTransactions(data.items);
      setLoadedOffset(typeof data.offset === 'number' ? data.offset : currentOffset);
      setTotalTransactions(data.total);
      setHasMore(Boolean(data.has_more));
      setTransactionsError(null);
      return true;
    } catch (err) {
      if (
        err?.name === 'AbortError' ||
        controller.signal.aborted ||
        requestId !== txRequestIdRef.current
      ) {
        return null;
      }
      console.error('Error fetching transactions:', err);
      setTransactionsError(
        'Unable to fetch transactions from server. Please check your backend connection.'
      );
      return false;
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
      if (txAbortRef.current === controller) {
        txAbortRef.current = null;
      }
      if (!controller.signal.aborted && requestId === txRequestIdRef.current) {
        setInitialTxLoading(false);
        setIsTxFetching(false);
      }
    }
  }, []);

  // Debounce search input before triggering transaction queries and resetting pagination
  useEffect(() => {
    if (search === debouncedSearch) return undefined;
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setOffset(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, debouncedSearch]);

  // Load summary on mount and whenever active date range changes
  useEffect(() => {
    const effectController = new AbortController();
    loadSummary({
      startDate: appliedDateRange.startDate,
      endDate: appliedDateRange.endDate,
      signal: effectController.signal,
    });
    return () => {
      effectController.abort();
    };
  }, [appliedDateRange, loadSummary]);

  // Initial categories load (independent of filter or date changes)
  useEffect(() => {
    const effectController = new AbortController();
    loadCategories({ signal: effectController.signal });
    return () => {
      effectController.abort();
    };
  }, [loadCategories]);

  // Abort any in-flight imperative requests (e.g. handleRefresh) on unmount
  useEffect(() => () => {
    summaryAbortRef.current?.abort();
    categoriesAbortRef.current?.abort();
    txAbortRef.current?.abort();
  }, []);

  // Load transactions on mount and whenever active filters, date range, or page change
  useEffect(() => {
    if (skipNextTxEffectRef.current) {
      skipNextTxEffectRef.current = false;
      return undefined;
    }
    const effectController = new AbortController();
    loadTransactions({
      search: debouncedSearch,
      type: selectedType,
      category: selectedCategory,
      startDate: appliedDateRange.startDate,
      endDate: appliedDateRange.endDate,
      limit,
      offset,
      signal: effectController.signal,
    });
    return () => {
      effectController.abort();
    };
  }, [
    debouncedSearch,
    selectedType,
    selectedCategory,
    appliedDateRange,
    limit,
    offset,
    loadTransactions,
  ]);

  const handleTypeFilterChange = (nextType) => {
    if (nextType === selectedType) return;
    setSelectedType(nextType);
    setOffset(0);
  };

  const handleCategoryFilterChange = (nextCategory) => {
    if (nextCategory === selectedCategory) return;
    setSelectedCategory(nextCategory);
    setOffset(0);
  };

  const applyDateRangeChange = (nextStartDate, nextEndDate) => {
    setStartDate(nextStartDate);
    setEndDate(nextEndDate);

    const validation = validateDateRange(nextStartDate, nextEndDate);
    if (!validation.valid) {
      setDateRangeError(validation.error);
      return;
    }

    setDateRangeError(null);
    if (
      validation.startDate === appliedDateRange.startDate &&
      validation.endDate === appliedDateRange.endDate
    ) {
      return;
    }

    setAppliedDateRange({
      startDate: validation.startDate,
      endDate: validation.endDate,
    });
    setOffset(0);
  };

  const handleStartDateChange = (nextStartDate) => {
    applyDateRangeChange(nextStartDate, endDate);
  };

  const handleEndDateChange = (nextEndDate) => {
    applyDateRangeChange(startDate, nextEndDate);
  };

  const handleNextPage = useCallback(() => {
    if (hasMore && !isTxFetching) {
      setOffset((prev) => prev + limit);
    }
  }, [hasMore, isTxFetching, limit]);

  const handlePrevPage = useCallback(() => {
    if (offset > 0 && !isTxFetching) {
      setOffset((prev) => Math.max(0, prev - limit));
    }
  }, [offset, isTxFetching, limit]);

  // Refresh handler preserving active valid dates and page state
  const handleRefresh = async () => {
    const refreshId = ++refreshIdRef.current;
    setIsRefreshing(true);
    const hasPendingSearch = search !== debouncedSearch;
    const effectiveOffset = hasPendingSearch ? 0 : offset;
    if (hasPendingSearch) {
      skipNextTxEffectRef.current = true;
      setDebouncedSearch(search);
      if (offset !== 0) {
        setOffset(0);
      }
    }
    try {
      const [summaryOk, categoriesOk, transactionsOk] = await Promise.all([
        loadSummary({
          startDate: appliedDateRange.startDate,
          endDate: appliedDateRange.endDate,
        }),
        loadCategories(),
        loadTransactions({
          search,
          type: selectedType,
          category: selectedCategory,
          startDate: appliedDateRange.startDate,
          endDate: appliedDateRange.endDate,
          limit,
          offset: effectiveOffset,
        }),
      ]);
      const anyFailed =
        summaryOk === false || categoriesOk === false || transactionsOk === false;
      const allSucceeded =
        summaryOk === true && categoriesOk === true && transactionsOk === true;
      if (allSucceeded) {
        showToast('Dashboard refreshed successfully', 'success');
      } else if (anyFailed) {
        showToast('Failed to refresh dashboard data', 'error');
      }
    } finally {
      if (refreshId === refreshIdRef.current) {
        setIsRefreshing(false);
      }
    }
  };

  // Open Add modal
  const handleOpenAddModal = () => {
    setEditingTransaction(null);
    setIsModalOpen(true);
  };

  // Open Edit modal
  const handleOpenEditModal = (tx) => {
    setEditingTransaction(tx);
    setIsModalOpen(true);
  };

  // Submit Add or Edit preserving active valid date filters
  const handleSaveTransaction = async (formData) => {
    try {
      if (editingTransaction) {
        await updateTransaction(editingTransaction.id, formData);
        showToast('Transaction updated successfully', 'success');
      } else {
        await createTransaction(formData);
        showToast('Transaction added successfully', 'success');
      }
      await Promise.all([
        loadSummary({
          startDate: appliedDateRange.startDate,
          endDate: appliedDateRange.endDate,
        }),
        loadCategories(),
        loadTransactions({
          search: debouncedSearch,
          type: selectedType,
          category: selectedCategory,
          startDate: appliedDateRange.startDate,
          endDate: appliedDateRange.endDate,
          limit,
          offset,
        }),
      ]);
    } catch (err) {
      showToast(err.message || 'Operation failed', 'error');
      throw err;
    }
  };

  // Confirm delete preserving active valid date filters and valid page bounds
  const handleConfirmDelete = async () => {
    if (!deletingTransaction) return;
    setIsDeleting(true);
    try {
      await deleteTransaction(deletingTransaction.id);
      showToast('Transaction deleted successfully', 'success');
      setDeletingTransaction(null);

      const nextOffset = offset > 0 && transactions.length <= 1
        ? Math.max(0, offset - limit)
        : offset;
      if (nextOffset !== offset) {
        skipNextTxEffectRef.current = true;
        setOffset(nextOffset);
      }

      await Promise.all([
        loadSummary({
          startDate: appliedDateRange.startDate,
          endDate: appliedDateRange.endDate,
        }),
        loadCategories(),
        loadTransactions({
          search: debouncedSearch,
          type: selectedType,
          category: selectedCategory,
          startDate: appliedDateRange.startDate,
          endDate: appliedDateRange.endDate,
          limit,
          offset: nextOffset,
        }),
      ]);
    } catch (err) {
      showToast(err.message || 'Failed to delete transaction', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Reset all filters including date inputs and date validation error
  const handleResetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setSelectedType('all');
    setSelectedCategory('all');
    setStartDate('');
    setEndDate('');
    setDateRangeError(null);
    setAppliedDateRange((prev) =>
      prev.startDate === '' && prev.endDate === ''
        ? prev
        : { startDate: '', endDate: '' }
    );
    setOffset(0);
  };

  return (
    <div className="app-layout">
      {/* Toast Notification */}
      <Toast toast={toast} onClose={() => setToast(null)} />

      {/* Header */}
      <Header
        onOpenAddModal={handleOpenAddModal}
        onRefresh={handleRefresh}
        isRefreshing={isRefreshing}
      />

      <main className="main-content">
        <div className="content-container">
          {/* Connection Error Banner */}
          {connectionErrors.length > 0 && (
            <div className="connection-error-banner">
              <div className="error-banner-content">
                <AlertCircle size={20} className="error-banner-icon" />
                <div>
                  <h4 className="error-banner-title">Backend Connection Issue</h4>
                  {connectionErrors.map((errMsg, idx) => (
                    <p key={idx} className="error-banner-message">{errMsg}</p>
                  ))}
                </div>
              </div>
              <button className="btn-secondary btn-sm" onClick={handleRefresh}>
                <RefreshCw size={14} />
                <span>Retry Connection</span>
              </button>
            </div>
          )}

          {/* Metric KPI Summary Cards */}
          <SummaryCards
            summary={summary}
            loading={loading}
            startDate={appliedDateRange.startDate}
            endDate={appliedDateRange.endDate}
          />

          {/* Analytics & Ledger Section */}
          <div className="dashboard-grid">
            {/* Left: Spending by Category Chart */}
            <div className="dashboard-chart-col">
              <CategoryChart
                categoryBreakdown={summary?.category_breakdown || []}
                totalExpenses={summary?.total_expenses || 0}
                startDate={appliedDateRange.startDate}
                endDate={appliedDateRange.endDate}
              />
            </div>

            {/* Right: Transactions Ledger & Filter Toolbar */}
            <div className="dashboard-ledger-col">
              <FilterBar
                search={search}
                setSearch={setSearch}
                selectedType={selectedType}
                setSelectedType={handleTypeFilterChange}
                selectedCategory={selectedCategory}
                setSelectedCategory={handleCategoryFilterChange}
                startDate={startDate}
                endDate={endDate}
                onStartDateChange={handleStartDateChange}
                onEndDateChange={handleEndDateChange}
                dateRangeError={dateRangeError}
                categories={categories}
                onResetFilters={handleResetFilters}
              />

              <TransactionList
                transactions={transactions}
                loading={loading}
                isFetching={isTxFetching}
                total={totalTransactions}
                limit={limit}
                offset={offset}
                loadedOffset={loadedOffset}
                hasMore={hasMore}
                onPrevPage={handlePrevPage}
                onNextPage={handleNextPage}
                onEdit={handleOpenEditModal}
                onDelete={(tx) => setDeletingTransaction(tx)}
                onOpenAddModal={handleOpenAddModal}
              />
            </div>
          </div>
        </div>
      </main>

      {/* Add / Edit Transaction Modal */}
      <TransactionModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSubmit={handleSaveTransaction}
        editingTransaction={editingTransaction}
        categories={categories}
      />

      {/* Delete Confirmation Modal */}
      <DeleteModal
        isOpen={Boolean(deletingTransaction)}
        transaction={deletingTransaction}
        onClose={() => setDeletingTransaction(null)}
        onConfirm={handleConfirmDelete}
        isDeleting={isDeleting}
      />

      {/* Footer */}
      <footer className="app-footer">
        <div className="footer-container">
          <p className="footer-text">
            SpendWise • Full-stack Expense Tracker built with React, FastAPI, SQLite & Recharts
          </p>
          <p className="footer-currency-note">
            Amounts formatted in Indian Rupees (₹)
          </p>
        </div>
      </footer>
    </div>
  );
}
