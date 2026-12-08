import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import App from './App';

let latestTransactionListProps = null;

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

function paginatedPayload(items = MOCK_TRANSACTIONS, { total = items.length, limit = 50, offset = 0, hasMore = false } = {}) {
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
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/summary')) return jsonResponse(MOCK_SUMMARY);
      if (url.includes('/api/categories')) return jsonResponse(MOCK_CATEGORIES);
      if (url.includes('/api/transactions/paginated')) {
        return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
      }
      return jsonResponse({});
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('loads dashboard summary, categories, and paginated transactions once on initial mount', async () => {
    render(<App />);

    expect(await screen.findByText('₹75,280.00')).toBeInTheDocument();
    expect(screen.getByText('₹1,10,000.00')).toBeInTheDocument();
    expect(screen.getByText('Monthly Salary')).toBeInTheDocument();
    expect(screen.getByText('Supermarket Groceries')).toBeInTheDocument();

    const urls = globalThis.fetch.mock.calls.map((call) => call[0]);
    expect(urls.filter((u) => u === '/api/summary')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/categories')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/transactions/paginated?limit=50&offset=0')).toHaveLength(1);

    expect(latestTransactionListProps.limit).toBe(50);
    expect(latestTransactionListProps.offset).toBe(0);
    expect(latestTransactionListProps.total).toBe(2);
    expect(latestTransactionListProps.hasMore).toBe(false);
    expect(latestTransactionListProps.isFetching).toBe(false);
  });

  it('debounces search input (~250ms) and does not refetch summary or categories or flash KPI skeletons', async () => {
    vi.useFakeTimers();
    render(<App />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
    const callsAfterMount = globalThis.fetch.mock.calls.length;
    expect(callsAfterMount).toBe(3);

    const searchInput = screen.getByPlaceholderText('Search by title, category, notes...');

    // Rapid typing should not immediately fire API calls
    fireEvent.change(searchInput, { target: { value: 'g' } });
    fireEvent.change(searchInput, { target: { value: 'gr' } });
    fireEvent.change(searchInput, { target: { value: 'gro' } });

    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
    expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
    expect(screen.queryByText('₹...,...')).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);

    await act(async () => {
      vi.advanceTimersByTime(50);
      await Promise.resolve();
    });

    const urls = globalThis.fetch.mock.calls.map((call) => call[0]);
    expect(urls).toHaveLength(4);
    expect(urls[3]).toBe('/api/transactions/paginated?search=gro&limit=50&offset=0');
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
      '/api/transactions/paginated?search=gro&type=expense&category=Groceries&limit=50&offset=0'
    );
    expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
  });

  it('aborts superseded transaction requests and prevents stale out-of-order responses from overwriting newer results', async () => {
    const slowIncomeDeferred = deferred();
    const fastExpenseDeferred = deferred();
    const capturedTxSignals = [];

    globalThis.fetch = vi.fn((url, options) => {
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url === '/api/transactions/paginated?limit=50&offset=0') {
        return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
      }
      if (url === '/api/transactions/paginated?type=income&limit=50&offset=0') {
        capturedTxSignals.push(options?.signal);
        return slowIncomeDeferred.promise;
      }
      if (url === '/api/transactions/paginated?type=expense&limit=50&offset=0') {
        capturedTxSignals.push(options?.signal);
        return fastExpenseDeferred.promise;
      }
      return jsonResponse(paginatedPayload([]));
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
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url.startsWith('/api/transactions/paginated')) {
        return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
      }
      return jsonResponse({});
    });

    render(<App />);

    expect(await screen.findByText('Backend Connection Issue')).toBeInTheDocument();
    expect(
      screen.getByText(/Unable to connect to SpendWise backend/i)
    ).toBeInTheDocument();
    expect(screen.getByText('Monthly Salary')).toBeInTheDocument();

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url.startsWith('/api/transactions/paginated')) {
        return Promise.reject(new Error('Transactions offline'));
      }
      return jsonResponse({});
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

    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url.startsWith('/api/transactions/paginated')) {
        return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
      }
      return jsonResponse({});
    });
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
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url.startsWith('/api/transactions/paginated')) {
        return Promise.reject(new Error('Timeout'));
      }
      return jsonResponse({});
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

  it('aborts in-flight dashboard and transaction requests on component unmount', async () => {
    const signals = [];
    globalThis.fetch = vi.fn((_url, options) => {
      if (options?.signal) {
        signals.push(options.signal);
      }
      return new Promise(() => {});
    });

    const { unmount } = render(<App />);
    expect(signals).toHaveLength(3);
    expect(signals.every((s) => s.aborted === false)).toBe(true);

    unmount();
    expect(signals.every((s) => s.aborted === true)).toBe(true);
  });

  it('handles handleRefresh with a pending debounced search without aborting or double-fetching', async () => {
    vi.useFakeTimers();
    const txSignals = [];
    globalThis.fetch = vi.fn((url, options) => {
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url.startsWith('/api/transactions/paginated')) {
        txSignals.push({ url, signal: options?.signal });
        return jsonResponse(paginatedPayload(MOCK_TRANSACTIONS));
      }
      return jsonResponse({});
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
      (c) => c.url === '/api/transactions/paginated?search=coffee&limit=50&offset=0'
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
        (c) => c.url === '/api/transactions/paginated?search=coffee&limit=50&offset=0'
      )
    ).toHaveLength(1);
  });

  it('does not show error toast when an in-flight refresh is aborted by a newer filter change', async () => {
    const refreshTxDeferred = deferred();
    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url === '/api/transactions/paginated?limit=50&offset=0') {
        return refreshTxDeferred.promise;
      }
      if (url === '/api/transactions/paginated?type=expense&limit=50&offset=0') {
        return jsonResponse(paginatedPayload([MOCK_TRANSACTIONS[1]]));
      }
      return jsonResponse(paginatedPayload([]));
    });

    globalThis.fetch.mockImplementationOnce(() => jsonResponse(MOCK_SUMMARY))
      .mockImplementationOnce(() => jsonResponse(MOCK_CATEGORIES))
      .mockImplementationOnce(() => jsonResponse(paginatedPayload(MOCK_TRANSACTIONS)));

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
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url === '/api/transactions/paginated?limit=50&offset=0') {
        return jsonResponse(paginatedPayload([page1Item], { total: 51, limit: 50, offset: 0, hasMore: true }));
      }
      if (url === '/api/transactions/paginated?limit=50&offset=50') {
        return jsonResponse(paginatedPayload([page2Item], { total: 51, limit: 50, offset: 50, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?type=expense&limit=50&offset=0') {
        return jsonResponse(paginatedPayload([page2Item], { total: 1, limit: 50, offset: 0, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?search=salary&limit=50&offset=0') {
        return jsonResponse(paginatedPayload([page1Item], { total: 1, limit: 50, offset: 0, hasMore: false }));
      }
      return jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Page One Salary')).toBeInTheDocument();
    expect(latestTransactionListProps.total).toBe(51);
    expect(latestTransactionListProps.hasMore).toBe(true);
    expect(latestTransactionListProps.offset).toBe(0);

    // Navigate to page 2
    await act(async () => {
      latestTransactionListProps.onNextPage();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Page Two Groceries')).toBeInTheDocument();
    expect(latestTransactionListProps.offset).toBe(50);
    expect(latestTransactionListProps.hasMore).toBe(false);

    // Refresh while on page 2 preserves offset=50
    await act(async () => {
      fireEvent.click(screen.getByTitle('Refresh data'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const txUrlsAfterRefresh = globalThis.fetch.mock.calls
      .map((c) => c[0])
      .filter((u) => u.startsWith('/api/transactions/paginated'));
    expect(txUrlsAfterRefresh[txUrlsAfterRefresh.length - 1]).toBe(
      '/api/transactions/paginated?limit=50&offset=50'
    );

    // Changing type filter resets offset to 0 in a single request (no offset=50 expense request)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestTransactionListProps.offset).toBe(0);
    expect(
      globalThis.fetch.mock.calls.some(
        (c) => c[0] === '/api/transactions/paginated?type=expense&limit=50&offset=50'
      )
    ).toBe(false);

    // Go back to All, navigate to page 2, then type search to verify debounced search resets offset to 0
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      latestTransactionListProps.onNextPage();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestTransactionListProps.offset).toBe(50);

    const searchInput = screen.getByPlaceholderText('Search by title, category, notes...');
    fireEvent.change(searchInput, { target: { value: 'salary' } });
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(latestTransactionListProps.offset).toBe(0);
    expect(
      globalThis.fetch.mock.calls.some(
        (c) => c[0] === '/api/transactions/paginated?search=salary&limit=50&offset=50'
      )
    ).toBe(false);
    expect(screen.getByText('Page One Salary')).toBeInTheDocument();

    // Navigate back to page 1 via Reset
    fireEvent.click(screen.getByTitle('Reset filters'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latestTransactionListProps.offset).toBe(0);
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
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url === '/api/transactions/102' && options?.method === 'DELETE') {
        deleted = true;
        return jsonResponse({ message: 'Transaction deleted successfully', id: 102 });
      }
      if (url === '/api/transactions/paginated?limit=50&offset=0') {
        return jsonResponse(
          paginatedPayload([page1Tx], {
            total: deleted ? 50 : 51,
            limit: 50,
            offset: 0,
            hasMore: !deleted,
          })
        );
      }
      if (url === '/api/transactions/paginated?limit=50&offset=50') {
        return jsonResponse(
          paginatedPayload(deleted ? [] : [page2OnlyTx], {
            total: deleted ? 50 : 51,
            limit: 50,
            offset: 50,
            hasMore: false,
          })
        );
      }
      return jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    await screen.findByText('Page 1 Item');

    // Move to page 2 where only 1 record exists
    await act(async () => {
      latestTransactionListProps.onNextPage();
    });
    expect(await screen.findByText('Sole Page 2 Item')).toBeInTheDocument();
    expect(latestTransactionListProps.offset).toBe(50);

    // Delete the sole record on page 2
    fireEvent.click(screen.getByRole('button', { name: 'Delete Sole Page 2 Item' }));
    fireEvent.click(screen.getByRole('button', { name: /Delete Permanently/i }));

    expect(await screen.findByText('Page 1 Item')).toBeInTheDocument();
    expect(latestTransactionListProps.offset).toBe(0);
    expect(latestTransactionListProps.total).toBe(50);
    expect(latestTransactionListProps.hasMore).toBe(false);
    expect(screen.getByText('Transaction deleted successfully')).toBeInTheDocument();
  });

  it('recovers cleanly to previous valid page if an out-of-range page unexpectedly returns empty items while total > 0', async () => {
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
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url === '/api/transactions/paginated?limit=50&offset=0') {
        return jsonResponse(paginatedPayload([page1Tx], { total: 50, limit: 50, offset: 0, hasMore: false }));
      }
      if (url === '/api/transactions/paginated?limit=50&offset=50') {
        page2Attempt += 1;
        return jsonResponse(paginatedPayload([], { total: 50, limit: 50, offset: 50, hasMore: false }));
      }
      return jsonResponse(paginatedPayload([]));
    });

    // Enable next page initially via custom response on mount
    globalThis.fetch.mockImplementationOnce(() => jsonResponse(MOCK_SUMMARY))
      .mockImplementationOnce(() => jsonResponse(MOCK_CATEGORIES))
      .mockImplementationOnce(() =>
        jsonResponse(paginatedPayload([page1Tx], { total: 51, limit: 50, offset: 0, hasMore: true }))
      );

    render(<App />);
    await screen.findByText('Recovered Page 1 Item');

    await act(async () => {
      latestTransactionListProps.onNextPage();
    });

    await waitFor(() => {
      expect(page2Attempt).toBe(1);
      expect(latestTransactionListProps.offset).toBe(0);
      expect(latestTransactionListProps.total).toBe(50);
      expect(screen.getByText('Recovered Page 1 Item')).toBeInTheDocument();
    });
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
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url === '/api/transactions/paginated?limit=50&offset=0') {
        return jsonResponse(
          paginatedPayload([page1Tx], { total: 51, limit: 50, offset: 0, hasMore: true })
        );
      }
      if (url === '/api/transactions/paginated?limit=50&offset=50') {
        return page2Deferred.promise;
      }
      if (url === '/api/transactions/paginated?type=expense&limit=50&offset=0') {
        return jsonResponse(
          paginatedPayload([page2Tx], { total: 1, limit: 50, offset: 0, hasMore: false })
        );
      }
      return jsonResponse(paginatedPayload([]));
    });

    render(<App />);
    expect(await screen.findByText('UI Page 1 Tx')).toBeInTheDocument();
    expect(screen.getByText('Showing 1–1 of 51')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    const prevButton = screen.getByRole('button', { name: 'Previous page' });
    const nextButton = screen.getByRole('button', { name: 'Next page' });
    expect(prevButton).toBeDisabled();
    expect(nextButton).toBeEnabled();

    // Clicking Next puts buttons into loading-disabled state until fetch settles
    // and keeps visible range accurate to currently rendered page 1 rows
    fireEvent.click(nextButton);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
      expect(screen.getByText('Loading page...')).toBeInTheDocument();
      expect(screen.getByText('Showing 1–1 of 51')).toBeInTheDocument();
      expect(screen.queryByText('Showing 51–51 of 51')).not.toBeInTheDocument();
      expect(document.querySelector('.table-card')).toHaveAttribute('aria-busy', 'true');
    });

    // Clicking again while request is in flight does not issue duplicate page requests
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(
      globalThis.fetch.mock.calls.filter(
        (c) => c[0] === '/api/transactions/paginated?limit=50&offset=50'
      )
    ).toHaveLength(1);

    await act(async () => {
      page2Deferred.resolve({
        ok: true,
        status: 200,
        json: async () =>
          paginatedPayload([page2Tx], { total: 51, limit: 50, offset: 50, hasMore: false }),
      });
    });

    expect(await screen.findByText('UI Page 2 Tx')).toBeInTheDocument();
    expect(screen.getByText('Showing 51–51 of 51')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    // Filtering updates range and page indicator cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));
    expect(await screen.findByText('Showing 1–1 of 1')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });
});
