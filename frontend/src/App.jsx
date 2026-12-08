import { useState, useEffect, useCallback, useRef } from 'react';
import Header from './components/Header';
import SummaryCards from './components/SummaryCards';
import CategoryChart from './components/CategoryChart';
import MonthlyTrendChart from './components/MonthlyTrendChart';
import FilterBar from './components/FilterBar';
import TransactionList from './components/TransactionList';
import TransactionModal from './components/TransactionModal';
import DeleteModal from './components/DeleteModal';
import BudgetModal from './components/BudgetModal';
import ImportModal from './components/ImportModal';
import RecurringModal from './components/RecurringModal';
import Toast from './components/Toast';
import {
  fetchSummary,
  fetchTrends,
  fetchTransactionsPaginated,
  fetchCategories,
  createTransaction,
  updateTransaction,
  deleteTransaction,
  fetchBudgets,
  createBudget,
  updateBudget,
  deleteBudget,
  downloadTransactionsExport,
  fetchRecurring,
  createRecurring,
  updateRecurring,
  deleteRecurring,
  processRecurring,
} from './api';
import { formatCurrency } from './utils/formatters';
import { AlertCircle, RefreshCw } from 'lucide-react';

const SEARCH_DEBOUNCE_MS = 250;
const PAGE_SIZE = 15;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

function getDateRangeError(startDate, endDate) {
  const start = typeof startDate === 'string' ? startDate.trim() : '';
  const end = typeof endDate === 'string' ? endDate.trim() : '';
  if (start && !isValidIsoCalendarDate(start)) {
    return 'Start date must be a valid YYYY-MM-DD date.';
  }
  if (end && !isValidIsoCalendarDate(end)) {
    return 'End date must be a valid YYYY-MM-DD date.';
  }
  if (start && end && start > end) {
    return 'Start date cannot be later than end date.';
  }
  return '';
}

function getCurrentMonthYear() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

