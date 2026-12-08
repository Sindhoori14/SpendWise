import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Toast from './Toast';

describe('Toast', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders nothing when toast is null', () => {
    const { container } = render(<Toast toast={null} onClose={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders toast message and invokes onClose on dismiss and timeout', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();

    render(
      <Toast
        toast={{ message: 'Transaction added successfully', type: 'success' }}
        onClose={onClose}
      />
    );

    expect(screen.getByText('Transaction added successfully')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(4499);
    expect(onClose).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('renders appropriate variant classes for success, warning, and error toasts', () => {
    const { rerender, container } = render(
      <Toast toast={{ message: 'Saved', type: 'success' }} onClose={vi.fn()} />
    );
    expect(container.querySelector('.toast-container')).toHaveClass('toast-success');

    rerender(<Toast toast={{ message: 'Budget at 85%', type: 'warning' }} onClose={vi.fn()} />);
    expect(container.querySelector('.toast-container')).toHaveClass('toast-warning');

    rerender(<Toast toast={{ message: 'Request failed', type: 'error' }} onClose={vi.fn()} />);
    expect(container.querySelector('.toast-container')).toHaveClass('toast-error');
  });
});
