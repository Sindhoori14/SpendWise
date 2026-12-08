import { Search, X, Filter, RotateCcw, Calendar } from 'lucide-react';

export default function FilterBar({
  search,
  setSearch,
  selectedType,
  setSelectedType,
  selectedCategory,
  setSelectedCategory,
  startDate,
  setStartDate,
  endDate,
  setEndDate,
  dateRangeError = '',
  categories,
  onResetFilters,
}) {
  const isFiltered =
    search.trim() !== '' ||
    selectedType !== 'all' ||
    selectedCategory !== 'all' ||
    Boolean(startDate) ||
    Boolean(endDate);
  const hasDateError = Boolean(dateRangeError);
  const errorId = hasDateError ? 'filter-date-range-error' : undefined;

  return (
    <div className="filter-toolbar">
      {/* Search Input */}
      <div className="search-input-wrapper">
        <Search size={18} className="search-icon" />
        <input
          type="text"
          className="search-input"
          placeholder="Search by title, category, notes..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button
            className="search-clear-btn"
            onClick={() => setSearch('')}
            aria-label="Clear search"
          >
            <X size={15} />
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
          <Filter size={15} className="select-icon" />
          <select
            className="category-dropdown"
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
        <div className="date-range-wrapper">
          <div className="date-range-group">
            <div className={`date-input-pill${hasDateError ? ' invalid' : ''}`} title="From date">
              <Calendar size={14} className="select-icon" />
              <input
                type="date"
                className="date-filter-input"
                value={startDate}
                max={endDate || undefined}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label="Start date"
                aria-invalid={hasDateError}
                aria-describedby={errorId}
              />
            </div>
            <span className="date-range-sep">to</span>
            <div className={`date-input-pill${hasDateError ? ' invalid' : ''}`} title="To date">
              <input
                type="date"
                className="date-filter-input"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="End date"
                aria-invalid={hasDateError}
                aria-describedby={errorId}
              />
            </div>
          </div>
          {hasDateError && (
            <p id="filter-date-range-error" className="date-range-error" role="alert">
              {dateRangeError}
            </p>
          )}
        </div>

        {/* Reset Filter Button */}
        {isFiltered && (
          <button
            type="button"
            className="btn-reset-filters"
            onClick={onResetFilters}
            title="Reset filters"
          >
            <RotateCcw size={14} />
            <span>Reset</span>
          </button>
        )}
      </div>
    </div>
  );
}
