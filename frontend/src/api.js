export const API_BASE_URL = ((import.meta.env.VITE_API_BASE_URL || '').trim() || '/api').replace(/\/+$/, '');

/**
 * Helper to handle HTTP errors with descriptive messages
 */
async function handleResponse(response) {
  if (!response.ok) {
    let errorMessage = `HTTP error! status: ${response.status}`;
    try {
      const errorData = await response.json();
      if (errorData.detail) {
        if (Array.isArray(errorData.detail)) {
          errorMessage = errorData.detail.map((err) => `${err.loc?.slice(-1)[0] || 'field'}: ${err.msg}`).join(', ');
        } else {
          errorMessage = errorData.detail;
        }
      }
    } catch {
      // Use status text if JSON parse fails
      errorMessage = response.statusText || errorMessage;
    }
    throw new Error(errorMessage);
  }
  return response.json();
}

export async function fetchSummary({ startDate = '', endDate = '', signal } = {}) {
  const params = new URLSearchParams();
  if (startDate) params.append('start_date', startDate);
  if (endDate) params.append('end_date', endDate);
  const url = `${API_BASE_URL}/summary${params.toString() ? `?${params.toString()}` : ''}`;
  const response = signal ? await fetch(url, { signal }) : await fetch(url);
  return handleResponse(response);
}

export async function fetchTrends({ months = 6, signal } = {}) {
  const params = new URLSearchParams();
  if (months) params.append('months', String(months));
  const url = `${API_BASE_URL}/trends?${params.toString()}`;
  const response = signal ? await fetch(url, { signal }) : await fetch(url);
  return handleResponse(response);
}

export async function fetchTransactions({
  search = '',
  type = '',
  category = '',
  startDate = '',
  endDate = '',
  signal,
} = {}) {
  const params = new URLSearchParams();
  if (search.trim()) params.append('search', search.trim());
  if (type && type !== 'all') params.append('type', type);
  if (category && category !== 'all') params.append('category', category);
  if (startDate) params.append('start_date', startDate);
  if (endDate) params.append('end_date', endDate);

export async function fetchTransactions({
  search = '',
  type = '',
  category = '',
  startDate = '',
  endDate = '',
  signal,
} = {}) {
  const params = buildTransactionFilterParams({ search, type, category, startDate, endDate });
  const queryString = params.toString();
  const url = `${API_BASE_URL}/transactions${queryString ? `?${queryString}` : ''}`;
  return fetchWithOptionalSignal(url, signal);
}

export async function fetchPaginatedTransactions({
  search = '',
  type = '',
  category = '',
  startDate = '',
  endDate = '',
  limit,
  offset,
  signal,
} = {}) {
  const params = buildTransactionFilterParams({ search, type, category, startDate, endDate });
  if (limit !== undefined && limit !== null && limit !== '') {
    params.append('limit', String(limit));
  }
  if (offset !== undefined && offset !== null && offset !== '') {
    params.append('offset', String(offset));
  }
  const queryString = params.toString();
  const url = `${API_BASE_URL}/transactions/paginated${queryString ? `?${queryString}` : ''}`;
  return fetchWithOptionalSignal(url, signal);
}

export async function fetchTransactionsPaginated({
  search = '',
  type = '',
  category = '',
  startDate = '',
  endDate = '',
  limit = 15,
  offset = 0,
  signal,
} = {}) {
  const params = new URLSearchParams();
  if (search.trim()) params.append('search', search.trim());
  if (type && type !== 'all') params.append('type', type);
  if (category && category !== 'all') params.append('category', category);
  if (startDate) params.append('start_date', startDate);
  if (endDate) params.append('end_date', endDate);
  params.append('limit', String(limit));
  params.append('offset', String(offset));

  const url = `${API_BASE_URL}/transactions/paginated?${params.toString()}`;
  const response = signal ? await fetch(url, { signal }) : await fetch(url);
  return handleResponse(response);
}

export async function createTransaction(transactionData) {
  const response = await fetch(`${API_BASE_URL}/transactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(transactionData),
  });
  return handleResponse(response);
}

export async function updateTransaction(id, transactionData) {
  const response = await fetch(`${API_BASE_URL}/transactions/${id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(transactionData),
  });
  return handleResponse(response);
}

export async function deleteTransaction(id) {
  const response = await fetch(`${API_BASE_URL}/transactions/${id}`, {
    method: 'DELETE',
  });
  return handleResponse(response);
}

export async function fetchCategories({ signal } = {}) {
  return fetchWithOptionalSignal(`${API_BASE_URL}/categories`, signal);
}

export async function fetchBudgets({ monthYear, signal } = {}) {
  const params = new URLSearchParams();
  if (monthYear) params.append('month_year', monthYear);
  const url = `${API_BASE_URL}/budgets${params.toString() ? `?${params.toString()}` : ''}`;
  const response = signal ? await fetch(url, { signal }) : await fetch(url);
  return handleResponse(response);
}

export async function createBudget(budgetData) {
  const response = await fetch(`${API_BASE_URL}/budgets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(budgetData),
  });
  return handleResponse(response);
}

export async function updateBudget(id, budgetData) {
  const response = await fetch(`${API_BASE_URL}/budgets/${id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(budgetData),
  });
  return handleResponse(response);
}

export async function deleteBudget(id) {
  const response = await fetch(`${API_BASE_URL}/budgets/${id}`, {
    method: 'DELETE',
  });
  return handleResponse(response);
}

export async function downloadTransactionsExport(format = 'csv') {
  const url = `${API_BASE_URL}/transactions/export?format=${encodeURIComponent(format)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Export failed (HTTP ${response.status})`);
  }
  const blob = await response.blob();
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = `spendwise_transactions.${format === 'json' ? 'json' : 'csv'}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(downloadUrl);
}

export async function importTransactionsCsv(file) {
  const formData = new FormData();
  formData.append('file', file);
  const response = await fetch(`${API_BASE_URL}/transactions/import`, {
    method: 'POST',
    body: formData,
  });
  return handleResponse(response);
}

export async function fetchRecurring({ signal } = {}) {
  const url = `${API_BASE_URL}/recurring`;
  const response = signal ? await fetch(url, { signal }) : await fetch(url);
  return handleResponse(response);
}

export async function createRecurring(recurringData) {
  const response = await fetch(`${API_BASE_URL}/recurring`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(recurringData),
  });
  return handleResponse(response);
}

export async function updateRecurring(id, recurringData) {
  const response = await fetch(`${API_BASE_URL}/recurring/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(recurringData),
  });
  return handleResponse(response);
}

export async function deleteRecurring(id) {
  const response = await fetch(`${API_BASE_URL}/recurring/${id}`, {
    method: 'DELETE',
  });
  return handleResponse(response);
}

export async function processRecurring(asOfDate) {
  const params = new URLSearchParams();
  if (asOfDate) params.append('as_of_date', asOfDate);
  const url = `${API_BASE_URL}/recurring/process${params.toString() ? `?${params.toString()}` : ''}`;
  const response = await fetch(url, { method: 'POST' });
  return handleResponse(response);
}
