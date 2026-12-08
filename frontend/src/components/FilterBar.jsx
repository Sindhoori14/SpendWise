import { Search, X, Filter, RotateCcw, Calendar } from 'lucide-react';

export default function FilterBar({
  search = '',
  setSearch,
  selectedType = 'all',
  setSelectedType,
  selectedCategory = 'all',
  setSelectedCategory,
  startDate,
  setStartDate,
  endDate,
  setEndDate,
  categories,
  onResetFilters,
}) {
  const isFiltered =
    search.trim() !== '' ||
    selectedType !== 'all' ||
    selectedCategory !== 'all' ||
    Boolean(startDate) ||
    Boolean(endDate);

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
        <div className="date-range-group">
          <div className="date-input-pill" title="From date">
            <Calendar size={14} className="select-icon" />
            <input
              type="date"
              className="date-filter-input"
              value={startDate}
              max={endDate || undefined}
              onChange={(e) => setStartDate(e.target.value)}
              aria-label="Start date"
            />
          </div>
          <span className="date-range-sep">to</span>
          <div className="date-input-pill" title="To date">
            <input
              type="date"
              className="date-filter-input"
              value={endDate}
              min={startDate || undefined}
              onChange={(e) => setEndDate(e.target.value)}
              aria-label="End date"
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
