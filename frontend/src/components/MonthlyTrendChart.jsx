import { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { BarChart3, TrendingUp, Inbox } from 'lucide-react';
import { formatCurrency } from '../utils/formatters';

function formatMonthLabel(monthStr) {
  if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr)) return monthStr || '';
  const [year, month] = monthStr.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  return date.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
}

function CustomTrendTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div className="custom-chart-tooltip">
      <p className="tooltip-title">{formatMonthLabel(label || row.month)}</p>
      <p className="tooltip-trend-row income">
        Income: <strong>{formatCurrency(row.total_income)}</strong>
      </p>
      <p className="tooltip-trend-row expense">
        Expenses: <strong>{formatCurrency(row.total_expenses)}</strong>
      </p>
      <p className="tooltip-meta">
        Net Savings: <strong>{formatCurrency(row.net_savings)}</strong>
      </p>
    </div>
  );
}

export default function MonthlyTrendChart({
  trends = [],
  months = 6,
  onMonthsChange,
}) {
  const [chartType, setChartType] = useState('bar'); // 'bar' or 'area'

  const hasData = Array.isArray(trends) && trends.length > 0;
  const chartData = hasData
    ? trends.map((item) => ({
        ...item,
        label: formatMonthLabel(item.month),
      }))
    : [];

  return (
    <div className="chart-card">
      <div className="chart-card-header">
        <div>
          <h3 className="chart-title">Monthly Cashflow Trends</h3>
          <p className="chart-subtitle">Income vs. expenses across recent months</p>
        </div>

        <div className="chart-header-actions">
          {onMonthsChange && (
            <div className="chart-type-toggle" role="group" aria-label="Trend time range">
              {[3, 6, 12].map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`toggle-btn ${months === m ? 'active' : ''}`}
                  onClick={() => onMonthsChange(m)}
                >
                  {m}M
                </button>
              ))}
            </div>
          )}

          {hasData && (
            <div className="chart-type-toggle">
              <button
                className={`toggle-btn ${chartType === 'bar' ? 'active' : ''}`}
                onClick={() => setChartType('bar')}
                title="Bar comparison view"
              >
                <BarChart3 size={16} />
                <span>Bar</span>
              </button>
              <button
                className={`toggle-btn ${chartType === 'area' ? 'active' : ''}`}
                onClick={() => setChartType('area')}
                title="Area trend view"
              >
                <TrendingUp size={16} />
                <span>Area</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="chart-card-content">
        {!hasData ? (
          <div className="chart-empty-state">
            <Inbox size={48} className="empty-icon" />
            <p className="empty-title">No cashflow trend data</p>
            <p className="empty-desc">
              Add income and expense transactions to compare monthly cashflow trends.
            </p>
          </div>
        ) : (
          <div className="trend-chart-wrapper">
            <ResponsiveContainer width="100%" height={290}>
              {chartType === 'bar' ? (
                <BarChart data={chartData} margin={{ top: 15, right: 12, left: 0, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(val) =>
                      `₹${val >= 1000 ? `${Math.round(val / 1000)}k` : val}`
                    }
                  />
                  <Tooltip content={<CustomTrendTooltip />} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="total_income"
                    name="Income"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="total_expenses"
                    name="Expenses"
                    fill="#f43f5e"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              ) : (
                <AreaChart data={chartData} margin={{ top: 15, right: 12, left: 0, bottom: 10 }}>
                  <defs>
                    <linearGradient id="incomeGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="expenseGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(val) =>
                      `₹${val >= 1000 ? `${Math.round(val / 1000)}k` : val}`
                    }
                  />
                  <Tooltip content={<CustomTrendTooltip />} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Area
                    type="monotone"
                    dataKey="total_income"
                    name="Income"
                    stroke="#10b981"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#incomeGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="total_expenses"
                    name="Expenses"
                    stroke="#f43f5e"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#expenseGrad)"
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
