import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('api client', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  it('defaults API_BASE_URL to /api and supports VITE_API_BASE_URL override', async () => {
    const defaultApi = await import('./api');
    expect(defaultApi.API_BASE_URL).toBe('/api');

    vi.stubEnv('VITE_API_BASE_URL', 'https://api.spendwise.example.com/v1///');
    vi.resetModules();
    const configuredApi = await import('./api');
    expect(configuredApi.API_BASE_URL).toBe('https://api.spendwise.example.com/v1');

    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ balance: 1000 }),
    });
    const summary = await configuredApi.fetchSummary();
    expect(summary).toEqual({ balance: 1000 });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://api.spendwise.example.com/v1/summary'
    );
  });

  it('builds transaction query parameters cleanly and supports CRUD calls', async () => {
    const api = await import('./api');
    globalThis.fetch.mockResolvedValue({
      ok: true,
      json: async () => [],
    });

    await api.fetchTransactions({
      search: '  groceries ',
      type: 'expense',
      category: 'all',
    });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/transactions?search=groceries&type=expense'
    );

    await api.fetchTransactions();
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/transactions');
  });

  it('throws descriptive error for string detail responses', async () => {
    const api = await import('./api');
    globalThis.fetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      json: async () => ({ detail: 'Transaction with ID 99 not found' }),
    });

    await expect(api.deleteTransaction(99)).rejects.toThrow(
      'Transaction with ID 99 not found'
    );
  });

  it('formats Pydantic validation error arrays cleanly', async () => {
    const api = await import('./api');
    globalThis.fetch.mockResolvedValueOnce({
      ok: false,
      status: 422,
      statusText: 'Unprocessable Entity',
      json: async () => ({
        detail: [
          { loc: ['body', 'amount'], msg: 'Input should be greater than or equal to 0.01' },
          { msg: 'Invalid payload' },
        ],
      }),
    });

    await expect(
      api.createTransaction({ title: 'Bad', amount: 0 })
    ).rejects.toThrow(
      'amount: Input should be greater than or equal to 0.01, field: Invalid payload'
    );
  });

  it('falls back to statusText or HTTP status on non-JSON error responses', async () => {
    const api = await import('./api');
    globalThis.fetch.mockResolvedValueOnce({
      ok: false,
      status: 502,
      statusText: 'Bad Gateway',
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    });

    await expect(api.fetchCategories()).rejects.toThrow('Bad Gateway');

    globalThis.fetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: '',
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    });

    await expect(api.fetchSummary()).rejects.toThrow('HTTP error! status: 500');
  });
});
