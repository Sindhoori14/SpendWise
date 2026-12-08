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

export default function App() {
  const [summary, setSummary] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [categories, setCategories] = useState([]);

  // Filter states
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [selectedCategory, setSelectedCategory] = useState('all');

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
  const [dashboardError, setDashboardError] = useState(null);
  const [transactionsError, setTransactionsError] = useState(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [deletingTransaction, setDeletingTransaction] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Toast notifications
  const [toast, setToast] = useState(null);

  // In-flight request cancellation and ordering guards
  const dashboardAbortRef = useRef(null);
  const dashboardRequestIdRef = useRef(0);
  const txAbortRef = useRef(null);
  const txRequestIdRef = useRef(0);
  const skipNextTxEffectRef = useRef(false);
  const refreshIdRef = useRef(0);

  const loading = initialDashboardLoading || initialTxLoading;
  const connectionErrors = [dashboardError, transactionsError].filter(Boolean);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
  };

  // Load summary and categories
  const loadDashboardData = useCallback(async () => {
    if (dashboardAbortRef.current) {
      dashboardAbortRef.current.abort();
    }
    const controller = new AbortController();
    dashboardAbortRef.current = controller;
    const requestId = ++dashboardRequestIdRef.current;

    try {
      const [sumData, catData] = await Promise.all([
        fetchSummary({ signal: controller.signal }),
        fetchCategories({ signal: controller.signal }),
      ]);
      if (requestId !== dashboardRequestIdRef.current || controller.signal.aborted) {
        return null;
      }
      setSummary(sumData);
      setCategories(catData);
      setDashboardError(null);
      return true;
    } catch (err) {
      if (
        err?.name === 'AbortError' ||
        controller.signal.aborted ||
        requestId !== dashboardRequestIdRef.current
      ) {
        return null;
      }
      console.error('Error fetching dashboard data:', err);
      setDashboardError(
        'Unable to connect to SpendWise backend. Please ensure the FastAPI server is running on http://127.0.0.1:8000.'
      );
      return false;
    } finally {
      if (dashboardAbortRef.current === controller) {
        dashboardAbortRef.current = null;
      }
      if (!controller.signal.aborted && requestId === dashboardRequestIdRef.current) {
        setInitialDashboardLoading(false);
      }
    }
  }, []);

  // Load paginated transactions based on provided filters and page bounds
  const loadTransactions = useCallback(async ({
    search: query,
    type,
    category,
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

  // Initial dashboard summary & categories load (independent of filter changes)
  useEffect(() => {
    loadDashboardData();
    return () => {
      dashboardAbortRef.current?.abort();
    };
  }, [loadDashboardData]);

  // Abort any in-flight imperative requests (e.g. handleRefresh) on unmount
  useEffect(() => () => {
    dashboardAbortRef.current?.abort();
    txAbortRef.current?.abort();
  }, []);

  // Load transactions on mount and whenever active filters or page change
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
      limit,
      offset,
      signal: effectController.signal,
    });
    return () => {
      effectController.abort();
    };
  }, [debouncedSearch, selectedType, selectedCategory, limit, offset, loadTransactions]);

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

  // Refresh handler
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
      const [dashboardOk, transactionsOk] = await Promise.all([
        loadDashboardData(),
        loadTransactions({
          search,
          type: selectedType,
          category: selectedCategory,
          limit,
          offset: effectiveOffset,
        }),
      ]);
      if (dashboardOk === true && transactionsOk === true) {
        showToast('Dashboard refreshed successfully', 'success');
      } else if (dashboardOk === false || transactionsOk === false) {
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

  // Submit Add or Edit
  const handleSaveTransaction = async (formData) => {
    try {
      if (editingTransaction) {
        await updateTransaction(editingTransaction.id, formData);
        showToast('Transaction updated successfully', 'success');
      } else {
        await createTransaction(formData);
        showToast('Transaction added successfully', 'success');
      }
      // Refresh both summary and transactions list
      await Promise.all([
        loadDashboardData(),
        loadTransactions({
          search: debouncedSearch,
          type: selectedType,
          category: selectedCategory,
          limit,
          offset,
        }),
      ]);
    } catch (err) {
      showToast(err.message || 'Operation failed', 'error');
      throw err;
    }
  };

  // Confirm delete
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
        loadDashboardData(),
        loadTransactions({
          search: debouncedSearch,
          type: selectedType,
          category: selectedCategory,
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

  // Reset filters
  const handleResetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setSelectedType('all');
    setSelectedCategory('all');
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
          <SummaryCards summary={summary} loading={loading} />

          {/* Analytics & Ledger Section */}
          <div className="dashboard-grid">
            {/* Left: Spending by Category Chart */}
            <div className="dashboard-chart-col">
              <CategoryChart
                categoryBreakdown={summary?.category_breakdown || []}
                totalExpenses={summary?.total_expenses || 0}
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
