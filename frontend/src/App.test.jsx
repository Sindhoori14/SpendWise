import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import App from './App';
import { formatDate } from './utils/formatters';

let latestTransactionListProps = null;
let latestFilterBarProps = null;

vi.mock('./components/FilterBar', async () => {
  const actual = await vi.importActual('./components/FilterBar');
  const RealFilterBar = actual.default;
  return {
    default: function FilterBarSpy(props) {
      latestFilterBarProps = props;
      return <RealFilterBar {...props} />;
    },
  };
});

vi.mock('./components/TransactionList', async () => {
  const actual = await vi.importActual('./components/TransactionList');
  const RealTransactionList = actual.default;
  return {
    default: function TransactionListSpy(props) {
      latestTransactionListProps = props;
      return <RealTransactionList {...props} />;
    },
  };
});

const MOCK_SUMMARY = {
  total_income: 110000,
  total_expenses: 34720,
  balance: 75280,
  transaction_count: 2,
  income_count: 1,
  expense_count: 1,
  category_breakdown: [
    {
      category: 'Groceries',
      amount: 34720,
      percentage: 100.0,
      count: 1,
      type: 'expense',
    },
  ],
};

const MOCK_CATEGORIES = ['Salary', 'Groceries', 'Food & Dining'];

const MOCK_TRANSACTIONS = [
  {
    id: 1,
    title: 'Monthly Salary',
    amount: 110000,
    type: 'income',
    category: 'Salary',
    date: '2026-10-01',
    description: 'Payroll',
  },
  {
    id: 2,
    title: 'Supermarket Groceries',
    amount: 34720,
    type: 'expense',
    category: 'Groceries',
    date: '2026-10-04',
    description: 'Weekly essentials',
  },
];

function paginatedPayload(items = MOCK_TRANSACTIONS, { total = items.length, limit = 15, offset = 0, hasMore = false } = {}) {
  return {
    items,
    total,
    limit,
    offset,
    has_more: hasMore,
  };
}

function jsonResponse(data, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => data,
  });
}

