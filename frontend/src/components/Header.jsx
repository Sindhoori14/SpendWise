import { useState, useRef, useEffect } from 'react';
import { Wallet, Plus, RefreshCw, Download, Upload, ChevronDown, Repeat, Sun, Moon } from 'lucide-react';

export default function Header({
  onOpenAddModal,
  onOpenImportModal,
  onOpenRecurringModal,
  onExport,
  onRefresh,
  isRefreshing,
  theme = 'light',
  onToggleTheme,
}) {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectExport = (format) => {
    setExportMenuOpen(false);
    if (onExport) onExport(format);
  };

  return (
    <header className="app-header">
      <div className="header-container">
        <div className="brand-group">
          <div className="logo-badge">
            <Wallet className="logo-icon" size={24} />
          </div>
          <div>
            <h1 className="brand-title">SpendWise</h1>
            <p className="brand-subtitle">Smart Personal Expense & Income Tracker</p>
          </div>
        </div>

        <div className="header-actions">
          <div className="currency-pill">
            <span className="currency-dot"></span>
            <span className="currency-label">Currency: Indian Rupee (₹)</span>
          </div>

          <div className="export-dropdown-wrapper" ref={dropdownRef}>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => setExportMenuOpen((prev) => !prev)}
              title="Export transactions"
            >
              <Download size={16} />
              <span>Export</span>
              <ChevronDown size={14} />
            </button>

            {exportMenuOpen && (
              <div className="export-dropdown-menu" role="menu">
                <button
                  type="button"
                  className="export-dropdown-item"
                  onClick={() => handleSelectExport('csv')}
                  role="menuitem"
                >
                  Export as CSV
                </button>
                <button
                  type="button"
                  className="export-dropdown-item"
                  onClick={() => handleSelectExport('json')}
                  role="menuitem"
                >
                  Export as JSON
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={onOpenImportModal}
            title="Import transactions from CSV"
          >
            <Upload size={16} />
            <span>Import</span>
          </button>

          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={onOpenRecurringModal}
            title="Manage recurring bills & subscriptions"
          >
            <Repeat size={16} />
            <span>Recurring</span>
          </button>

          <button
            className="btn-icon"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          <button
            className="btn-icon"
            onClick={onRefresh}
            title="Refresh data"
            disabled={isRefreshing}
          >
            <RefreshCw size={18} className={isRefreshing ? 'spin' : ''} />
          </button>

          <button
            className="btn-primary"
            onClick={onOpenAddModal}
          >
            <Plus size={18} />
            <span>Add Transaction</span>
          </button>
        </div>
      </div>
    </header>
  );
}
