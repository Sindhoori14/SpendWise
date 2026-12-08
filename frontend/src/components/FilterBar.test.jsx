import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import FilterBar from './FilterBar';
import SummaryCards from './SummaryCards';
import CategoryChart from './CategoryChart';
import { formatDate } from '../utils/formatters';

describe('FilterBar date-range controls & period context', () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('renders accessible Start/End date inputs and notifies handlers on change', () => {
    const setStartDate = vi.fn();
    const setEndDate = vi.fn();

    render(
      <FilterBar
        search=""
        setSearch={vi.fn()}
        selectedType="all"
        setSelectedType={vi.fn()}
        selectedCategory="all"
        setSelectedCategory={vi.fn()}
        startDate="2026-10-01"
        endDate="2026-10-31"
        setStartDate={setStartDate}
        setEndDate={setEndDate}
        categories={['Salary', 'Groceries']}
        onResetFilters={vi.fn()}
      />
    );

    const fromInput = screen.getByLabelText('Start date');
    const toInput = screen.getByLabelText('End date');
    expect(fromInput).toHaveAttribute('type', 'date');
    expect(fromInput).toHaveValue('2026-10-01');
    expect(fromInput).toHaveAttribute('max', '2026-10-31');
    expect(fromInput).toHaveAttribute('aria-invalid', 'false');
    expect(fromInput).not.toHaveAttribute('aria-describedby');

    expect(toInput).toHaveAttribute('type', 'date');
    expect(toInput).toHaveValue('2026-10-31');
    expect(toInput).toHaveAttribute('min', '2026-10-01');
    expect(toInput).toHaveAttribute('aria-invalid', 'false');
    expect(toInput).not.toHaveAttribute('aria-describedby');

    fireEvent.change(fromInput, { target: { value: '2026-10-05' } });
    fireEvent.change(toInput, { target: { value: '2026-10-20' } });

    expect(setStartDate).toHaveBeenCalledWith('2026-10-05');
    expect(setEndDate).toHaveBeenCalledWith('2026-10-20');
  });

  it('renders inline validation error with role="alert" and aria-invalid when dateRangeError is present', () => {
    render(
      <FilterBar
        search=""
        setSearch={vi.fn()}
        selectedType="all"
        setSelectedType={vi.fn()}
        selectedCategory="all"
        setSelectedCategory={vi.fn()}
        startDate="2026-10-20"
        endDate="2026-10-10"
        setStartDate={vi.fn()}
        setEndDate={vi.fn()}
        dateRangeError="Start date cannot be later than end date."
        categories={[]}
        onResetFilters={vi.fn()}
      />
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Start date cannot be later than end date.');
    expect(alert).toHaveAttribute('id', 'filter-date-range-error');

    const fromInput = screen.getByLabelText('Start date');
    const toInput = screen.getByLabelText('End date');
    expect(fromInput).toHaveAttribute('aria-invalid', 'true');
    expect(fromInput).toHaveAttribute('aria-describedby', 'filter-date-range-error');
    expect(toInput).toHaveAttribute('aria-invalid', 'true');
    expect(toInput).toHaveAttribute('aria-describedby', 'filter-date-range-error');
  });

  it('shows Reset button when only date filters are active and triggers onResetFilters', () => {
    const onResetFilters = vi.fn();

    const { rerender } = render(
      <FilterBar
        search=""
        setSearch={vi.fn()}
        selectedType="all"
        setSelectedType={vi.fn()}
        selectedCategory="all"
        setSelectedCategory={vi.fn()}
        startDate=""
        endDate=""
        setStartDate={vi.fn()}
        setEndDate={vi.fn()}
        categories={[]}
        onResetFilters={onResetFilters}
      />
    );

    expect(screen.queryByTitle('Reset filters')).not.toBeInTheDocument();

    rerender(
      <FilterBar
        search=""
        setSearch={vi.fn()}
        selectedType="all"
        setSelectedType={vi.fn()}
        selectedCategory="all"
        setSelectedCategory={vi.fn()}
        startDate="2026-10-01"
        endDate=""
        setStartDate={vi.fn()}
        setEndDate={vi.fn()}
        categories={[]}
        onResetFilters={onResetFilters}
      />
    );

    const resetBtn = screen.getByTitle('Reset filters');
    expect(resetBtn).toBeInTheDocument();
    fireEvent.click(resetBtn);
    expect(onResetFilters).toHaveBeenCalledTimes(1);
  });

  it('displays all-time labels when unfiltered and formatted period labels when dates are active in SummaryCards and CategoryChart', () => {
    const mockSummary = {
      total_income: 85000,
      total_expenses: 22000,
      balance: 63000,
      transaction_count: 2,
      income_count: 1,
      expense_count: 1,
      category_breakdown: [
        { category: 'Groceries', amount: 22000, percentage: 100, count: 1, type: 'expense' },
      ],
    };

    const { rerender } = render(
      <>
        <SummaryCards summary={mockSummary} loading={false} />
        <CategoryChart
          categoryBreakdown={mockSummary.category_breakdown}
          totalExpenses={mockSummary.total_expenses}
        />
      </>
    );

    expect(screen.getByText('All-time inflow')).toBeInTheDocument();
    expect(screen.getByText('All-time outflow')).toBeInTheDocument();
    expect(screen.getByText('Breakdown of total expense distribution')).toBeInTheDocument();

    rerender(
      <>
        <SummaryCards
          summary={mockSummary}
          loading={false}
          startDate="2026-10-01"
          endDate="2026-10-31"
        />
        <CategoryChart
          categoryBreakdown={mockSummary.category_breakdown}
          totalExpenses={mockSummary.total_expenses}
          startDate="2026-10-01"
          endDate="2026-10-31"
        />
      </>
    );

    const oct1 = formatDate('2026-10-01');
    const oct31 = formatDate('2026-10-31');
    const oct5 = formatDate('2026-10-05');
    const oct20 = formatDate('2026-10-20');
    const oct15 = formatDate('2026-10-15');

    expect(screen.getByText(`Inflow (${oct1} – ${oct31})`)).toBeInTheDocument();
    expect(screen.getByText(`Outflow (${oct1} – ${oct31})`)).toBeInTheDocument();
    expect(screen.getByText(`Expense distribution (${oct1} – ${oct31})`)).toBeInTheDocument();

    // Start-only and end-only formatting
    rerender(
      <>
        <SummaryCards summary={mockSummary} loading={false} startDate="2026-10-05" endDate="" />
        <CategoryChart
          categoryBreakdown={mockSummary.category_breakdown}
          totalExpenses={mockSummary.total_expenses}
          startDate=""
          endDate="2026-10-20"
        />
      </>
    );

    expect(screen.getByText(`Inflow (From ${oct5})`)).toBeInTheDocument();
    expect(screen.getByText(`Outflow (From ${oct5})`)).toBeInTheDocument();
    expect(screen.getByText(`Expense distribution (Up to ${oct20})`)).toBeInTheDocument();

    // Single-day range collapses cleanly
    rerender(
      <SummaryCards summary={mockSummary} loading={false} startDate="2026-10-15" endDate="2026-10-15" />
    );
    expect(screen.getByText(`Inflow (${oct15})`)).toBeInTheDocument();
  });
});
