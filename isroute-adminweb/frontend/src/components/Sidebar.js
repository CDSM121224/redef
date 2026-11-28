import React from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { dashboardPathForRole } from '../utils/roles';
import {
  BarChart3, MapPin, Briefcase, Sun, Moon, Shield, History, Building2, LogOut, Users, ClipboardCheck,
} from 'lucide-react';

const Sidebar = () => {
  const { logout, admin, barangay, adminName, isSuperAdmin } = useAuth();
  const { isDarkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const linkClass = (active, extra = '') =>
    `flex items-center gap-3 px-3 md:px-4 py-3 rounded-xl transition-all duration-300 ease-out group justify-center md:justify-start ${
      active
        ? 'bg-primary-500/10 dark:bg-primary-500/20 text-primary-600 dark:text-primary-400 border-r-4 border-primary-500'
        : 'text-slate-500 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'
    } ${extra}`;

  const iconClass = (active) =>
    active ? 'text-primary-500' : 'group-hover:text-primary-400 transition-colors';

  // Display name: for super admin use "Super Admin", for brgy admin the barangay.
  const displayTitle = isSuperAdmin
    ? 'Super Admin'
    : barangay
      ? `Brgy. ${barangay}`
      : (admin?.email?.split('@')[0] || 'IsRoute');

  const dashboardPath = dashboardPathForRole(isSuperAdmin ? 'super_admin' : 'brgy_admin');

  const displaySubtitle = isSuperAdmin
    ? (adminName || 'Citywide Access')
    : adminName
      ? adminName
      : (admin?.email || '');

  const navItems = isSuperAdmin
    ? [
        {
          to: '/super-admin/dashboard',
          label: 'Dashboard / Descriptive Analytics',
          shortLabel: 'Analytics',
          icon: BarChart3,
          match: (path) => path === '/super-admin/dashboard' || path === dashboardPath,
        },
        {
          to: '/brgy-admins',
          label: 'Manage Barangay Accounts',
          shortLabel: 'Accounts',
          icon: Building2,
          match: (path) => path === '/brgy-admins',
        },
        { to: '/map', label: 'Live Map View', shortLabel: 'Map', icon: MapPin, match: path => path === '/map' },
        { to: '/activity-logs', label: 'Activity Logs', shortLabel: 'Logs', icon: History, match: path => path === '/activity-logs' },
      ]
    : [
        {
          to: dashboardPath,
          label: 'Dashboard',
          shortLabel: 'Dashboard',
          icon: BarChart3,
          match: (path) => path === dashboardPath || path === '/dashboard',
        },
        {
          to: '/incidents',
          label: 'Incident Management',
          shortLabel: 'Incidents',
          icon: Briefcase,
          match: (path) => path === '/incidents' || path.startsWith('/incidents/'),
        },
        {
          to: '/fabricated-reports',
          label: 'Fabricated Report Reviews',
          shortLabel: 'Report Reviews',
          icon: ClipboardCheck,
          match: (path) => path === '/fabricated-reports',
        },
        {
          to: '/map',
          label: 'Live Map View',
          shortLabel: 'Map',
          icon: MapPin,
          match: (path) => path === '/map',
        },
        {
          to: '/tanod-accounts',
          label: 'Manage Tanod Accounts',
          shortLabel: 'Tanod Accounts',
          icon: Users,
          match: path => path === '/tanod-accounts',
        },
        {
          to: '/activity-logs',
          label: 'Activity Logs',
          shortLabel: 'Logs',
          icon: History,
          match: (path) => path === '/activity-logs',
        },
      ];

  return (
    <aside className="glass-panel w-20 md:w-64 shrink-0 min-h-screen flex flex-col relative z-20 shadow-2xl">
      {/* Brand */}
      <div className="p-3 md:p-6 border-b border-slate-200 dark:border-white/10 relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-primary-500 to-accent-500" />
        <div className="flex items-center gap-3 justify-center md:justify-start">
          <img src="/logo.png" alt="IsRoute logo" className="w-10 h-10 object-contain rounded-lg shrink-0" />
          <div className="min-w-0 hidden md:block">
            <h1 className="text-xl font-bold text-gradient leading-tight">IsRoute</h1>
            <p className="text-primary-500 dark:text-primary-400 text-[11px] font-bold tracking-wider uppercase truncate">
              {displayTitle}
            </p>
            {displaySubtitle && (
              <p className="text-slate-400 dark:text-slate-500 text-[10px] truncate mt-0.5">
                {displaySubtitle}
              </p>
            )}
          </div>
        </div>

        {/* Role badge */}
        <div className="mt-3 hidden md:block">
          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase ${
            isSuperAdmin
              ? 'bg-violet-100 dark:bg-violet-500/20 text-violet-600 dark:text-violet-400'
              : 'bg-primary-100 dark:bg-primary-500/20 text-primary-600 dark:text-primary-400'
          }`}>
            {isSuperAdmin ? <Shield size={9} /> : <Building2 size={9} />}
            {isSuperAdmin ? 'Super Admin' : 'Barangay Admin'}
          </span>
        </div>
      </div>

      <nav className="flex-1 p-2 md:p-4 space-y-1 mt-2">
        <p className="hidden md:block text-[9px] font-bold text-slate-400 dark:text-slate-600 uppercase tracking-widest px-4 mb-2">
          {isSuperAdmin ? 'Super Admin Modules' : 'Navigation'}
        </p>

        {navItems.map(({ to, label, shortLabel, icon: Icon, match }) => {
          const active = match(location.pathname);
          return (
            <Link
              key={to}
              to={to}
              title={shortLabel}
              className={linkClass(active)}
            >
              <Icon size={20} className={`shrink-0 ${iconClass(active)}`} />
              <span className="font-medium hidden md:inline text-sm leading-tight">{label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="p-2 md:p-4 border-t border-slate-200 dark:border-white/10 m-2 md:m-4 rounded-xl bg-slate-50 dark:bg-white/5 backdrop-blur-sm flex flex-col gap-2">
        <button
          type="button"
          onClick={toggleTheme}
          title={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="flex items-center justify-center md:justify-start gap-3 w-full px-2 md:px-4 py-3 bg-slate-200 dark:bg-white/10 hover:bg-slate-300 dark:hover:bg-white/20 text-slate-700 dark:text-slate-300 rounded-xl transition-all duration-300 font-medium group"
        >
          {isDarkMode ? <Sun size={20} className="text-yellow-400 shrink-0" /> : <Moon size={20} className="text-slate-600 shrink-0" />}
          <span className="hidden md:inline text-sm">{isDarkMode ? 'Light Mode' : 'Dark Mode'}</span>
        </button>

        <button
          type="button"
          onClick={handleLogout}
          title="Logout"
          className="flex items-center justify-center md:justify-start gap-3 w-full px-2 md:px-4 py-3 bg-red-50 dark:bg-red-500/10 hover:bg-red-100 dark:hover:bg-red-500/20 text-red-600 dark:text-red-400 rounded-xl transition-all duration-300 font-medium group"
        >
          <LogOut size={20} className="shrink-0 group-hover:-translate-x-1 transition-transform" />
          <span className="hidden md:inline text-sm">Logout</span>
        </button>
      </div>
    </aside>
  );
};

export default Sidebar;
