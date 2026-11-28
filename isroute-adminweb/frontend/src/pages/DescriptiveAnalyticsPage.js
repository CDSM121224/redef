import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart, Bar, Line, ComposedChart, Cell,
  XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend,
} from 'recharts';
import {
  Activity, AlertCircle, BarChart3, Building2, CheckCircle2, Clock,
  Download, Filter, Loader2, MapPin, RefreshCw, RotateCcw, ShieldCheck, Users,
} from 'lucide-react';
import ChartCard from '../components/ChartCard';
import DayNightChartCard from '../components/DayNightChartCard';
import { apiService } from '../services/apiService';
import { useAuth } from '../context/AuthContext';
import { isAccountActive } from '../utils/roles';
import { BARANGAYS } from '../data/barangays';
import {
  DEFAULT_FILTERS,
  MONTH_LABELS,
  STATUS_GROUPS,
  buildAnalytics,
  combineRecords,
  getFilterOptions,
  filterRecords,
} from '../utils/analytics';

const numberFmt = new Intl.NumberFormat('en-PH');

const TT = {
  contentStyle: {
    backgroundColor: 'rgba(15,23,42,0.96)',
    border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: '12px',
    color: '#f1f5f9',
    fontSize: 12,
  },
  itemStyle: { color: '#f1f5f9' },
  labelStyle: { color: '#94a3b8', fontSize: 12, fontWeight: 700 },
};

const AXIS = {
  tick: { fill: '#94a3b8', fontSize: 11 },
  axisLine: false,
  tickLine: false,
};