function defaultDashboardRoute(url) {
  if (url.startsWith('/api/summary')) return jsonResponse(MOCK_SUMMARY);
  if (url.startsWith('/api/categories')) return jsonResponse(MOCK_CATEGORIES);
  if (url.startsWith('/api/budgets')) return jsonResponse([]);
  if (url.startsWith('/api/trends')) return jsonResponse([]);
  if (url.startsWith('/api/recurring')) return jsonResponse([]);
  if (url.startsWith('/api/transactions/paginated')) {
    return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
  }
  return null;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('App fetch lifecycle, pagination state & performance', () => {
  const originalFetch = globalThis.fetch;
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    latestTransactionListProps = null;
    latestFilterBarProps = null;
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    globalThis.fetch = vi.fn((url) => defaultDashboardRoute(url) || jsonResponse({}));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('loads dashboard endpoints and paginated transactions once on initial mount', async () => {
    render(<App />);

    expect(await screen.findByText('₹75,280.00')).toBeInTheDocument();
    expect(screen.getByText('₹1,10,000.00')).toBeInTheDocument();
    expect(screen.getByText('Monthly Salary')).toBeInTheDocument();
    expect(screen.getByText('Supermarket Groceries')).toBeInTheDocument();

    const urls = globalThis.fetch.mock.calls.map((call) => call[0]);
    expect(urls.filter((u) => u === '/api/summary')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/categories')).toHaveLength(1);
    expect(urls.filter((u) => u.startsWith('/api/budgets'))).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/trends?months=6')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/recurring')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/transactions/paginated?limit=15&offset=0')).toHaveLength(1);
    expect(urls).toHaveLength(6);

    expect(latestTransactionListProps.pageSize).toBe(15);
    expect(latestTransactionListProps.currentOffset).toBe(0);
    expect(latestTransactionListProps.loadedOffset).toBe(0);
    expect(latestTransactionListProps.totalCount).toBe(2);
    expect(latestTransactionListProps.hasMore).toBe(false);
    expect(latestTransactionListProps.isFetching).toBe(false);
  });

  it('debounces search input (~250ms) and does not refetch dashboard endpoints or flash KPI skeletons', async () => {
    vi.useFakeTimers();
    render(<App />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
    const callsAfterMount = globalThis.fetch.mock.calls.length;
    expect(callsAfterMount).toBe(6);

    const searchInput = screen.getByPlaceholderText('Search by title, category, notes...');

    // Rapid typing should not immediately fire API calls
    fireEvent.change(searchInput, { target: { value: 'g' } });
    fireEvent.change(searchInput, { target: { value: 'gr' } });
    fireEvent.change(searchInput, { target: { value: 'gro' } });

    expect(globalThis.fetch).toHaveBeenCalledTimes(6);
    expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
    expect(screen.queryByText('₹...,...')).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(6);

    await act(async () => {
      vi.advanceTimersByTime(50);
      await Promise.resolve();
    });

    const urls = globalThis.fetch.mock.calls.map((call) => call[0]);
    expect(urls).toHaveLength(7);
    expect(urls[6]).toBe('/api/transactions/paginated?search=gro&limit=15&offset=0');
    expect(urls.filter((u) => u === '/api/summary')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/categories')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Groceries' } });
    await act(async () => {
      await Promise.resolve();
    });

    const allUrls = globalThis.fetch.mock.calls.map((call) => call[0]);
    expect(allUrls.filter((u) => u === '/api/summary')).toHaveLength(1);
    expect(allUrls.filter((u) => u === '/api/categories')).toHaveLength(1);
    expect(allUrls[allUrls.length - 1]).toBe(
      '/api/transactions/paginated?search=gro&type=expense&category=Groceries&limit=15&offset=0'
    );
    expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
  });

  it('aborts superseded transaction requests and prevents stale out-of-order responses from overwriting newer results', async () => {
    const slowIncomeDeferred = deferred();
    const fastExpenseDeferred = deferred();
    const capturedTxSignals = [];

    globalThis.fetch = vi.fn((url, options) => {
      if (url === '/api/transactions/paginated?limit=15&offset=0') {
        return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
      }
      if (url === '/api/transactions/paginated?type=income&limit=15&offset=0') {
        capturedTxSignals.push(options?.signal);
        return slowIncomeDeferred.promise;
      }
      if (url === '/api/transactions/paginated?type=expense&limit=15&offset=0') {
        capturedTxSignals.push(options?.signal);
        return fastExpenseDeferred.promise;
      }
      return defaultDashboardRoute(url) || jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await screen.findByText('Monthly Salary');

    fireEvent.click(screen.getByRole('button', { name: 'Income' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));

    expect(capturedTxSignals).toHaveLength(2);
    expect(capturedTxSignals[0].aborted).toBe(true);
    expect(capturedTxSignals[1].aborted).toBe(false);

    await act(async () => {
      fastExpenseDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => paginatedPayload([
          {
            id: 20,
            title: 'Latest Expense Result',
            amount: 999,
            type: 'expense',
            category: 'Groceries',
            date: '2026-10-12',
            description: null,
          },
        ]),
      });
    });

    expect(await screen.findByText('Latest Expense Result')).toBeInTheDocument();

    await act(async () => {
      slowIncomeDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => paginatedPayload([
          {
            id: 10,
            title: 'Stale Income Result',
            amount: 50000,
            type: 'income',
            category: 'Salary',
            date: '2026-10-01',
            description: null,
          },
        ]),
      });
    });

    expect(screen.getByText('Latest Expense Result')).toBeInTheDocument();
    expect(screen.queryByText('Stale Income Result')).not.toBeInTheDocument();
    expect(screen.queryByText('Backend Connection Issue')).not.toBeInTheDocument();

    const abortDeferred = deferred();
    globalThis.fetch.mockImplementationOnce(() => abortDeferred.promise);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await act(async () => {
      abortDeferred.reject(new DOMException('The operation was aborted', 'AbortError'));
    });
    expect(screen.queryByText('Backend Connection Issue')).not.toBeInTheDocument();
  });

  it('tracks dashboard and transaction failures independently without one masking the other', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary') return Promise.reject(new Error('Summary offline'));
      return defaultDashboardRoute(url) || jsonResponse({});
    });

    render(<App />);

    expect(await screen.findByText('Backend Connection Issue')).toBeInTheDocument();
    expect(
      screen.getByText(/Unable to connect to SpendWise backend/i)
    ).toBeInTheDocument();
    expect(screen.getByText('Monthly Salary')).toBeInTheDocument();

    globalThis.fetch = vi.fn((url) => {
      if (url.startsWith('/api/transactions/paginated')) {
        return Promise.reject(new Error('Transactions offline'));
      }
      return defaultDashboardRoute(url) || jsonResponse({});
    });

    fireEvent.click(screen.getByRole('button', { name: 'Retry Connection' }));

    await waitFor(() => {
      expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
      expect(
        screen.queryByText(/Unable to connect to SpendWise backend/i)
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/Unable to fetch transactions from server/i)
      ).toBeInTheDocument();
    });

    globalThis.fetch = vi.fn(() => Promise.reject(new Error('All offline')));
    fireEvent.click(screen.getByRole('button', { name: 'Retry Connection' }));

    await waitFor(() => {
      expect(
        screen.getByText(/Unable to connect to SpendWise backend/i)
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Unable to fetch transactions from server/i)
      ).toBeInTheDocument();
    });

    globalThis.fetch = vi.fn((url) => defaultDashboardRoute(url) || jsonResponse({}));
    fireEvent.click(screen.getByRole('button', { name: 'Retry Connection' }));

    await waitFor(() => {
      expect(screen.queryByText('Backend Connection Issue')).not.toBeInTheDocument();
    });

    errorSpy.mockRestore();
  });

  it('shows success toast only when refresh succeeds and error toast when refresh fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<App />);
    await screen.findByText('₹75,280.00');

    fireEvent.click(screen.getByTitle('Refresh data'));
    expect(
      await screen.findByText('Dashboard refreshed successfully')
    ).toBeInTheDocument();

    globalThis.fetch = vi.fn((url) => {
      if (url.startsWith('/api/transactions/paginated')) {
        return Promise.reject(new Error('Timeout'));
      }
      return defaultDashboardRoute(url) || jsonResponse({});
    });

    fireEvent.click(screen.getByTitle('Refresh data'));
    expect(
      await screen.findByText('Failed to refresh dashboard data')
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Dashboard refreshed successfully')
    ).not.toBeInTheDocument();

    errorSpy.mockRestore();
  });

  it('aborts all in-flight dashboard and transaction requests on component unmount', async () => {
    const signals = [];
    globalThis.fetch = vi.fn((_url, options) => {
      if (options?.signal) {
        signals.push(options.signal);
      }
      return new Promise(() => {});
    });

    const { unmount } = render(<App />);
    expect(signals).toHaveLength(6);
    expect(signals.every((s) => s.aborted === false)).toBe(true);

    unmount();
    expect(signals.every((s) => s.aborted === true)).toBe(true);
  });

  it('handles handleRefresh with a pending debounced search without aborting or double-fetching', async () => {
    vi.useFakeTimers();
    const txSignals = [];
    globalThis.fetch = vi.fn((url, options) => {
      if (url.startsWith('/api/transactions/paginated')) {
        txSignals.push({ url, signal: options?.signal });
        return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
      }
      return defaultDashboardRoute(url) || jsonResponse({});
    });

    render(<App />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const searchInput = screen.getByPlaceholderText('Search by title, category, notes...');
    fireEvent.change(searchInput, { target: { value: 'coffee' } });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Refresh data'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const coffeeCalls = txSignals.filter(
      (c) => c.url === '/api/transactions/paginated?search=coffee&limit=15&offset=0'
    );
    expect(coffeeCalls).toHaveLength(1);
    expect(coffeeCalls[0].signal.aborted).toBe(false);
    expect(screen.getByText('Dashboard refreshed successfully')).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });
    expect(
      txSignals.filter(
        (c) => c.url === '/api/transactions/paginated?search=coffee&limit=15&offset=0'
      )
    ).toHaveLength(1);
  });

  it('does not show error toast when an in-flight refresh is aborted by a newer filter change', async () => {
    const refreshTxDeferred = deferred();
    let mountDone = false;

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/transactions/paginated?limit=15&offset=0') {
        if (!mountDone) {
          mountDone = true;
          return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
        }
        return refreshTxDeferred.promise;
      }
      if (url === '/api/transactions/paginated?type=expense&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([MOCK_TRANSACTIONS[1]]));
      }
      return defaultDashboardRoute(url) || jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await screen.findByText('Monthly Salary');

    fireEvent.click(screen.getByTitle('Refresh data'));
    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));

    await act(async () => {
      refreshTxDeferred.reject(new DOMException('Aborted', 'AbortError'));
      await Promise.resolve();
    });

    expect(screen.queryByText('Failed to refresh dashboard data')).not.toBeInTheDocument();
  });

  it('handles page navigation, refreshes current page, and resets offset to 0 when filters change', async () => {
    vi.useFakeTimers();

    const page1Item = {
      id: 101,
      title: 'Page One Salary',
      amount: 85000,
      type: 'income',
      category: 'Salary',
      date: '2026-10-15',
      description: null,
    };
    const page2Item = {
      id: 50,
      title: 'Page Two Groceries',
      amount: 1200,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-01',
      description: null,
    };

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/transactions/paginated?limit=15&offset=0') {
        return jsonResponse(paginatedPayload([page1Item], { total: 16, limit: 15, offset: 0, hasMore: true }));
      }
      if (url === '/api/transactions/paginated?limit=15&offset=15') {
        return jsonResponse(paginatedPayload([page2Item], { total: 16, limit: 15, offset: 15, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?type=expense&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([page2Item], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?search=salary&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([page1Item], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      return defaultDashboardRoute(url) || jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Page One Salary')).toBeInTheDocument();
    expect(latestTransactionListProps.totalCount).toBe(16);
    expect(latestTransactionListProps.hasMore).toBe(true);
    expect(latestTransactionListProps.currentOffset).toBe(0);

    // Navigate to page 2
    await act(async () => {
      latestTransactionListProps.onPageChange(15);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Page Two Groceries')).toBeInTheDocument();
    expect(latestTransactionListProps.currentOffset).toBe(15);
    expect(latestTransactionListProps.hasMore).toBe(false);

    // Refresh while on page 2 preserves offset=15
    await act(async () => {
      fireEvent.click(screen.getByTitle('Refresh data'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const txUrlsAfterRefresh = globalThis.fetch.mock.calls
      .map((c) => c[0])
      .filter((u) => u.startsWith('/api/transactions/paginated'));
    expect(txUrlsAfterRefresh[txUrlsAfterRefresh.length - 1]).toBe(
      '/api/transactions/paginated?limit=15&offset=15'
    );

    // Changing type filter resets offset to 0 in a single request (no offset=15 expense request)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestTransactionListProps.currentOffset).toBe(0);
    expect(
      globalThis.fetch.mock.calls.some(
        (c) => c[0] === '/api/transactions/paginated?type=expense&limit=15&offset=15'
      )
    ).toBe(false);

    // Go back to All, navigate to page 2, then type search to verify debounced search resets offset to 0
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      latestTransactionListProps.onPageChange(15);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestTransactionListProps.currentOffset).toBe(15);

    const searchInput = screen.getByPlaceholderText('Search by title, category, notes...');
    fireEvent.change(searchInput, { target: { value: 'salary' } });
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(latestTransactionListProps.currentOffset).toBe(0);
    expect(
      globalThis.fetch.mock.calls.some(
        (c) => c[0] === '/api/transactions/paginated?search=salary&limit=15&offset=15'
      )
    ).toBe(false);
    expect(screen.getByText('Page One Salary')).toBeInTheDocument();

    // Reset clears filters and keeps offset=0
    fireEvent.click(screen.getByTitle('Reset filters'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestTransactionListProps.currentOffset).toBe(0);
  });

  it('moves to the previous valid page when deleting the only transaction on a later page', async () => {
    let deleted = false;
    const page1Tx = {
      id: 101,
      title: 'Page 1 Item',
      amount: 500,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-15',
      description: null,
    };
    const page2OnlyTx = {
      id: 102,
      title: 'Sole Page 2 Item',
      amount: 300,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-01',
      description: null,
    };

    globalThis.fetch = vi.fn((url, options) => {
      if (url === '/api/transactions/102' && options?.method === 'DELETE') {
        deleted = true;
        return jsonResponse({ message: 'Transaction deleted successfully', id: 102 });
      }
      if (url === '/api/transactions/paginated?limit=15&offset=0') {
        return jsonResponse(
          paginatedPayload([page1Tx], {
            total: deleted ? 15 : 16,
            limit: 15,
            offset: 0,
            hasMore: !deleted,
          })
        );
      }
      if (url === '/api/transactions/paginated?limit=15&offset=15') {
        return jsonResponse(
          paginatedPayload(deleted ? [] : [page2OnlyTx], {
            total: deleted ? 15 : 16,
            limit: 15,
            offset: 15,
            hasMore: false,
          })
        );
      }
      return defaultDashboardRoute(url) || jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await screen.findByText('Page 1 Item');

    // Move to page 2 where only 1 record exists
    await act(async () => {
      latestTransactionListProps.onPageChange(15);
    });
    expect(await screen.findByText('Sole Page 2 Item')).toBeInTheDocument();
    expect(latestTransactionListProps.currentOffset).toBe(15);

    // Delete the sole record on page 2
    fireEvent.click(screen.getByRole('button', { name: 'Delete Sole Page 2 Item' }));
    fireEvent.click(screen.getByRole('button', { name: /Delete Permanently/i }));

    expect(await screen.findByText('Page 1 Item')).toBeInTheDocument();
    expect(latestTransactionListProps.currentOffset).toBe(0);
    expect(latestTransactionListProps.loadedOffset).toBe(0);
    expect(latestTransactionListProps.totalCount).toBe(15);
    expect(latestTransactionListProps.hasMore).toBe(false);
    expect(screen.getByText('Transaction deleted successfully')).toBeInTheDocument();
  });

  it('recovers cleanly to previous valid page if an out-of-range page unexpectedly returns empty items while total > 0', async () => {
    let page1Calls = 0;
    let page2Attempt = 0;
    const page1Tx = {
      id: 201,
      title: 'Recovered Page 1 Item',
      amount: 750,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-14',
      description: null,
    };

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/transactions/paginated?limit=15&offset=0') {
        page1Calls += 1;
        return jsonResponse(
          paginatedPayload([page1Tx], {
            total: page1Calls === 1 ? 16 : 15,
            limit: 15,
            offset: 0,
            hasMore: page1Calls === 1,
          })
        );
      }
      if (url === '/api/transactions/paginated?limit=15&offset=15') {
        page2Attempt += 1;
        return jsonResponse(paginatedPayload([], { total: 15, limit: 15, offset: 15, hasMore: false }));
      }
      return defaultDashboardRoute(url) || jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await screen.findByText('Recovered Page 1 Item');

    await act(async () => {
      latestTransactionListProps.onPageChange(15);
    });

    await waitFor(() => {
      expect(page2Attempt).toBe(1);
      expect(latestTransactionListProps.currentOffset).toBe(0);
      expect(latestTransactionListProps.loadedOffset).toBe(0);
      expect(latestTransactionListProps.totalCount).toBe(15);
      expect(screen.getByText('Recovered Page 1 Item')).toBeInTheDocument();
    });
  });

  it('synchronizes valid date ranges, forwards applied dates to SummaryCards and CategoryChart, resets offset, and supports combined filters', async () => {
    const octSummary = {
      total_income: 85000,
      total_expenses: 22000,
      balance: 63000,
      transaction_count: 2,
      income_count: 1,
      expense_count: 1,
      category_breakdown: [
        { category: 'Groceries', amount: 22000, percentage: 100.0, count: 1, type: 'expense' },
      ],
    };
    const emptySummary = {
      total_income: 0,
      total_expenses: 0,
      balance: 0,
      transaction_count: 0,
      income_count: 0,
      expense_count: 0,
      category_breakdown: [],
    };
    const octTx = {
      id: 401,
      title: 'October Rent',
      amount: 22000,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-05',
      description: null,
    };

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary?start_date=2026-10-01') return jsonResponse(octSummary);
      if (url === '/api/summary?start_date=2026-10-01&end_date=2026-10-31') return jsonResponse(octSummary);
      if (url === '/api/summary?start_date=2027-01-01&end_date=2027-01-31') return jsonResponse(emptySummary);
      if (url === '/api/transactions/paginated?limit=15&offset=0') {
        return jsonResponse(paginatedPayload([MOCK_TRANSACTIONS[0]], { total: 16, limit: 15, offset: 0, hasMore: true }));
      }
      if (url === '/api/transactions/paginated?limit=15&offset=15') {
        return jsonResponse(paginatedPayload([MOCK_TRANSACTIONS[1]], { total: 16, limit: 15, offset: 15, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?start_date=2026-10-01&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([octTx], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?start_date=2026-10-01&end_date=2026-10-31&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([octTx], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?type=expense&start_date=2026-10-01&end_date=2026-10-31&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([octTx], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?start_date=2027-01-01&end_date=2027-01-31&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([], { total: 0, limit: 15, offset: 0, hasMore: false }));
      }
      return defaultDashboardRoute(url) || jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await screen.findByText('Monthly Salary');
    expect(screen.getByText('All-time inflow')).toBeInTheDocument();
    expect(screen.getByText('Breakdown of total expense distribution')).toBeInTheDocument();

    // Move to page 2 first, then apply startDate -> resets offset to 0 without wasted offset=15 request
    await act(async () => {
      latestTransactionListProps.onPageChange(15);
    });
    expect(await screen.findByText('Supermarket Groceries')).toBeInTheDocument();
    expect(latestTransactionListProps.currentOffset).toBe(15);

    await act(async () => {
      latestFilterBarProps.setStartDate('2026-10-01');
    });

    expect(await screen.findByText('October Rent')).toBeInTheDocument();
    expect(screen.getByText('₹63,000.00')).toBeInTheDocument();
    expect(latestTransactionListProps.currentOffset).toBe(0);
    expect(
      globalThis.fetch.mock.calls.some(
        (c) => c[0] === '/api/transactions/paginated?start_date=2026-10-01&limit=15&offset=15'
      )
    ).toBe(false);

    const oct1 = formatDate('2026-10-01');
    const oct31 = formatDate('2026-10-31');
    expect(screen.getByText(`Inflow (From ${oct1})`)).toBeInTheDocument();
    expect(screen.getByText(`Outflow (From ${oct1})`)).toBeInTheDocument();
    expect(screen.getByText(`Expense distribution (From ${oct1})`)).toBeInTheDocument();

    // Apply endDate -> SummaryCards & CategoryChart reflect full closed range
    await act(async () => {
      latestFilterBarProps.setEndDate('2026-10-31');
    });
    await waitFor(() => {
      expect(screen.getByText(`Inflow (${oct1} – ${oct31})`)).toBeInTheDocument();
      expect(screen.getByText(`Outflow (${oct1} – ${oct31})`)).toBeInTheDocument();
      expect(screen.getByText(`Expense distribution (${oct1} – ${oct31})`)).toBeInTheDocument();
    });

    const summaryCallsBeforeType = globalThis.fetch.mock.calls.filter((c) =>
      c[0].startsWith('/api/summary')
    ).length;

    // Type filter updates paginated transactions only (must not refetch summary)
    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));
    await waitFor(() => {
      expect(
        globalThis.fetch.mock.calls.some(
          (c) =>
            c[0] ===
            '/api/transactions/paginated?type=expense&start_date=2026-10-01&end_date=2026-10-31&limit=15&offset=0'
        )
      ).toBe(true);
    });
    expect(
      globalThis.fetch.mock.calls.filter((c) => c[0].startsWith('/api/summary'))
    ).toHaveLength(summaryCallsBeforeType);

    // Check empty non-matching date range
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await act(async () => {
      latestFilterBarProps.setEndDate('2027-01-31');
    });
    await act(async () => {
      latestFilterBarProps.setStartDate('2027-01-01');
    });

    expect(await screen.findByText('No transactions found')).toBeInTheDocument();
    expect(screen.getByText('No expense data available')).toBeInTheDocument();
    expect(screen.getAllByText('₹0.00')).toHaveLength(3);
  });

  it('rejects invalid calendar dates and inverted ranges without calling API and preserves last valid data and period labels until fixed or reset', async () => {
    const octSummary = {
      total_income: 50000,
      total_expenses: 10000,
      balance: 40000,
      transaction_count: 1,
      income_count: 1,
      expense_count: 0,
      category_breakdown: [],
    };
    const octTx = {
      id: 410,
      title: 'Valid Period Tx',
      amount: 50000,
      type: 'income',
      category: 'Salary',
      date: '2026-10-10',
      description: null,
    };

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary?start_date=2026-10-01&end_date=2026-10-15') {
        return jsonResponse(octSummary);
      }
      if (url === '/api/summary?start_date=2026-10-05&end_date=2026-10-15') {
        return jsonResponse(octSummary);
      }
      if (url === '/api/transactions/paginated?start_date=2026-10-01&end_date=2026-10-15&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([octTx], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?start_date=2026-10-05&end_date=2026-10-15&limit=15&offset=0') {
        return jsonResponse(paginatedPayload([octTx], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      return defaultDashboardRoute(url) || jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await screen.findByText('Monthly Salary');

    // Establish valid date window first
    await act(async () => {
      latestFilterBarProps.setEndDate('2026-10-15');
    });
    await act(async () => {
      latestFilterBarProps.setStartDate('2026-10-01');
    });
    expect(await screen.findByText('Valid Period Tx')).toBeInTheDocument();
    expect(screen.getByText('₹40,000.00')).toBeInTheDocument();

    const oct1 = formatDate('2026-10-01');
    const oct15 = formatDate('2026-10-15');
    expect(screen.getByText(`Inflow (${oct1} – ${oct15})`)).toBeInTheDocument();
    expect(screen.getByText(`Expense distribution (${oct1} – ${oct15})`)).toBeInTheDocument();

    const callsAfterValidRange = globalThis.fetch.mock.calls.length;

    // Non-existent calendar dates (2026-02-30, non-leap 2026-02-29) and bad format (15-10-2026)
    // set validation error, make zero API requests, and preserve last valid data + period labels
    for (const invalidDate of ['2026-02-30', '2026-02-29', '15-10-2026']) {
      await act(async () => {
        latestFilterBarProps.setStartDate(invalidDate);
      });
      expect(screen.getByRole('alert')).toHaveTextContent('Start date must be a valid YYYY-MM-DD date.');
      expect(globalThis.fetch).toHaveBeenCalledTimes(callsAfterValidRange);
      expect(screen.getByText('Valid Period Tx')).toBeInTheDocument();
      expect(screen.getByText('₹40,000.00')).toBeInTheDocument();
      expect(screen.getByText(`Inflow (${oct1} – ${oct15})`)).toBeInTheDocument();
      expect(screen.getByText(`Expense distribution (${oct1} – ${oct15})`)).toBeInTheDocument();
      expect(screen.queryByText('Backend Connection Issue')).not.toBeInTheDocument();
    }

    // Valid leap-day start + end dates update cleanly without error
    await act(async () => {
      latestFilterBarProps.setStartDate('2024-02-29');
    });
    await act(async () => {
      latestFilterBarProps.setEndDate('2024-02-29');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    const callsAfterLeapDay = globalThis.fetch.mock.calls.length;
    await act(async () => {
      latestFilterBarProps.setEndDate('2024-13-01');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('End date must be a valid YYYY-MM-DD date.');
    expect(globalThis.fetch).toHaveBeenCalledTimes(callsAfterLeapDay);

    // Re-establish 2026-10-01 .. 2026-10-15 and test inverted range (2026-10-20 > 2026-10-15)
    await act(async () => {
      latestFilterBarProps.setEndDate('2026-10-15');
    });
    await act(async () => {
      latestFilterBarProps.setStartDate('2026-10-01');
    });
    const callsBeforeInverted = globalThis.fetch.mock.calls.length;

    // Inverted range (2026-10-20 > 2026-10-15) sets ordering error and makes zero API requests
    await act(async () => {
      latestFilterBarProps.setStartDate('2026-10-20');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Start date cannot be later than end date.');
    expect(globalThis.fetch).toHaveBeenCalledTimes(callsBeforeInverted);
    expect(screen.getByText('Valid Period Tx')).toBeInTheDocument();
    expect(screen.getByText(`Inflow (${oct1} – ${oct15})`)).toBeInTheDocument();

    // Reset clears dates + validation error and restores unfiltered all-time data and labels
    await act(async () => {
      latestFilterBarProps.onResetFilters();
    });
    expect(await screen.findByText('Monthly Salary')).toBeInTheDocument();
    expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
    expect(screen.getByText('All-time inflow')).toBeInTheDocument();
    expect(screen.getByText('Breakdown of total expense distribution')).toBeInTheDocument();
    expect(latestFilterBarProps.startDate).toBe('');
    expect(latestFilterBarProps.endDate).toBe('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('aborts superseded summary requests and preserves active date range across refresh, create, and delete', async () => {
    const slowSummaryDeferred = deferred();
    const fastSummaryDeferred = deferred();
    const capturedSummarySignals = [];

    const octTx = {
      id: 501,
      title: 'Oct Active Expense',
      amount: 2000,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-12',
      description: null,
    };

    globalThis.fetch = vi.fn((url, options) => {
      if (url === '/api/summary?start_date=2026-10-01') {
        capturedSummarySignals.push(options?.signal);
        return slowSummaryDeferred.promise;
      }
      if (url === '/api/summary?start_date=2026-10-10') {
        capturedSummarySignals.push(options?.signal);
        return fastSummaryDeferred.promise;
      }
      if (url === '/api/transactions' && options?.method === 'POST') {
        return jsonResponse({ id: 502, title: 'Created In Range', amount: 500, type: 'expense', category: 'Groceries', date: '2026-10-13' }, 201);
      }
      if (url === '/api/transactions/501' && options?.method === 'DELETE') {
        return jsonResponse({ message: 'Transaction deleted successfully', id: 501 });
      }
      if (url.startsWith('/api/transactions/paginated')) {
        return jsonResponse(paginatedPayload([octTx], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      return defaultDashboardRoute(url) || jsonResponse({});
    });

    render(<App />);
    await screen.findByText('Oct Active Expense');

    // Trigger slow summary request, then immediately supersede with a newer startDate
    await act(async () => {
      latestFilterBarProps.setStartDate('2026-10-01');
    });
    await act(async () => {
      latestFilterBarProps.setStartDate('2026-10-10');
    });

    expect(capturedSummarySignals).toHaveLength(2);
    expect(capturedSummarySignals[0].aborted).toBe(true);
    expect(capturedSummarySignals[1].aborted).toBe(false);

    await act(async () => {
      fastSummaryDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          total_income: 30000,
          total_expenses: 2000,
          balance: 28000,
          transaction_count: 1,
          income_count: 0,
          expense_count: 1,
          category_breakdown: [],
        }),
      });
    });
    expect(await screen.findByText('₹28,000.00')).toBeInTheDocument();

    // Late stale summary response must not overwrite ₹28,000.00
    await act(async () => {
      slowSummaryDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          total_income: 99999,
          total_expenses: 0,
          balance: 99999,
          transaction_count: 1,
          income_count: 1,
          expense_count: 0,
          category_breakdown: [],
        }),
      });
    });
    expect(screen.getByText('₹28,000.00')).toBeInTheDocument();
    expect(screen.queryByText('₹99,999.00')).not.toBeInTheDocument();

    // Refresh, Create, and Delete preserve start_date=2026-10-10
    globalThis.fetch.mockImplementation((url, options) => {
      if (url.startsWith('/api/summary')) {
        return jsonResponse({
          total_income: 30000,
          total_expenses: 2000,
          balance: 28000,
          transaction_count: 1,
          income_count: 0,
          expense_count: 1,
          category_breakdown: [],
        });
      }
      if (url === '/api/transactions' && options?.method === 'POST') {
        return jsonResponse({ id: 502, title: 'Created In Range', amount: 500, type: 'expense', category: 'Groceries', date: '2026-10-13' }, 201);
      }
      if (url === '/api/transactions/501' && options?.method === 'DELETE') {
        return jsonResponse({ message: 'Transaction deleted successfully', id: 501 });
      }
      if (url.startsWith('/api/transactions/paginated')) {
        return jsonResponse(paginatedPayload([octTx], { total: 1, limit: 15, offset: 0, hasMore: false }));
      }
      return defaultDashboardRoute(url) || jsonResponse({});
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Refresh data'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(globalThis.fetch.mock.calls.some((c) => c[0] === '/api/summary?start_date=2026-10-10')).toBe(true);
    expect(
      globalThis.fetch.mock.calls.some(
        (c) => c[0] === '/api/transactions/paginated?start_date=2026-10-10&limit=15&offset=0'
      )
    ).toBe(true);

    // Create transaction preserves start_date=2026-10-10 during post-save refresh
    const callsBeforeCreate = globalThis.fetch.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Add Transaction' }));
    const modal = within(document.querySelector('.modal-window'));
    fireEvent.change(modal.getByLabelText(/Title/i), { target: { value: 'Created In Range' } });
    fireEvent.change(modal.getByLabelText(/Amount/i), { target: { value: '500' } });
    fireEvent.change(modal.getByLabelText(/Date/i), { target: { value: '2026-10-13' } });
    fireEvent.click(modal.getByRole('button', { name: /Save Transaction/i }));

    await waitFor(() => {
      const postCreateUrls = globalThis.fetch.mock.calls.slice(callsBeforeCreate).map((c) => c[0]);
      expect(postCreateUrls).toContain('/api/summary?start_date=2026-10-10');
      expect(postCreateUrls).toContain('/api/transactions/paginated?start_date=2026-10-10&limit=15&offset=0');
    });

    // Delete transaction preserves start_date=2026-10-10 during post-delete refresh
    const callsBeforeDelete = globalThis.fetch.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Delete Oct Active Expense' }));
    fireEvent.click(screen.getByRole('button', { name: /Delete Permanently/i }));

    await waitFor(() => {
      const postDeleteUrls = globalThis.fetch.mock.calls.slice(callsBeforeDelete).map((c) => c[0]);
      expect(postDeleteUrls).toContain('/api/summary?start_date=2026-10-10');
      expect(postDeleteUrls).toContain('/api/transactions/paginated?start_date=2026-10-10&limit=15&offset=0');
    });
  });

  it('preserves active date filters and pagination offset when CSV import completes', async () => {
    const page2Tx = {
      id: 602,
      title: 'Page 2 Filtered Expense',
      amount: 900,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-12',
      description: null,
    };

    globalThis.fetch = vi.fn((url, options) => {
      if (url === '/api/transactions/import' && options?.method === 'POST') {
        return jsonResponse({ imported_count: 3, skipped_count: 0, errors: [] });
      }
      if (url.startsWith('/api/transactions/paginated')) {
        if (url.includes('offset=15')) {
          return jsonResponse(paginatedPayload([page2Tx], { total: 20, limit: 15, offset: 15, hasMore: false }));
        }
        return jsonResponse(paginatedPayload([MOCK_TRANSACTIONS[1]], { total: 18, limit: 15, offset: 0, hasMore: true }));
      }
      return defaultDashboardRoute(url) || jsonResponse({});
    });

    render(<App />);
    await screen.findByText('Supermarket Groceries');

    // Apply active date range and navigate to page 2 (offset=15)
    await act(async () => {
      latestFilterBarProps.setStartDate('2026-10-01');
    });
    await act(async () => {
      latestFilterBarProps.setEndDate('2026-10-31');
    });
    await act(async () => {
      latestTransactionListProps.onPageChange(15);
    });

    expect(await screen.findByText('Page 2 Filtered Expense')).toBeInTheDocument();
    expect(latestTransactionListProps.currentOffset).toBe(15);

    const callsBeforeImport = globalThis.fetch.mock.calls.length;

    // Open Import modal, choose CSV file, and submit
    fireEvent.click(screen.getByTitle('Import transactions from CSV'));
    const fileInput = document.getElementById('csv-file-input');
    const csvFile = new File(['title,amount,type,category,date\nMilk,50,expense,Groceries,2026-10-12'], 'tx.csv', {
      type: 'text/csv',
    });
    fireEvent.change(fileInput, { target: { files: [csvFile] } });
    fireEvent.click(screen.getByRole('button', { name: /Upload & Import/i }));

    await waitFor(() => {
      const postImportUrls = globalThis.fetch.mock.calls.slice(callsBeforeImport).map((c) => c[0]);
      expect(postImportUrls).toContain('/api/transactions/import');
      expect(postImportUrls).toContain('/api/summary?start_date=2026-10-01&end_date=2026-10-31');
      expect(postImportUrls).toContain(
        '/api/transactions/paginated?start_date=2026-10-01&end_date=2026-10-31&limit=15&offset=15'
      );
    });

    expect(await screen.findByText('Imported 3 transaction(s)')).toBeInTheDocument();
    expect(latestFilterBarProps.startDate).toBe('2026-10-01');
    expect(latestFilterBarProps.endDate).toBe('2026-10-31');
    expect(latestTransactionListProps.currentOffset).toBe(15);
  });

  it('supports clicking rendered Previous/Next pagination controls with loading guards and filtered counts', async () => {
    const page2Deferred = deferred();
    const page1Tx = {
      id: 301,
      title: 'UI Page 1 Tx',
      amount: 1000,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-15',
      description: null,
    };
    const page2Tx = {
      id: 302,
      title: 'UI Page 2 Tx',
      amount: 400,
      type: 'expense',
      category: 'Groceries',
      date: '2026-10-01',
      description: null,
    };

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/transactions/paginated?limit=15&offset=0') {
        return jsonResponse(
          paginatedPayload([page1Tx], { total: 16, limit: 15, offset: 0, hasMore: true })
        );
      }
      if (url === '/api/transactions/paginated?limit=15&offset=15') {
        return page2Deferred.promise;
      }
      if (url === '/api/transactions/paginated?type=expense&limit=15&offset=0') {
        return jsonResponse(
          paginatedPayload([page2Tx], { total: 1, limit: 15, offset: 0, hasMore: false })
        );
      }
      return defaultDashboardRoute(url) || jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    expect(await screen.findByText('UI Page 1 Tx')).toBeInTheDocument();
    expect(screen.getByText('Showing 1–1 of 16 records')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    const prevButton = screen.getByRole('button', { name: 'Previous' });
    const nextButton = screen.getByRole('button', { name: 'Next' });
    expect(prevButton).toBeDisabled();
    expect(nextButton).toBeEnabled();

    // Clicking Next puts buttons into loading-disabled state until fetch settles
    // and keeps visible range accurate to currently rendered page 1 rows
    fireEvent.click(nextButton);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
      expect(screen.getByText('Loading page...')).toBeInTheDocument();
      expect(screen.getByText('Showing 1–1 of 16 records')).toBeInTheDocument();
      expect(screen.queryByText('Showing 16–16 of 16 records')).not.toBeInTheDocument();
      expect(document.querySelector('.table-card')).toHaveAttribute('aria-busy', 'true');
    });

    // Clicking again while request is in flight does not issue duplicate page requests
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(
      globalThis.fetch.mock.calls.filter(
        (c) => c[0] === '/api/transactions/paginated?limit=15&offset=15'
      )
    ).toHaveLength(1);

    await act(async () => {
      page2Deferred.resolve({
        ok: true,
        status: 200,
        json: async () =>
          paginatedPayload([page2Tx], { total: 16, limit: 15, offset: 15, hasMore: false }),
      });
    });

    expect(await screen.findByText('UI Page 2 Tx')).toBeInTheDocument();
    expect(screen.getByText('Showing 16–16 of 16 records')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    // Filtering to single-page results updates count cleanly and hides pagination nav
    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));
    expect(await screen.findByText('Showing 1–1 of 1 record')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Transactions pagination' })).not.toBeInTheDocument();
  });
});