export default function App() {
  const [summary, setSummary] = useState(null);
  const [trends, setTrends] = useState([]);
  const [trendMonths, setTrendMonths] = useState(6);
  const [activeChartTab, setActiveChartTab] = useState('category');
  const [transactions, setTransactions] = useState([]);
  const [categories, setCategories] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [recurringRules, setRecurringRules] = useState([]);
  const [budgetMonthYear, setBudgetMonthYear] = useState(getCurrentMonthYear);

  // Filter & pagination states
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [appliedStartDate, setAppliedStartDate] = useState('');
  const [appliedEndDate, setAppliedEndDate] = useState('');
  const [offset, setOffset] = useState(0);
  const [loadedOffset, setLoadedOffset] = useState(0);
  const [totalTransactions, setTotalTransactions] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  // UI state
  const [initialDashboardLoading, setInitialDashboardLoading] = useState(true);
  const [initialTxLoading, setInitialTxLoading] = useState(true);
  const [isFetchingTransactions, setIsFetchingTransactions] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [dashboardError, setDashboardError] = useState(null);
  const [transactionsError, setTransactionsError] = useState(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isBudgetModalOpen, setIsBudgetModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isRecurringModalOpen, setIsRecurringModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [deletingTransaction, setDeletingTransaction] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Toast notifications
  const [toast, setToast] = useState(null);

  // Dark mode theme state persisted in localStorage
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem('spendwise-theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('spendwise-theme', theme);
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Global keyboard shortcuts: 'n' for New Transaction, 'd' for Dark Mode
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
        return;
      }
      if (e.key === 'n') {
        e.preventDefault();
        setEditingTransaction(null);
        setIsModalOpen(true);
      } else if (e.key === 'd') {
        e.preventDefault();
        setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // In-flight request cancellation and ordering guards
  const dashboardAbortRef = useRef(null);
  const dashboardRequestIdRef = useRef(0);
  const txAbortRef = useRef(null);
  const txRequestIdRef = useRef(0);
  const skipNextTxEffectRef = useRef(false);
  const refreshIdRef = useRef(0);

  const loading = initialDashboardLoading || initialTxLoading;
  const dateRangeError = getDateRangeError(startDate, endDate);
  const connectionErrors = [dashboardError, transactionsError].filter(Boolean);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
  };

  // Load dashboard summary, categories, budgets, trends, and recurring rules
  const loadDashboardData = useCallback(async () => {
    if (dashboardAbortRef.current) {
      dashboardAbortRef.current.abort();
    }
    const controller = new AbortController();
    dashboardAbortRef.current = controller;
    const requestId = ++dashboardRequestIdRef.current;

    try {
      const [sumData, catData, budgetData, trendData, recData] = await Promise.all([
        fetchSummary({ startDate: appliedStartDate, endDate: appliedEndDate, signal: controller.signal }),
        fetchCategories({ signal: controller.signal }),
        fetchBudgets({ monthYear: budgetMonthYear, signal: controller.signal }),
        fetchTrends({ months: trendMonths, signal: controller.signal }),
        fetchRecurring({ signal: controller.signal }),
      ]);
      if (requestId !== dashboardRequestIdRef.current || controller.signal.aborted) {
        return null;
      }
      setSummary(sumData);
      setCategories(catData);
      setBudgets(budgetData);
      setTrends(trendData);
      setRecurringRules(Array.isArray(recData) ? recData : []);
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
  }, [budgetMonthYear, trendMonths, startDate, endDate]);

  // Load transactions based on provided filters
  const loadTransactions = useCallback(async ({
    search: query,
    type,
    category,
    startDate: sDate = '',
    endDate: eDate = '',
    offset: pageOffset = 0,
    signal: externalSignal,
  }) => {
    if (txAbortRef.current) {
      txAbortRef.current.abort();
    }
    const controller = new AbortController();
    txAbortRef.current = controller;
    const requestId = ++txRequestIdRef.current;
    setIsFetchingTransactions(true);

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const data = await fetchTransactionsPaginated({
        search: query,
        type,
        category,
        startDate: sDate,
        endDate: eDate,
        limit: PAGE_SIZE,
        offset: pageOffset,
        signal: controller.signal,
      });
      if (requestId !== txRequestIdRef.current || controller.signal.aborted) {
        return null;
      }
      const items = data.items || [];
      const total = data.total || 0;
      if (items.length === 0 && total > 0 && pageOffset > 0) {
        const fallbackOffset = Math.max(0, Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE);
        if (fallbackOffset !== pageOffset) {
          setTotalTransactions(total);
          setHasMore(false);
          setOffset(fallbackOffset);
          return null;
        }
      }
      setTransactions(items);
      setTotalTransactions(total);
      setHasMore(Boolean(data.has_more));
      setLoadedOffset(pageOffset);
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
        setIsFetchingTransactions(false);
        setInitialTxLoading(false);
      }
    }
  }, []);

  // Debounce search input before triggering transaction queries
  useEffect(() => {
    if (search === debouncedSearch) return undefined;
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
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

  // Load transactions on mount and whenever active filters or pagination change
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
      startDate: appliedStartDate,
      endDate: appliedEndDate,
      offset,
      signal: effectController.signal,
    });
    return () => {
      effectController.abort();
    };
  }, [debouncedSearch, selectedType, selectedCategory, appliedStartDate, appliedEndDate, offset, loadTransactions]);

  // Refresh handler
  const handleRefresh = async () => {
    const refreshId = ++refreshIdRef.current;
    setIsRefreshing(true);
    if (search !== debouncedSearch) {
      skipNextTxEffectRef.current = true;
      setDebouncedSearch(search);
    }
    try {
      const [dashboardOk, transactionsOk] = await Promise.all([
        loadDashboardData(),
        loadTransactions({
          search,
          type: selectedType,
          category: selectedCategory,
          startDate: appliedStartDate,
          endDate: appliedEndDate,
          offset,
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
      } else {
        await createTransaction(formData);
      }

      const txMonthYear = formData.date ? formData.date.slice(0, 7) : budgetMonthYear;
      const [, , monthBudgets] = await Promise.all([
        loadDashboardData(),
        loadTransactions({
          search: debouncedSearch,
          type: selectedType,
          category: selectedCategory,
          startDate: appliedStartDate,
          endDate: appliedEndDate,
          offset,
        }),
        formData.type === 'expense' ? fetchBudgets({ monthYear: txMonthYear }) : Promise.resolve([]),
      ]);

      const matchedBudget =
        formData.type === 'expense'
          ? monthBudgets.find(
              (b) => b.category.toLowerCase() === formData.category.trim().toLowerCase()
            )
          : null;

      if (matchedBudget && matchedBudget.utilization_percentage >= 100) {
        showToast(
          `Budget exceeded for ${matchedBudget.category} (${matchedBudget.utilization_percentage}% used: ${formatCurrency(matchedBudget.spent)} / ${formatCurrency(matchedBudget.monthly_limit)})`,
          'error'
        );
      } else if (matchedBudget && matchedBudget.utilization_percentage >= 80) {
        showToast(
          `Budget alert: ${matchedBudget.category} reached ${matchedBudget.utilization_percentage}% of ${formatCurrency(matchedBudget.monthly_limit)} cap`,
          'warning'
        );
      } else {
        showToast(
          editingTransaction ? 'Transaction updated successfully' : 'Transaction added successfully',
          'success'
        );
      }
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
      const shouldStepBackPage = transactions.length === 1 && offset > 0;
      const targetOffset = shouldStepBackPage ? Math.max(0, offset - PAGE_SIZE) : offset;
      if (shouldStepBackPage) {
        skipNextTxEffectRef.current = true;
        setOffset(targetOffset);
      }
      await Promise.all([
        loadDashboardData(),
        loadTransactions({
          search: debouncedSearch,
          type: selectedType,
          category: selectedCategory,
          startDate: appliedStartDate,
          endDate: appliedEndDate,
          offset: targetOffset,
        }),
      ]);
    } catch (err) {
      showToast(err.message || 'Failed to delete transaction', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Update date filters only applying valid ranges to API requests and summary context
  const handleStartDateChange = (rawValue) => {
    const nextStart = typeof rawValue === 'string' ? rawValue.trim() : '';
    setStartDate(nextStart);
    if (!getDateRangeError(nextStart, endDate)) {
      setAppliedStartDate(nextStart);
      setAppliedEndDate(endDate);
      setOffset(0);
    }
  };

  const handleEndDateChange = (rawValue) => {
    const nextEnd = typeof rawValue === 'string' ? rawValue.trim() : '';
    setEndDate(nextEnd);
    if (!getDateRangeError(startDate, nextEnd)) {
      setAppliedStartDate(startDate);
      setAppliedEndDate(nextEnd);
      setOffset(0);
    }
  };

  // Reset filters
  const handleResetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setSelectedType('all');
    setSelectedCategory('all');
    setStartDate('');
    setEndDate('');
    setAppliedStartDate('');
    setAppliedEndDate('');
    setOffset(0);
  };

  // Save (create/update) monthly budget
  const handleSaveBudget = async (budgetData, editingBudgetId = null) => {
    try {
      if (editingBudgetId) {
        await updateBudget(editingBudgetId, budgetData);
        showToast('Budget updated successfully', 'success');
      } else {
        await createBudget(budgetData);
        showToast('Budget created successfully', 'success');
      }
      const updatedBudgets = await fetchBudgets({ monthYear: budgetData.month_year });
      setBudgets(updatedBudgets);
      setBudgetMonthYear(budgetData.month_year);
    } catch (err) {
      showToast(err.message || 'Failed to save budget', 'error');
      throw err;
    }
  };

  // Delete monthly budget
  const handleDeleteBudget = async (budgetId) => {
    try {
      await deleteBudget(budgetId);
      showToast('Budget deleted successfully', 'success');
      const updatedBudgets = await fetchBudgets({ monthYear: budgetMonthYear });
      setBudgets(updatedBudgets);
    } catch (err) {
      showToast(err.message || 'Failed to delete budget', 'error');
    }
  };

  // Export transactions as CSV or JSON (respecting active filters)
  const handleExport = async (format) => {
    try {
      await downloadTransactionsExport(format, {
        search: debouncedSearch,
        type: selectedType,
        category: selectedCategory,
        startDate,
        endDate,
      });
      showToast(`Exported transactions as ${format.toUpperCase()}`, 'success');
    } catch (err) {
      showToast(err.message || 'Failed to export transactions', 'error');
    }
  };

  // Refresh dashboard after CSV import while preserving active date range and pagination
  const handleImportComplete = async (result) => {
    await Promise.all([
      loadDashboardData(),
      loadTransactions({
        search: debouncedSearch,
        type: selectedType,
        category: selectedCategory,
        startDate: appliedStartDate,
        endDate: appliedEndDate,
        offset,
      }),
    ]);
    showToast(`Imported ${result.imported_count} transaction(s)`, 'success');
  };

  // Recurring transactions handlers
  const handleSaveRecurring = async (data, editingId = null) => {
    try {
      if (editingId) {
        await updateRecurring(editingId, data);
        showToast('Recurring rule updated', 'success');
      } else {
        await createRecurring(data);
        showToast('Recurring rule created', 'success');
      }
      const updated = await fetchRecurring();
      setRecurringRules(updated);
    } catch (err) {
      showToast(err.message || 'Failed to save recurring rule', 'error');
      throw err;
    }
  };

  const handleToggleRecurringActive = async (rule) => {
    try {
      await updateRecurring(rule.id, { is_active: !rule.is_active });
      const updated = await fetchRecurring();
      setRecurringRules(updated);
      showToast(rule.is_active ? 'Recurring rule paused' : 'Recurring rule resumed', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update rule', 'error');
    }
  };

  const handleDeleteRecurring = async (id) => {
    try {
      await deleteRecurring(id);
      const updated = await fetchRecurring();
      setRecurringRules(updated);
      showToast('Recurring rule deleted', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to delete rule', 'error');
    }
  };

  const handleProcessRecurring = async () => {
    try {
      const res = await processRecurring();
      await Promise.all([
        loadDashboardData(),
        loadTransactions({
          search: debouncedSearch,
          type: selectedType,
          category: selectedCategory,
          startDate: appliedStartDate,
          endDate: appliedEndDate,
          offset,
        }),
      ]);
      showToast(
        res.created_transactions > 0
          ? `Processed ${res.created_transactions} due transaction(s)`
          : 'No due recurring transactions right now',
        'success'
      );
    } catch (err) {
      showToast(err.message || 'Failed to process recurring rules', 'error');
    }
  };

  return (
    <div className="app-layout">
      {/* Toast Notification */}
      <Toast toast={toast} onClose={() => setToast(null)} />

      {/* Header */}
      <Header
        onOpenAddModal={handleOpenAddModal}
        onOpenImportModal={() => setIsImportModalOpen(true)}
        onOpenRecurringModal={() => setIsRecurringModalOpen(true)}
        onExport={handleExport}
        onRefresh={handleRefresh}
        isRefreshing={isRefreshing}
        theme={theme}
        onToggleTheme={handleToggleTheme}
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
            startDate={appliedStartDate}
            endDate={appliedEndDate}
          />

          {/* Analytics & Ledger Section */}
          <div className="dashboard-grid">
            {/* Left: Analytics Chart Column with View Tabs */}
            <div className="dashboard-chart-col">
              <div className="chart-view-tabs" role="tablist" aria-label="Analytics view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeChartTab === 'category'}
                  className={`chart-view-tab ${activeChartTab === 'category' ? 'active' : ''}`}
                  onClick={() => setActiveChartTab('category')}
                >
                  Category Breakdown
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeChartTab === 'trends'}
                  className={`chart-view-tab ${activeChartTab === 'trends' ? 'active' : ''}`}
                  onClick={() => setActiveChartTab('trends')}
                >
                  Monthly Cashflow Trends
                </button>
              </div>

              {activeChartTab === 'category' ? (
                <CategoryChart
                  categoryBreakdown={summary?.category_breakdown || []}
                  totalExpenses={summary?.total_expenses || 0}
                  budgets={budgets}
                  budgetMonthYear={budgetMonthYear}
                  onBudgetMonthChange={(month) => setBudgetMonthYear(month)}
                  onOpenBudgetModal={() => setIsBudgetModalOpen(true)}
                  startDate={appliedStartDate}
                  endDate={appliedEndDate}
                />
              ) : (
                <MonthlyTrendChart
                  trends={trends}
                  months={trendMonths}
                  onMonthsChange={(m) => setTrendMonths(m)}
                />
              )}
            </div>

            {/* Right: Transactions Ledger & Filter Toolbar */}
            <div className="dashboard-ledger-col">
              <FilterBar
                search={search}
                setSearch={(val) => {
                  setSearch(val);
                  setOffset(0);
                }}
                selectedType={selectedType}
                setSelectedType={(val) => {
                  setSelectedType(val);
                  setOffset(0);
                }}
                selectedCategory={selectedCategory}
                setSelectedCategory={(val) => {
                  setSelectedCategory(val);
                  setOffset(0);
                }}
                startDate={startDate}
                setStartDate={handleStartDateChange}
                endDate={endDate}
                setEndDate={handleEndDateChange}
                dateRangeError={dateRangeError}
                categories={categories}
                onResetFilters={handleResetFilters}
              />

              <TransactionList
                transactions={transactions}
                recurringRules={recurringRules}
                totalCount={totalTransactions}
                pageSize={PAGE_SIZE}
                currentOffset={offset}
                loadedOffset={loadedOffset}
                hasMore={hasMore}
                onPageChange={(nextOffset) => {
                  if (!isFetchingTransactions) {
                    setOffset(nextOffset);
                  }
                }}
                loading={loading}
                isFetching={isFetchingTransactions}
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

      {/* Monthly Budgets Modal */}
      <BudgetModal
        isOpen={isBudgetModalOpen}
        onClose={() => setIsBudgetModalOpen(false)}
        budgets={budgets}
        categories={categories}
        onSaveBudget={handleSaveBudget}
        onDeleteBudget={handleDeleteBudget}
        selectedMonthYear={budgetMonthYear}
        onMonthYearChange={(month) => setBudgetMonthYear(month)}
      />

      {/* CSV Import Modal */}
      <ImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportComplete={handleImportComplete}
      />

      {/* Recurring Transactions Modal */}
      <RecurringModal
        isOpen={isRecurringModalOpen}
        onClose={() => setIsRecurringModalOpen(false)}
        recurringRules={recurringRules}
        categories={categories}
        onSaveRecurring={handleSaveRecurring}
        onToggleActive={handleToggleRecurringActive}
        onDeleteRecurring={handleDeleteRecurring}
        onProcessDue={handleProcessRecurring}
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
