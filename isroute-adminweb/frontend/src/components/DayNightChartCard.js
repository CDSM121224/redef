import React from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { PieChart as PieChartIcon } from 'lucide-react';
import ChartCard from './ChartCard';

const numberFmt = new Intl.NumberFormat('en-PH');

export default function DayNightChartCard({ dayNight, timedTotal, undated, tooltipOptions }) {
  return (
    <ChartCard title="Daytime vs. Nighttime" subtitle="Distribution by time of incident" icon={PieChartIcon} className="min-w-0">
      {timedTotal === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 min-h-[220px] text-center text-slate-400 dark:text-slate-500">
          <PieChartIcon size={34} className="opacity-30" />
          <p className="text-sm font-medium">No incident timestamps available.</p>
        </div>
      ) : (
        <>
          <ResponsiveContainer width="100%" height={240}>
            <PieChart>
              <Pie data={dayNight} dataKey="value" nameKey="name" innerRadius={58} outerRadius={92} paddingAngle={3} stroke="none">
                {dayNight.map(({ name, color }) => <Cell key={name} fill={color} />)}
              </Pie>
              <Tooltip
                {...tooltipOptions}
                formatter={(value, name) => [`${numberFmt.format(value)} incident${value === 1 ? '' : 's'}`, name]}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="grid grid-cols-2 gap-3 mt-1">
            {dayNight.map(({ name, value, color }) => (
              <div key={name} className="rounded-xl border border-slate-200 dark:border-white/10 p-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color }} />
                  {name}
                </div>
                <p className="text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{numberFmt.format(value)}</p>
                <p className="text-[11px] text-slate-400 dark:text-slate-500">{((value / timedTotal) * 100).toFixed(1)}%</p>
              </div>
            ))}
          </div>
        </>
      )}
      <p className="text-[11px] text-slate-400 dark:text-slate-500 text-center mt-3">
        Daytime 6:00 AM–5:59 PM · Nighttime 6:00 PM–5:59 AM (PHT)
      </p>
      {undated > 0 && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400 text-center mt-1">
          {undated} record{undated === 1 ? '' : 's'} without a timestamp excluded.
        </p>
      )}
    </ChartCard>
  );
}
