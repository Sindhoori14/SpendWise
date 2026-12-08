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

function appendDateRangeParams(params, { startDate = '', endDate = '' } = {}) {
  const cleanStart = typeof startDate === 'string' ? startDate.trim() : '';
  const cleanEnd = typeof endDate === 'string' ? endDate.trim() : '';
  if (cleanStart) params.append('start_date', cleanStart);
  if (cleanEnd) params.append('end_date', cleanEnd);
  return params;
}

function buildTransactionFilterParams({
  search = '',
  type = '',
  category = '',
  startDate = '',
  endDate = '',
} = {}) {
  const params = new URLSearchParams();
  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) params.append('search', trimmedSearch);
  if (type && type !== 'all') params.append('type', type);
  if (category && category !== 'all') params.append('category', category);
  return appendDateRangeParams(params, { startDate, endDate });
}

async function fetchWithOptionalSignal(url, signal) {
  const response = signal ? await fetch(url, { signal }) : await fetch(url);
  return handleResponse(response);
}

export async function fetchSummary({ startDate = '', endDate = '', signal } = {}) {
  const params = appendDateRangeParams(new URLSearchParams(), { startDate, endDate });
  const queryString = params.toString();
  const url = `${API_BASE_URL}/summary${queryString ? `?${queryString}` : ''}`;
  return fetchWithOptionalSignal(url, signal);
}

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
