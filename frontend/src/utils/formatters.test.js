import { describe, it, expect } from 'vitest';
import {
  CATEGORY_COLORS,
  formatCurrency,
  formatDate,
  formatPeriodLabel,
  getCategoryColor,
} from './formatters';

describe('formatCurrency', () => {
  it('formats amounts using Indian numbering system (en-IN)', () => {
    expect(formatCurrency(85000)).toBe('₹85,000.00');
    expect(formatCurrency(110000)).toBe('₹1,10,000.00');
    expect(formatCurrency(1234567.8)).toBe('₹12,34,567.80');
  });

  it('handles zero, negative numbers, numeric strings, and invalid inputs', () => {
    expect(formatCurrency(0)).toBe('₹0.00');
    expect(formatCurrency(-4650)).toBe('-₹4,650.00');
    expect(formatCurrency('2500.5')).toBe('₹2,500.50');
    expect(formatCurrency('not-a-number')).toBe('₹0.00');
    expect(formatCurrency(null)).toBe('₹0.00');
    expect(formatCurrency(undefined)).toBe('₹0.00');
  });
});

describe('formatDate', () => {
  it('formats valid YYYY-MM-DD dates in en-IN format', () => {
    const formatted = formatDate('2026-10-12');
    expect(formatted).toContain('12');
    expect(formatted).toContain('Oct');
    expect(formatted).toContain('2026');

    const janDate = formatDate('2026-01-05');
    expect(janDate).toContain('5');
    expect(janDate).toContain('Jan');
    expect(janDate).toContain('2026');
  });

  it('returns "-" for empty or missing dates', () => {
    expect(formatDate('')).toBe('-');
    expect(formatDate(null)).toBe('-');
    expect(formatDate(undefined)).toBe('-');
  });

  it('falls back safely on malformed date strings without throwing', () => {
    expect(formatDate('invalid-date')).toBe('invalid-date');
    expect(formatDate('abc/def/ghi')).toBe('abc/def/ghi');
    expect(formatDate('2026-10')).toBe('2026-10');
  });
});

describe('getCategoryColor', () => {
  it('returns configured color for known categories', () => {
    expect(getCategoryColor('Housing & Rent')).toBe(CATEGORY_COLORS['Housing & Rent']);
    expect(getCategoryColor('Groceries')).toBe(CATEGORY_COLORS['Groceries']);
    expect(getCategoryColor('Salary')).toBe(CATEGORY_COLORS['Salary']);
  });

  it('returns deterministic fallback colors and wraps around palette', () => {
    const first = getCategoryColor('Custom Unmapped', 0);
    const second = getCategoryColor('Custom Unmapped', 1);
    const wrapped = getCategoryColor('Custom Unmapped', 10);

    expect(first).toMatch(/^#[0-9a-f]{6}$/i);
    expect(second).toMatch(/^#[0-9a-f]{6}$/i);
    expect(first).not.toBe(second);
    expect(wrapped).toBe(first);
    expect(getCategoryColor('')).toBe(first);
  });
});

describe('formatPeriodLabel', () => {
  it('formats active start and end date boundaries and omits blank values', () => {
    expect(formatPeriodLabel('', '')).toBeNull();
    expect(formatPeriodLabel('   ', null)).toBeNull();
    expect(formatPeriodLabel(undefined, '')).toBeNull();

    expect(formatPeriodLabel('2026-10-15', '2026-10-15')).toBe(formatDate('2026-10-15'));
    expect(formatPeriodLabel(' 2026-10-01 ', ' 2026-10-31 ')).toBe(
      `${formatDate('2026-10-01')} – ${formatDate('2026-10-31')}`
    );
    expect(formatPeriodLabel('2026-10-05', '')).toBe(`From ${formatDate('2026-10-05')}`);
    expect(formatPeriodLabel('', '2026-10-20')).toBe(`Up to ${formatDate('2026-10-20')}`);
  });
});
