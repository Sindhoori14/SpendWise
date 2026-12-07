import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import App from './App';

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

describe('App fetch lifecycle & performance', () => {
  const originalFetch = globalThis.fetch;
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/summary')) return jsonResponse(MOCK_SUMMARY);
      if (url.includes('/api/categories')) return jsonResponse(MOCK_CATEGORIES);
      if (url.includes('/api/transactions')) return jsonResponse(MOCK_TRANSACTIONS);
      return jsonResponse({});
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('loads dashboard summary, categories, and transactions once on initial mount', async () => {
    render(<App />);

    expect(await screen.findByText('₹75,280.00')).toBeInTheDocument();
    expect(screen.getByText('₹1,10,000.00')).toBeInTheDocument();
    expect(screen.getByText('Monthly Salary')).toBeInTheDocument();
    expect(screen.getByText('Supermarket Groceries')).toBeInTheDocument();

    const urls = globalThis.fetch.mock.calls.map((call) => call[0]);
    expect(urls.filter((u) => u === '/api/summary')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/categories')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/transactions')).toHaveLength(1);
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
    // KPI values remain visible without flashing skeleton placeholders
    expect(screen.getByText('₹75,280.00')).toBeInTheDocument();
    expect(screen.queryByText('₹...,...')).not.toBeInTheDocument();

    // Before 250ms expires, still no extra request
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);

    // At 250ms, exactly one filtered transaction request fires
    await act(async () => {
      vi.advanceTimersByTime(50);
      await Promise.resolve();
    });

    const urls = globalThis.fetch.mock.calls.map((call) => call[0]);
    expect(urls).toHaveLength(4);
    expect(urls[3]).toBe('/api/transactions?search=gro');
    expect(urls.filter((u) => u === '/api/summary')).toHaveLength(1);
    expect(urls.filter((u) => u === '/api/categories')).toHaveLength(1);

    // Changing type and category filters also only queries /api/transactions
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
      '/api/transactions?search=gro&type=expense&category=Groceries'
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
      if (url === '/api/transactions') return jsonResponse(MOCK_TRANSACTIONS);
      if (url === '/api/transactions?type=income') {
        capturedTxSignals.push(options?.signal);
        return slowIncomeDeferred.promise;
      }
      if (url === '/api/transactions?type=expense') {
        capturedTxSignals.push(options?.signal);
        return fastExpenseDeferred.promise;
      }
      return jsonResponse([]);
    });

    render(<App />);
    await screen.findByText('Monthly Salary');

    // Trigger slow Income request, then immediately supersede with Expenses request
    fireEvent.click(screen.getByRole('button', { name: 'Income' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));

    expect(capturedTxSignals).toHaveLength(2);
    expect(capturedTxSignals[0].aborted).toBe(true);
    expect(capturedTxSignals[1].aborted).toBe(false);

    // Fast newer request resolves first
    await act(async () => {
      fastExpenseDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 20,
            title: 'Latest Expense Result',
            amount: 999,
            type: 'expense',
            category: 'Groceries',
            date: '2026-10-12',
            description: null,
          },
        ],
      });
    });

    expect(await screen.findByText('Latest Expense Result')).toBeInTheDocument();

    // Slower stale request resolves afterward (simulating a transport ignoring AbortSignal)
    await act(async () => {
      slowIncomeDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 10,
            title: 'Stale Income Result',
            amount: 50000,
            type: 'income',
            category: 'Salary',
            date: '2026-10-01',
            description: null,
          },
        ],
      });
    });

    expect(screen.getByText('Latest Expense Result')).toBeInTheDocument();
    expect(screen.queryByText('Stale Income Result')).not.toBeInTheDocument();
    expect(screen.queryByText('Backend Connection Issue')).not.toBeInTheDocument();

    // Explicit AbortError rejection from fetch must not trigger connection error banner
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

    // Summary fails while transactions succeed
    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary') return Promise.reject(new Error('Summary offline'));
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url === '/api/transactions') return jsonResponse(MOCK_TRANSACTIONS);
      return jsonResponse({});
    });

    render(<App />);

    expect(await screen.findByText('Backend Connection Issue')).toBeInTheDocument();
    expect(
      screen.getByText(/Unable to connect to SpendWise backend/i)
    ).toBeInTheDocument();
    // Successful transactions still render and did not hide dashboardError
    expect(screen.getByText('Monthly Salary')).toBeInTheDocument();

    // Now summary recovers on refresh, but transactions fail
    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url.startsWith('/api/transactions')) {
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

    // When both fail, both messages are shown; when both recover, banner clears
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
      if (url.startsWith('/api/transactions')) return jsonResponse(MOCK_TRANSACTIONS);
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

    // Refresh succeeds -> success toast
    fireEvent.click(screen.getByTitle('Refresh data'));
    expect(
      await screen.findByText('Dashboard refreshed successfully')
    ).toBeInTheDocument();

    // Refresh fails partially (transactions endpoint fails) -> error toast, NOT success toast
    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url.startsWith('/api/transactions')) {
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
      if (url.startsWith('/api/transactions')) {
        txSignals.push({ url, signal: options?.signal });
        return jsonResponse(MOCK_TRANSACTIONS);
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

    // Immediately click Refresh before 250ms debounce fires
    await act(async () => {
      fireEvent.click(screen.getByTitle('Refresh data'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const coffeeCalls = txSignals.filter((c) => c.url === '/api/transactions?search=coffee');
    expect(coffeeCalls).toHaveLength(1);
    expect(coffeeCalls[0].signal.aborted).toBe(false);
    expect(screen.getByText('Dashboard refreshed successfully')).toBeInTheDocument();

    // Advancing past debounce window must not fire a duplicate request
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });
    expect(
      txSignals.filter((c) => c.url === '/api/transactions?search=coffee')
    ).toHaveLength(1);
  });

  it('does not show error toast when an in-flight refresh is aborted by a newer filter change', async () => {
    const refreshTxDeferred = deferred();
    globalThis.fetch = vi.fn((url) => {
      if (url === '/api/summary') return jsonResponse(MOCK_SUMMARY);
      if (url === '/api/categories') return jsonResponse(MOCK_CATEGORIES);
      if (url === '/api/transactions') return refreshTxDeferred.promise;
      if (url === '/api/transactions?type=expense') return jsonResponse([MOCK_TRANSACTIONS[1]]);
      return jsonResponse({});
    });

    // Initial mount uses immediate response
    globalThis.fetch.mockImplementationOnce(() => jsonResponse(MOCK_SUMMARY))
      .mockImplementationOnce(() => jsonResponse(MOCK_CATEGORIES))
      .mockImplementationOnce(() => jsonResponse(MOCK_TRANSACTIONS));

    render(<App />);
    await screen.findByText('Monthly Salary');

    // Start refresh whose /api/transactions stays pending, then immediately change filter
    fireEvent.click(screen.getByTitle('Refresh data'));
    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }));

    await act(async () => {
      refreshTxDeferred.reject(new DOMException('Aborted', 'AbortError'));
      await Promise.resolve();
    });

    expect(screen.queryByText('Failed to refresh dashboard data')).not.toBeInTheDocument();
  });
});