const ACCENTS = {
  navy:    { bar: 'border-t-[#1e3a8a]', chip: 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300' },
  blue:    { bar: 'border-t-blue-500',  chip: 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-300' },
  green:   { bar: 'border-t-emerald-500', chip: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' },
  amber:   { bar: 'border-t-amber-500', chip: 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-300' },
  violet:  { bar: 'border-t-violet-500', chip: 'bg-violet-50 dark:bg-violet-500/10 text-violet-600 dark:text-violet-300' },
  cyan:    { bar: 'border-t-cyan-500',  chip: 'bg-cyan-50 dark:bg-cyan-500/10 text-cyan-600 dark:text-cyan-300' },
};

function SummaryCard({ label, value, hint, icon: Icon, accent = 'navy', loading = false }) {
  const styles = ACCENTS[accent] || ACCENTS.navy;
  return (
    <div className={`glass-card p-5 border-t-4 ${styles.bar} relative overflow-hidden group hover:scale-[1.01] transition-transform duration-200`}>
      <div className="absolute -right-6 -top-6 w-24 h-24 rounded-full bg-slate-500/5 dark:bg-white/5 blur-2xl" />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {label}
          </p>
          <p className="text-3xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
            {loading ? '—' : numberFmt.format(value || 0)}
          </p>
          {hint && (
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1 truncate">{hint}</p>
          )}
        </div>
        <div className={`p-2.5 rounded-xl shrink-0 ${styles.chip}`}>
          <Icon size={22} />
        </div>
      </div>
    </div>
  );
}

function ChartEmpty({ message = 'No records match the selected filters.' }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-slate-500 min-h-[220px] text-center px-4">
      <BarChart3 size={34} className="opacity-30" />
      <p className="text-sm font-medium">{message}</p>
      <p className="text-xs">Adjust or reset the filters to see data.</p>
    </div>
  );
}

function SelectField({ label, value, onChange, children }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
        {label}
      </span>
      <select
        value={value}
        onChange={onChange}
        className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
      >
        {children}
      </select>
    </label>
  );
}

function DateField({ label, value, onChange, min, max }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
        {label}
      </span>
      <input
        type="date"
        value={value}
        min={min}
        max={max}
        onChange={onChange}
        className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
      />
    </label>
  );
}

function SkeletonBlock({ className = '' }) {
  return <div className={`animate-pulse rounded-xl bg-slate-200/70 dark:bg-white/10 ${className}`} />;
}

function exportIncidents(records, scope) {
  const escapeCell = value => {
    const text = String(value ?? '');
    const escaped = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + escaped.replace(/"/g, '""') + '"';
  };
  const rows = [
    ['Incident ID', 'Type', 'Status', 'Barangay', 'Location', 'Date (UTC)'],
    ...records.map(record => [
      record.docId, record.type, record.status, record.barangay,
      record.location, record.timestamp?.toISOString() || '',
    ]),
  ];
  const csv = rows.map(row => row.map(escapeCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
  const download = document.createElement('a');
  download.href = url;
  download.download = 'isroute-incidents-' + (scope || 'bacolod') + '.csv';
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const DescriptiveAnalyticsPage = () => {
  const { isSuperAdmin, assignedBarangayPsgc, barangay } = useAuth();
  const scope = isSuperAdmin ? null : assignedBarangayPsgc || '';
  const [records, setRecords] = useState([]);
  const [activeAdminCount, setActiveAdminCount] = useState(0);
  const [filters, setFilters] = useState({ ...DEFAULT_FILTERS });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [warning, setWarning] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    setWarning(null);

    try {
      const [incidentResult, crimeResult] = await Promise.allSettled([
        apiService.getAnalyticsIncidents(scope),
        apiService.getAnalyticsCrimes(scope),
      ]);

      if (incidentResult.status === 'rejected' && crimeResult.status === 'rejected') {
        throw new Error(
          incidentResult.reason?.message
          || crimeResult.reason?.message
          || 'Unable to load incident records.',
        );
      }

      if (incidentResult.status === 'rejected' || crimeResult.status === 'rejected') {
        setWarning('Some incident sources could not be loaded. Figures reflect the available records only.');
      }

      const incidents = incidentResult.status === 'fulfilled' ? incidentResult.value : [];
      const crimes = crimeResult.status === 'fulfilled' ? crimeResult.value : [];
      setRecords(combineRecords(incidents, crimes));

      if (isSuperAdmin) {
        try {
          const admins = await apiService.getBrgyAdmins();
          setActiveAdminCount(admins.filter(isAccountActive).length);
        } catch {
          setActiveAdminCount(0);
        }
      }

      setLastUpdated(new Date());
    } catch (err) {
      console.error('Analytics load failed:', err);
      setError(err.message || 'Failed to load analytics data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isSuperAdmin, scope]);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const options = useMemo(() => getFilterOptions(records), [records]);

  const analytics = useMemo(
    () => buildAnalytics(records, filters, {
      totalBarangays: isSuperAdmin ? BARANGAYS.length : Number(Boolean(assignedBarangayPsgc)),
      activeAdminCount: isSuperAdmin ? activeAdminCount : Number(Boolean(assignedBarangayPsgc)),
    }),
    [records, filters, activeAdminCount, assignedBarangayPsgc, isSuperAdmin],
  );

  const setFilter = (key) => (event) => {
    const value = event.target.value;
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const resetFilters = () => setFilters({ ...DEFAULT_FILTERS });

  const yearLabel = filters.year === 'all' ? 'All years combined' : `Year ${filters.year}`;
  const hasAnyRecords = records.length > 0;
  const filteredEmpty = hasAnyRecords && analytics.summary.total === 0;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 mb-6">
        <div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-primary-600 dark:text-primary-400 mb-1">
            {isSuperAdmin ? 'Super Admin · Citywide Overview' : 'Barangay Admin'}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Descriptive Analytics
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {isSuperAdmin ? 'Bacolod City · ' + BARANGAYS.length + ' barangays' : barangay || 'No assigned barangay'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => exportIncidents(filterRecords(records, filters), scope)}
            disabled={loading || refreshing || analytics.summary.total === 0}
            className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 disabled:opacity-50 dark:border-white/10 dark:text-slate-200"
          >
            <Download size={15} /> Export incidents
          </button>
          {lastUpdated && (
            <span className="text-[11px] text-slate-400 dark:text-slate-500 hidden sm:block">
              Updated {lastUpdated.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={loading || refreshing}
            className="px-4 py-2.5 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-white hover:bg-slate-50 dark:hover:bg-white/10 transition-all text-sm font-medium flex items-center gap-2 disabled:opacity-60"
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {warning && (
        <div className="mb-5 flex items-start gap-3 p-4 rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300">
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          <p className="text-sm">{warning}</p>
        </div>
      )}

      {error ? (
        <div className="glass-card p-6 border border-red-200 dark:border-red-500/30 flex items-start gap-4">
          <AlertCircle className="text-red-500 flex-shrink-0 mt-0.5" size={22} />
          <div>
            <h3 className="font-bold text-slate-900 dark:text-white mb-1">Analytics could not be loaded</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">{error}</p>
            <button
              type="button"
              onClick={() => loadData(false)}
              className="px-4 py-2 rounded-xl bg-primary-500 hover:bg-primary-600 text-white text-sm font-semibold transition-colors"
            >
              Try again
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Filters */}
          <div className="glass-card p-5 mb-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <Filter size={15} className="text-primary-500" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Analytics Filters</h2>
              </div>
              <button
                type="button"
                onClick={resetFilters}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
              >
                <RotateCcw size={13} />
                Reset
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {isSuperAdmin && <SelectField label="Barangay" value={filters.barangay} onChange={setFilter('barangay')}>
                <option value="all">All Barangays</option>
                {BARANGAYS.map((barangay) => (
                  <option key={barangay.id} value={barangay.name}>{barangay.name}</option>
                ))}
              </SelectField>}

              <SelectField label="Year" value={filters.year} onChange={setFilter('year')}>
                <option value="all">All Years</option>
                {options.years.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </SelectField>

              <SelectField label="Month" value={filters.month} onChange={setFilter('month')}>
                <option value="all">All Months</option>
                {MONTH_LABELS.map((month, index) => (
                  <option key={month} value={String(index)}>{month}</option>
                ))}
              </SelectField>

              <SelectField label="Incident Status" value={filters.status} onChange={setFilter('status')}>
                <option value="all">All Statuses</option>
                {STATUS_GROUPS.map((group) => (
                  <option key={group.key} value={group.key}>{group.label}</option>
                ))}
              </SelectField>

              <SelectField label="Incident Type" value={filters.type} onChange={setFilter('type')}>
                <option value="all">All Types</option>
                {options.types.map((type) => (
                  <option key={type.value} value={type.value}>{type.label}</option>
                ))}
              </SelectField>

              <DateField label="Date From" value={filters.dateFrom} onChange={setFilter('dateFrom')} max={filters.dateTo || undefined} />
              <DateField label="Date To" value={filters.dateTo} onChange={setFilter('dateTo')} min={filters.dateFrom || undefined} />

              <div className="flex items-end">
                <div className="w-full px-3 py-2.5 rounded-xl border border-dashed border-slate-200 dark:border-white/10 text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">{numberFmt.format(analytics.summary.total)}</span>
                  {' '}record{analytics.summary.total === 1 ? '' : 's'} in scope
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-3">
              Every card and chart below uses these filters. The monthly trend always shows January–December and
              ignores only the month filter.
            </p>
          </div>

          {!loading && filteredEmpty && (
            <div className="mb-6 flex items-start gap-3 p-4 rounded-2xl border border-slate-200 dark:border-white/10 bg-white/60 dark:bg-white/5 text-slate-600 dark:text-slate-300">
              <Filter size={17} className="mt-0.5 text-primary-500" />
              <p className="text-sm">
                No incident records match the selected filters. Cards show zero and charts are empty until the
                filters are widened.
              </p>
            </div>
          )}

          {/* Summary cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6 gap-4 mb-6">
            <SummaryCard label="Total Reported" value={analytics.summary.total} hint="All records in scope" icon={BarChart3} accent="navy" loading={loading} />
            <SummaryCard label="Total Confirmed" value={analytics.summary.confirmed} hint="Active / verified / approved" icon={ShieldCheck} accent="blue" loading={loading} />
            <SummaryCard label="Total Resolved" value={analytics.summary.resolved} hint="Solved or resolved" icon={CheckCircle2} accent="green" loading={loading} />
            <SummaryCard label="Total Pending" value={analytics.summary.pending} hint="Pending / verify / under review" icon={Clock} accent="amber" loading={loading} />
            <SummaryCard label="Total Barangays" value={analytics.summary.totalBarangays} hint="Bacolod City" icon={Building2} accent="violet" loading={loading} />
            <SummaryCard label="Active Barangay Admins" value={analytics.summary.activeAdminCount} hint="Enabled administrator accounts" icon={Users} accent="cyan" loading={loading} />
          </div>

          {loading ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <SkeletonBlock className="lg:col-span-2 h-[380px]" />
                <SkeletonBlock className="h-[380px]" />
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <SkeletonBlock className="h-[380px]" />
                <SkeletonBlock className="lg:col-span-2 h-[380px]" />
              </div>
              <SkeletonBlock className="h-[300px]" />
            </div>
          ) : (
            <div className="space-y-6">
              {/* Row 1 — trends + day/night */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <ChartCard
                  title="Monthly Incident Trends"
                  subtitle={`Reported vs. resolved · ${yearLabel}`}
                  icon={Activity}
                  badge={`${MONTH_LABELS[0]}–${MONTH_LABELS[11]}`}
                  className="lg:col-span-2"
                >
                  {!analytics.hasTimestampData ? (
                    <ChartEmpty message="No dated incident records in the selected scope." />
                  ) : (
                    <>
                      <ResponsiveContainer width="100%" height={300}>
                        <ComposedChart data={analytics.monthlyTrend} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" vertical={false} />
                          <XAxis dataKey="month" {...AXIS} />
                          <YAxis allowDecimals={false} {...AXIS} />
                          <Tooltip
                            {...TT}
                            formatter={(value, name) => [`${numberFmt.format(value)}`, name]}
                          />
                          <Legend
                            iconType="circle"
                            wrapperStyle={{ fontSize: 12, color: '#94a3b8' }}
                            formatter={(value) => <span style={{ color: '#94a3b8' }}>{value}</span>}
                          />
                          <Bar dataKey="total" name="Reported" fill="#1e3a8a" radius={[5, 5, 0, 0]} maxBarSize={34} />
                          <Line
                            type="monotone"
                            dataKey="resolved"
                            name="Resolved"
                            stroke="#10b981"
                            strokeWidth={2.5}
                            dot={{ r: 3, fill: '#10b981', strokeWidth: 0 }}
                            activeDot={{ r: 5, strokeWidth: 0 }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                      {analytics.undated > 0 && (
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-2">
                          {analytics.undated} record{analytics.undated === 1 ? '' : 's'} without a timestamp are counted
                          in the summary but cannot be placed on the monthly axis.
                        </p>
                      )}
                    </>
                  )}
                </ChartCard>

                <DayNightChartCard
                  dayNight={analytics.dayNight}
                  timedTotal={analytics.timedTotal}
                  undated={analytics.undated}
                  tooltipOptions={TT}
                />
              </div>

              {/* Row 2 — types + status/resolution */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <ChartCard
                  title="Incidents by Type"
                  subtitle="Recorded categories in the current scope"
                  icon={BarChart3}
                >
                  {analytics.summary.total === 0 ? (
                    <ChartEmpty />
                  ) : (
                    <ResponsiveContainer width="100%" height={260}>
                      <BarChart
                        data={analytics.byType}
                        layout="vertical"
                        margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" horizontal={false} />
                        <XAxis type="number" allowDecimals={false} {...AXIS} />
                        <YAxis type="category" dataKey="name" width={116} interval={0} {...AXIS} />
                        <Tooltip {...TT} formatter={(value) => [`${numberFmt.format(value)} incidents`, 'Count']} />
                        <Bar dataKey="value" name="Incidents" radius={[0, 6, 6, 0]} maxBarSize={20}>
                          {analytics.byType.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </ChartCard>

                <ChartCard
                  title="Incident Status & Resolution Analysis"
                  subtitle="Mapped to the IsRoute status workflow"
                  icon={CheckCircle2}
                  className="lg:col-span-2"
                  badge={`${analytics.resolutionRate.toFixed(1)}% resolved`}
                >
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {analytics.statusBreakdown.map((group) => (
                      <div
                        key={group.key}
                        className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/60 dark:bg-white/[0.03] p-3"
                      >
                        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: group.color }} />
                          <span className="truncate">{group.name}</span>
                        </div>
                        <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
                          {numberFmt.format(group.value)}
                        </p>
                        <p className="text-[11px] text-slate-400 dark:text-slate-500">
                          {group.percentage.toFixed(1)}% of reported
                        </p>
                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-white/10 mt-2 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${Math.min(100, group.percentage)}%`, background: group.color }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-5">
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/20 bg-emerald-50/60 dark:bg-emerald-500/10 p-4">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                        Resolution Rate
                      </p>
                      <p className="text-3xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1 tabular-nums">
                        {analytics.resolutionRate.toFixed(1)}%
                      </p>
                      <p className="text-[11px] text-emerald-700/70 dark:text-emerald-300/70 mt-1">
                        Resolved ÷ total reported
                      </p>
                      <div className="h-2 rounded-full bg-emerald-200/70 dark:bg-emerald-500/20 mt-3 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${Math.min(100, analytics.resolutionRate)}%` }}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Confirmed Share
                      </p>
                      <p className="text-3xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
                        {analytics.summary.total > 0
                          ? ((analytics.summary.confirmed / analytics.summary.total) * 100).toFixed(1)
                          : '0.0'}%
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                        Confirmed ÷ total reported
                      </p>
                    </div>

                    <div className="rounded-xl border border-amber-200 dark:border-amber-500/20 bg-amber-50/60 dark:bg-amber-500/10 p-4">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        Awaiting Action
                      </p>
                      <p className="text-3xl font-extrabold text-amber-700 dark:text-amber-300 mt-1 tabular-nums">
                        {numberFmt.format(analytics.summary.pending)}
                      </p>
                      <p className="text-[11px] text-amber-700/70 dark:text-amber-300/70 mt-1">
                        Pending or under review
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-3">
                    Status mapping — pending: pending, verify, under review · confirmed: active, verified, approved,
                    confirmed · resolved: solved, resolved · archived/dismissed: archived, duplicated, fabricated.
                  </p>
                </ChartCard>
              </div>

              {/* Row 3 — barangay comparison */}
              <ChartCard
                title="Incidents by Barangay"
                subtitle="Reported incident counts per barangay in the current scope"
                icon={Building2}
                badge={analytics.byBarangay.length > 0 ? `${analytics.byBarangay.length} barangays` : undefined}
              >
                {analytics.byBarangay.length === 0 ? (
                  <ChartEmpty />
                ) : (
                  <div className="overflow-y-auto pr-1" style={{ maxHeight: 540 }}>
                    <div style={{ height: Math.max(240, analytics.byBarangay.length * 30) }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={analytics.byBarangay}
                          layout="vertical"
                          margin={{ top: 4, right: 28, left: 12, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" horizontal={false} />
                          <XAxis type="number" allowDecimals={false} {...AXIS} />
                          <YAxis type="category" dataKey="name" width={136} {...AXIS} />
                          <Tooltip {...TT} formatter={(value) => [`${numberFmt.format(value)} incidents`, 'Reported']} />
                          <Bar dataKey="count" name="Incidents" radius={[0, 6, 6, 0]} maxBarSize={18}>
                            {analytics.byBarangay.map((entry, index) => (
                              <Cell
                                key={entry.name}
                                fill={index === 0 ? '#1e3a8a' : index < 3 ? '#2563eb' : '#3b82f6'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}
              </ChartCard>

              {/* Row 4 — location analysis */}
              <ChartCard
                title="Incident Location Analysis"
                subtitle="Most frequently reported locations, grouped by barangay"
                icon={MapPin}
                badge={analytics.topLocations.length > 0 ? `Top ${analytics.topLocations.length}` : undefined}
              >
                {analytics.topLocations.length === 0 ? (
                  <ChartEmpty message="No location data in the current scope." />
                ) : (
                  <div className="overflow-x-auto -mx-1">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-[10px] uppercase tracking-widest text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-white/10">
                          <th className="text-left px-3 py-2.5 font-semibold w-10">#</th>
                          <th className="text-left px-3 py-2.5 font-semibold">Location</th>
                          <th className="text-left px-3 py-2.5 font-semibold">Barangay</th>
                          <th className="text-right px-3 py-2.5 font-semibold">Incidents</th>
                          <th className="text-right px-3 py-2.5 font-semibold w-28">Share</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {analytics.topLocations.map((entry, index) => (
                          <tr key={`${entry.barangay}-${entry.location}`} className="hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors">
                            <td className="px-3 py-2.5 text-slate-400 dark:text-slate-500 tabular-nums">{index + 1}</td>
                            <td className="px-3 py-2.5 font-medium text-slate-700 dark:text-slate-200 max-w-[360px]">
                              <span className="truncate block" title={entry.location}>{entry.location}</span>
                            </td>
                            <td className="px-3 py-2.5 text-slate-500 dark:text-slate-400">{entry.barangay}</td>
                            <td className="px-3 py-2.5 text-right font-semibold text-slate-900 dark:text-white tabular-nums">
                              {numberFmt.format(entry.count)}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center justify-end gap-2">
                                <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-primary-500"
                                    style={{ width: `${Math.min(100, entry.percentage)}%` }}
                                  />
                                </div>
                                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums w-12 text-right">
                                  {entry.percentage.toFixed(1)}%
                                </span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </ChartCard>
            </div>
          )}
        </>
      )}

      {loading && (
        <div className="flex items-center justify-center gap-2 text-slate-400 dark:text-slate-500 text-sm mt-6">
          <Loader2 size={16} className="animate-spin" />
          Loading citywide incident records…
        </div>
      )}
    </div>
  );
};

export default DescriptiveAnalyticsPage;
