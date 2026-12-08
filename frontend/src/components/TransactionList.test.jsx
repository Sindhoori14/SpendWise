import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TransactionList from './TransactionList';

function buildTransactions(count, startId = 1) {
  return Array.from({ length: count }, (_, idx) => ({
    id: startId + idx,
    title: `Transaction ${startId + idx}`,
    amount: 100 + idx,
    type: idx % 2 === 0 ? 'expense' : 'income',
    category: idx % 2 === 0 ? 'Groceries' : 'Salary',
    date: '2026-10-15',
    description: null,
  }));
}

describe('TransactionList pagination UI', () => {
  it('displays accurate range, total count, page indicator, and disabled states on first page', () => {
    const onPrevPage = vi.fn();
    const onNextPage = vi.fn();

    render(
      <TransactionList
        transactions={buildTransactions(50)}
        loading={false}
        isFetching={false}
        total={125}
        limit={50}
        offset={0}
        hasMore={true}
        onPrevPage={onPrevPage}
        onNextPage={onNextPage}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    expect(screen.getByText('Showing 1–50 of 125')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Transactions pagination' });
    expect(nav).toBeInTheDocument();

    const prevButton = screen.getByRole('button', { name: 'Previous page' });
    const nextButton = screen.getByRole('button', { name: 'Next page' });
    expect(prevButton).toBeDisabled();
    expect(nextButton).toBeEnabled();

    fireEvent.click(prevButton);
    expect(onPrevPage).not.toHaveBeenCalled();

    fireEvent.click(nextButton);
    expect(onNextPage).toHaveBeenCalledTimes(1);
  });

  it('enables both navigation buttons on middle pages and disables Next on final partial page', () => {
    const onPrevPage = vi.fn();
    const onNextPage = vi.fn();

    const { rerender } = render(
      <TransactionList
        transactions={buildTransactions(50, 51)}
        loading={false}
        isFetching={false}
        total={125}
        limit={50}
        offset={50}
        hasMore={true}
        onPrevPage={onPrevPage}
        onNextPage={onNextPage}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    expect(screen.getByText('Showing 51–100 of 125')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();

    const prevButton = screen.getByRole('button', { name: 'Previous page' });
    const nextButton = screen.getByRole('button', { name: 'Next page' });
    expect(prevButton).toBeEnabled();
    expect(nextButton).toBeEnabled();

    fireEvent.click(prevButton);
    expect(onPrevPage).toHaveBeenCalledTimes(1);

    // Final partial page (records 101..125)
    rerender(
      <TransactionList
        transactions={buildTransactions(25, 101)}
        loading={false}
        isFetching={false}
        total={125}
        limit={50}
        offset={100}
        hasMore={false}
        onPrevPage={onPrevPage}
        onNextPage={onNextPage}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    expect(screen.getByText('Showing 101–125 of 125')).toBeInTheDocument();
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('prevents duplicate navigation while a page request is in progress', () => {
    const onPrevPage = vi.fn();
    const onNextPage = vi.fn();

    render(
      <TransactionList
        transactions={buildTransactions(50, 1)}
        loading={false}
        isFetching={true}
        total={75}
        limit={50}
        offset={50}
        loadedOffset={0}
        hasMore={true}
        onPrevPage={onPrevPage}
        onNextPage={onNextPage}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    // Keeps visible row range anchored to loadedOffset=0 (not misleading 51–100 of 75) during transition
    expect(screen.getByText('Showing 1–50 of 75')).toBeInTheDocument();
    expect(screen.queryByText('Showing 51–100 of 75')).not.toBeInTheDocument();
    expect(screen.getByText('Loading page...')).toBeInTheDocument();
    expect(screen.getByText('Loading page...')).toHaveAttribute('aria-live', 'polite');
    expect(document.querySelector('.table-card')).toHaveAttribute('aria-busy', 'true');

    const prevButton = screen.getByRole('button', { name: 'Previous page' });
    const nextButton = screen.getByRole('button', { name: 'Next page' });
    expect(prevButton).toBeDisabled();
    expect(nextButton).toBeDisabled();

    fireEvent.click(prevButton);
    fireEvent.click(nextButton);
    expect(onPrevPage).not.toHaveBeenCalled();
    expect(onNextPage).not.toHaveBeenCalled();
  });

  it('shows empty state without pagination controls when no transactions match and skeleton during initial load', () => {
    const onOpenAddModal = vi.fn();
    const { rerender, container } = render(
      <TransactionList
        transactions={[]}
        loading={true}
        isFetching={true}
        total={0}
        limit={50}
        offset={0}
        hasMore={false}
        onPrevPage={vi.fn()}
        onNextPage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={onOpenAddModal}
      />
    );

    expect(container.querySelector('.table-loading-skeleton')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Transactions pagination' })).not.toBeInTheDocument();

    rerender(
      <TransactionList
        transactions={[]}
        loading={false}
        isFetching={false}
        total={0}
        limit={50}
        offset={0}
        hasMore={false}
        onPrevPage={vi.fn()}
        onNextPage={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={onOpenAddModal}
      />
    );

    expect(screen.getByText('No transactions found')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Transactions pagination' })).not.toBeInTheDocument();
  });
});
