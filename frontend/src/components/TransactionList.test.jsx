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
    const onPageChange = vi.fn();

    render(
      <TransactionList
        transactions={buildTransactions(15)}
        loading={false}
        isFetching={false}
        totalCount={35}
        pageSize={15}
        currentOffset={0}
        hasMore={true}
        onPageChange={onPageChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    expect(screen.getByText('Showing 1–15 of 35 records')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Transactions pagination' });
    expect(nav).toBeInTheDocument();

    const prevButton = screen.getByRole('button', { name: 'Previous' });
    const nextButton = screen.getByRole('button', { name: 'Next' });
    expect(prevButton).toBeDisabled();
    expect(nextButton).toBeEnabled();

    fireEvent.click(prevButton);
    expect(onPageChange).not.toHaveBeenCalled();

    fireEvent.click(nextButton);
    expect(onPageChange).toHaveBeenCalledWith(15);
  });

  it('enables both navigation buttons on middle pages and disables Next on final partial page', () => {
    const onPageChange = vi.fn();

    const { rerender } = render(
      <TransactionList
        transactions={buildTransactions(15, 16)}
        loading={false}
        isFetching={false}
        totalCount={35}
        pageSize={15}
        currentOffset={15}
        hasMore={true}
        onPageChange={onPageChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    expect(screen.getByText('Showing 16–30 of 35 records')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();

    const prevButton = screen.getByRole('button', { name: 'Previous' });
    const nextButton = screen.getByRole('button', { name: 'Next' });
    expect(prevButton).toBeEnabled();
    expect(nextButton).toBeEnabled();

    fireEvent.click(prevButton);
    expect(onPageChange).toHaveBeenCalledWith(0);

    // Final partial page (records 31..35)
    rerender(
      <TransactionList
        transactions={buildTransactions(5, 31)}
        loading={false}
        isFetching={false}
        totalCount={35}
        pageSize={15}
        currentOffset={30}
        hasMore={false}
        onPageChange={onPageChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    expect(screen.getByText('Showing 31–35 of 35 records')).toBeInTheDocument();
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('prevents duplicate navigation while a page request is in progress', () => {
    const onPageChange = vi.fn();

    render(
      <TransactionList
        transactions={buildTransactions(15, 1)}
        loading={false}
        isFetching={true}
        totalCount={25}
        pageSize={15}
        currentOffset={15}
        loadedOffset={0}
        hasMore={true}
        onPageChange={onPageChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    // Keeps visible row range anchored to loadedOffset=0 during transition
    expect(screen.getByText('Showing 1–15 of 25 records')).toBeInTheDocument();
    expect(screen.queryByText('Showing 16–30 of 25 records')).not.toBeInTheDocument();
    expect(screen.getByText('Loading page...')).toBeInTheDocument();
    expect(screen.getByText('Loading page...')).toHaveAttribute('aria-live', 'polite');
    expect(document.querySelector('.table-card')).toHaveAttribute('aria-busy', 'true');

    const prevButton = screen.getByRole('button', { name: 'Previous' });
    const nextButton = screen.getByRole('button', { name: 'Next' });
    expect(prevButton).toBeDisabled();
    expect(nextButton).toBeDisabled();

    fireEvent.click(prevButton);
    fireEvent.click(nextButton);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('guards non-array recurringRules without crashing and marks matching recurring rows', () => {
    const txs = buildTransactions(2, 1);

    const { rerender } = render(
      <TransactionList
        transactions={txs}
        recurringRules={{ unexpected: true }}
        totalCount={2}
        pageSize={15}
        currentOffset={0}
        hasMore={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    expect(screen.getByText('Transaction 1')).toBeInTheDocument();
    expect(screen.queryByText('Recurring')).not.toBeInTheDocument();

    rerender(
      <TransactionList
        transactions={txs}
        recurringRules={[{ title: 'Transaction 1', type: 'expense', category: 'Groceries' }]}
        totalCount={2}
        pageSize={15}
        currentOffset={0}
        hasMore={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={vi.fn()}
      />
    );

    expect(screen.getByText('Recurring')).toBeInTheDocument();
  });

  it('shows empty state without pagination controls when no transactions match and skeleton during initial load', () => {
    const onOpenAddModal = vi.fn();
    const { rerender, container } = render(
      <TransactionList
        transactions={[]}
        loading={true}
        isFetching={true}
        totalCount={0}
        pageSize={15}
        currentOffset={0}
        hasMore={false}
        onPageChange={vi.fn()}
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
        totalCount={0}
        pageSize={15}
        currentOffset={0}
        hasMore={false}
        onPageChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenAddModal={onOpenAddModal}
      />
    );

    expect(screen.getByText('No transactions found')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Transactions pagination' })).not.toBeInTheDocument();
  });
});
