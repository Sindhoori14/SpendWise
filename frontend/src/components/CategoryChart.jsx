import { useState } from 'react';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import { PieChart as PieIcon, BarChart3, Inbox, Target, AlertTriangle } from 'lucide-react';
import { formatCurrency, formatPeriodLabel, getCategoryColor } from '../utils/formatters';

// Custom Tooltip for Charts
function CustomChartTooltip({ active, payload }) {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="custom-chart-tooltip">
        <p className="tooltip-title">{data.category}</p>
        <p className="tooltip-amount">{formatCurrency(data.amount)}</p>
        <p className="tooltip-meta">
          {data.percentage}% of total expenses • {data.count} transaction{data.count === 1 ? '' : 's'}
        </p>
      </div>
    );
  }
  return null;
}

export default function CategoryChart({
  categoryBreakdown,
  totalExpenses,
  budgets = [],
  budgetMonthYear = '',
  onBudgetMonthChange,
  onOpenBudgetModal,
  startDate = '',
  endDate = '',
}) {
  const [chartType, setChartType] = useState('pie'); // 'pie' or 'bar'

  const hasData = categoryBreakdown && categoryBreakdown.length > 0 && totalExpenses > 0;
  const periodLabel = formatPeriodLabel(startDate, endDate);

  return (
    <div className="chart-card">
      <div className="chart-card-header">
        <div>
          <h3 className="chart-title">Spending by Category</h3>
          <p className="chart-subtitle">
            {periodLabel
              ? `Expense distribution (${periodLabel})`
              : 'Breakdown of total expense distribution'}
          </p>
        </div>

        <div className="chart-header-actions">
          {onOpenBudgetModal && (
            <button
              className="btn-secondary btn-sm"
              onClick={onOpenBudgetModal}
              title="Set or edit monthly category budgets"
            >
              <Target size={15} />
              <span>Budgets</span>
            </button>
          )}
          {hasData && (
            <div className="chart-type-toggle">
              <button
                className={`toggle-btn ${chartType === 'pie' ? 'active' : ''}`}
                onClick={() => setChartType('pie')}
                title="Donut view"
              >
                <PieIcon size={16} />
                <span>Donut</span>
              </button>
              <button
                className={`toggle-btn ${chartType === 'bar' ? 'active' : ''}`}
                onClick={() => setChartType('bar')}
                title="Bar chart view"
              >
                <BarChart3 size={16} />
                <span>Bar</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="chart-card-content">
        {!hasData ? (
          <div className="chart-empty-state">
            <Inbox size={48} className="empty-icon" />
            <p className="empty-title">No expense data available</p>
            <p className="empty-desc">
              Add your first expense transaction to view category insights and visual breakdown.
            </p>
          </div>
        ) : (
          <div className="chart-layout">
            {/* Visual Chart Canvas */}
            <div className="chart-canvas-wrapper">
              <ResponsiveContainer width="100%" height={260}>
                {chartType === 'pie' ? (
                  <PieChart>
                    <Pie
                      data={categoryBreakdown}
                      cx="50%"
                      cy="50%"
                      innerRadius={65}
                      outerRadius={95}
                      paddingAngle={3}
                      dataKey="amount"
                      nameKey="category"
                      stroke="#ffffff"
                      strokeWidth={2}
                    >
                      {categoryBreakdown.map((entry, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={getCategoryColor(entry.category, index)}
                        />
                      ))}
                    </Pie>
                    <Tooltip content={<CustomChartTooltip />} />
                  </PieChart>
                ) : (
                  <BarChart
                    data={categoryBreakdown}
                    margin={{ top: 15, right: 10, left: 0, bottom: 25 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="category"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      angle={-25}
                      textAnchor="end"
                      interval={0}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={(val) => `₹${val >= 1000 ? `${Math.round(val / 1000)}k` : val}`}
                    />
                    <Tooltip content={<CustomChartTooltip />} />
                    <Bar dataKey="amount" radius={[4, 4, 0, 0]}>
                      {categoryBreakdown.map((entry, index) => (
                        <Cell
                          key={`bar-cell-${index}`}
                          fill={getCategoryColor(entry.category, index)}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>

            {/* Category Breakdown Progress List */}
            <div className="category-legend-list">
              {categoryBreakdown.map((cat, idx) => {
                const color = getCategoryColor(cat.category, idx);
                return (
                  <div key={cat.category} className="category-legend-item">
                    <div className="legend-item-info">
                      <div className="legend-item-name">
                        <span
                          className="legend-color-dot"
                          style={{ backgroundColor: color }}
                        ></span>
                        <span className="legend-category-text">{cat.category}</span>
                      </div>
                      <div className="legend-item-amount">
                        <span className="legend-val">{formatCurrency(cat.amount)}</span>
                        <span className="legend-pct">{cat.percentage}%</span>
                      </div>
                    </div>
                    <div className="legend-progress-track">
                      <div
                        className="legend-progress-bar"
                        style={{
                          width: `${cat.percentage}%`,
                          backgroundColor: color,
                        }}
                      ></div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {budgets && budgets.length > 0 && (
          <div className="budget-progress-section">
            <div className="budget-progress-header">
              <div className="budget-header-left">
                <span className="budget-section-title">Monthly Budgets</span>
                {onBudgetMonthChange && (
                  <input
                    type="month"
                    className="budget-inline-month-input"
                    value={budgetMonthYear}
                    onChange={(e) => e.target.value && onBudgetMonthChange(e.target.value)}
                    aria-label="Select budget month"
                  />
                )}
              </div>
              {onOpenBudgetModal && (
                <button className="budget-manage-link" onClick={onOpenBudgetModal}>
                  Edit caps
                </button>
              )}
            </div>
            <div className="budget-progress-list">
              {budgets.map((budget) => {
                const pct = Math.min(budget.utilization_percentage, 100);
                const isExceeded = budget.utilization_percentage >= 100;
                const isWarning = budget.utilization_percentage >= 80 && !isExceeded;
                const barClass = isExceeded
                  ? 'budget-bar-danger'
                  : isWarning
                    ? 'budget-bar-warning'
                    : 'budget-bar-default';
                const badgeClass = isExceeded
                  ? 'budget-pct-danger'
                  : isWarning
                    ? 'budget-pct-warning'
                    : '';

                return (
                  <div key={budget.id} className="budget-progress-item">
                    <div className="budget-progress-meta">
                      <span className="budget-cat-name">
                        {budget.category}
                        {(isExceeded || isWarning) && (
                          <AlertTriangle
                            size={13}
                            className={`budget-alert-icon ${isExceeded ? 'danger' : 'warning'}`}
                            title={isExceeded ? 'Budget exceeded' : 'Approaching budget limit (≥80%)'}
                          />
                        )}
                      </span>
                      <span className="budget-amounts">
                        {formatCurrency(budget.spent)} / {formatCurrency(budget.monthly_limit)}
                        <span className={`budget-pct-badge ${badgeClass}`}>
                          {budget.utilization_percentage}%
                        </span>
                      </span>
                    </div>
                    <div className="legend-progress-track">
                      <div
                        className={`legend-progress-bar ${barClass}`}
                        style={{ width: `${pct}%` }}
                      ></div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
