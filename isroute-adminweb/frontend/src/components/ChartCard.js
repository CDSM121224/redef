import React from 'react';
import { BarChart3 } from 'lucide-react';

export default function ChartCard({ title, subtitle, icon: Icon = BarChart3, children, className = '', badge }) {
  return (
    <section className={`glass-card p-5 sm:p-6 ${className}`}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="p-2 rounded-xl bg-primary-500/10 text-primary-600 dark:text-primary-400 shrink-0">
            <Icon size={18} />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight leading-tight">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>
        {badge && (
          <span className="shrink-0 px-2.5 py-1 rounded-full bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 text-[11px] font-semibold">
            {badge}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}
