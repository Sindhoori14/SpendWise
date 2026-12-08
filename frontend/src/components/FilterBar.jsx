import { Search, X, Filter, RotateCcw, AlertCircle } from 'lucide-react';

export default function FilterBar({
  search = '',
  setSearch,
  selectedType = 'all',
  setSelectedType,
  selectedCategory = 'all',
  setSelectedCategory,
  startDate = '',
  endDate = '',
  onStartDateChange,
  onEndDateChange,
  dateRangeError = null,
  categories = [],
  onResetFilters,
}) {
  const isFiltered =
    search.trim() !== '' ||
    selectedType !== 'all' ||
    selectedCategory !== 'all' ||
    startDate.trim() !== '' ||
    endDate.trim() !== '';

  const dateErrorId = dateRangeError ? 'filter-date-range-error' : undefined;

  return (
    <div className="filter-toolbar">
      {/* Search Input */}
      <div className="search-input-wrapper">
        <Search size={18} className="search-icon" aria-hidden="true" />
        <input
          type="text"
          className="search-input"
          placeholder="Search by title, category, notes..."
          aria-label="Search transactions"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button
            type="button"
            className="search-clear-btn"
            onClick={() => setSearch('')}
            aria-label="Clear search"
          >
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="filter-controls">
        {/* Type Filter Buttons */}
        <div className="type-toggle-group">
          <button
            type="button"
            className={`type-tab ${selectedType === 'all' ? 'active' : ''}`}
            onClick={() => setSelectedType('all')}
          >
            All
          </button>
          <button
            type="button"
            className={`type-tab type-tab-income ${selectedType === 'income' ? 'active' : ''}`}
            onClick={() => setSelectedType('income')}
          >
            Income
          </button>
          <button
            type="button"
            className={`type-tab type-tab-expense ${selectedType === 'expense' ? 'active' : ''}`}
            onClick={() => setSelectedType('expense')}
          >
            Expenses
          </button>
        </div>

        {/* Category Dropdown */}
        <div className="category-select-wrapper">
          <Filter size={15} className="select-icon" aria-hidden="true" />
          <select
            className="category-dropdown"
            aria-label="Filter by category"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
          >
            <option value="all">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        {/* Date Range Inputs */}
        <div className="date-range-controls">
          <div className="date-filter-field">
            <label className="date-filter-label" htmlFor="filter-start-date">
              From
            </label>
            <input
              id="filter-start-date"
              type="date"
              className={`date-filter-input ${dateRangeError ? 'input-error' : ''}`}
              value={startDate}
              onChange={(e) => onStartDateChange?.(e.target.value)}
              aria-invalid={Boolean(dateRangeError)}
              aria-describedby={dateErrorId}
            />
          </div>

          <div className="date-filter-field">
            <label className="date-filter-label" htmlFor="filter-end-date">
              To
            </label>
            <input
              id="filter-end-date"
              type="date"
              className={`date-filter-input ${dateRangeError ? 'input-error' : ''}`}
              value={endDate}
              onChange={(e) => onEndDateChange?.(e.target.value)}
              aria-invalid={Boolean(dateRangeError)}
              aria-describedby={dateErrorId}
            />
          </div>
        </div>

        {/* Reset Filter Button */}
        {isFiltered && (
          <button
            type="button"
            className="btn-reset-filters"
            onClick={onResetFilters}
            title="Reset filters"
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {dateRangeError && (
        <p id="filter-date-range-error" className="filter-date-error" role="alert">
          <AlertCircle size={14} aria-hidden="true" />
          <span>{dateRangeError}</span>
        </p>
      )}
    </div>
  );
}
