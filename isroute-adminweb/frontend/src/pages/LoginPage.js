import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ROLES, isAdminRole, dashboardPathForRole } from '../utils/roles';

const ADMIN_TYPES = [
  {
    value: ROLES.BRGY_ADMIN,
    label: 'Admin Brgy',
    description: 'Barangay Administrator',
    icon: Building2,
    accent: 'border-blue-200 bg-blue-50 text-blue-600',
  },
  {
    value: ROLES.SUPER_ADMIN,
    label: 'Super Admin',
    description: 'Citywide System Administrator',
    icon: ShieldCheck,
    accent: 'border-violet-200 bg-violet-50 text-violet-600',
  },
];

/* ── Custom Admin Type dropdown ───────────────────────────────────────────────
 *  A native <select> cannot render the role icons/descriptions we need, so this
 *  is an accessible listbox button + animated panel.
 * ─────────────────────────────────────────────────────────────────────────── */
const AdminTypeDropdown = ({ value, onChange, disabled }) => {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, ADMIN_TYPES.findIndex((type) => type.value === value))
  );
  const containerRef = useRef(null);
  const triggerRef = useRef(null);
  const selected = ADMIN_TYPES.find((type) => type.value === value) || ADMIN_TYPES[0];
  const SelectedIcon = selected.icon;

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (open) {
      const index = ADMIN_TYPES.findIndex((type) => type.value === value);
      setActiveIndex(index >= 0 ? index : 0);
    }
  }, [open, value]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const selectOption = (option) => {
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (event) => {
    if (disabled) return;

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) {
          setOpen(true);
        } else {
          setActiveIndex((index) => (index + 1) % ADMIN_TYPES.length);
        }
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) {
          setOpen(true);
        } else {
          setActiveIndex((index) => (index - 1 + ADMIN_TYPES.length) % ADMIN_TYPES.length);
        }
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (open) {
          selectOption(ADMIN_TYPES[activeIndex]);
        } else {
          setOpen(true);
        }
        break;
      case 'Escape':
        setOpen(false);
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        break;
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        id="admin-type"
        ref={triggerRef}
        onClick={() => !disabled && setOpen((isOpen) => !isOpen)}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="admin-type-options"
        aria-label={`Admin Type: ${selected.label} — ${selected.description}`}
        className={`group flex w-full items-center gap-3 rounded-xl border bg-slate-50/80 px-4 py-3 text-left transition-all duration-200 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25 disabled:cursor-not-allowed disabled:opacity-60 ${
          open
            ? 'border-blue-500 bg-white ring-2 ring-blue-500/20'
            : 'border-slate-200 hover:border-blue-300 hover:bg-white'
        }`}
      >
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${selected.accent}`}>
          <SelectedIcon size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-800">{selected.label}</span>
          <span className="block truncate text-[11px] text-slate-500">{selected.description}</span>
        </span>
        <ChevronDown
          size={18}
          className={`shrink-0 text-slate-400 transition-all duration-200 group-hover:text-blue-500 ${
            open ? 'rotate-180 text-blue-500' : ''
          }`}
        />
      </button>

      {open && (
        <div
          id="admin-type-options"
          role="listbox"
          aria-label="Select admin type"
          className="animate-dropdownIn absolute z-30 mt-2 w-full overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10"
        >
          {ADMIN_TYPES.map((option, index) => {
            const Icon = option.icon;
            const isSelected = option.value === value;
            const isActive = index === activeIndex;

            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectOption(option)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 ${
                  isActive ? 'bg-blue-50' : 'bg-transparent'
                } ${isSelected ? 'ring-1 ring-inset ring-blue-200' : ''}`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${option.accent}`}>
                  <Icon size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-800">{option.label}</span>
                  <span className="block truncate text-[11px] text-slate-500">{option.description}</span>
                </span>
                {isSelected && <Check size={16} className="shrink-0 text-blue-600" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

const LoginPage = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [adminType, setAdminType] = useState(ROLES.BRGY_ADMIN);
  const [showPassword, setShowPassword] = useState(false);
  const { login, loading, error, clearError, token, role } = useAuth();
  const navigate = useNavigate();

  const dashboardPath = dashboardPathForRole(role);
  const hasValidRole = isAdminRole(role);

  // If a valid session is already present, send the admin to their dashboard.
  useEffect(() => {
    if (token && hasValidRole) {
      navigate(dashboardPath, { replace: true });
    }
  }, [token, hasValidRole, dashboardPath, navigate]);

  const handleLogin = async (event) => {
    event.preventDefault();
    clearError();

    const result = await login(email.trim(), password, adminType);
    if (result?.success) {
      navigate(dashboardPathForRole(result.role), { replace: true });
    }
  };

  const handleTextChange = (setter) => (event) => {
    if (error) clearError();
    setter(event.target.value);
  };

  const handleAdminTypeChange = (nextType) => {
    if (error) clearError();
    setAdminType(nextType);
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-slate-100 via-blue-50 to-slate-200 px-4 py-8 sm:py-12">
      {/* Decorative background */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-blue-300/25 blur-3xl" />
        <div className="absolute -bottom-40 -right-32 h-[28rem] w-[28rem] rounded-full bg-sky-300/25 blur-3xl" />
        <div className="absolute right-1/4 top-1/3 h-64 w-64 rounded-full bg-indigo-200/20 blur-3xl" />
        <div
          className="absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148,163,184,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.18) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />
      </div>

      <div className="animate-fadeIn relative z-10 w-full max-w-[27rem]">
        <div className="rounded-3xl border border-white/80 bg-white p-6 shadow-[0_30px_70px_-20px_rgba(30,64,175,0.28)] ring-1 ring-slate-900/5 sm:p-9">
          {/* Brand */}
          <header className="mb-6 text-center">
            <div className="relative mx-auto mb-3 w-fit sm:mb-4">
              <div className="absolute inset-0 scale-110 rounded-full bg-blue-500/10 blur-2xl" />
              <img
                src="/logo.png"
                alt="isROUTE Logo"
                className="relative mx-auto h-20 w-20 object-contain sm:h-28 sm:w-28"
              />
            </div>
            <h1 className="text-[15px] font-semibold tracking-tight text-slate-500">
              Admin Portal <span className="text-slate-300">—</span> Bacolod City
            </h1>
            <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-gradient-to-r from-blue-600 to-sky-400" />
          </header>

          <form onSubmit={handleLogin} className="space-y-5">
            {/* Admin Type */}
            <div>
              <label htmlFor="admin-type" className="mb-2 block text-sm font-semibold text-slate-700">
                Admin Type
              </label>
              <AdminTypeDropdown
                value={adminType}
                onChange={handleAdminTypeChange}
                disabled={loading}
              />
            </div>

            {/* Email */}
            <div>
              <label htmlFor="admin-email" className="mb-2 block text-sm font-semibold text-slate-700">
                Email Address
              </label>
              <div className="relative">
                <Mail
                  size={18}
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  id="admin-email"
                  type="email"
                  value={email}
                  onChange={handleTextChange(setEmail)}
                  autoComplete="email"
                  disabled={loading}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/80 py-3 pl-11 pr-4 text-sm text-slate-800 placeholder:text-slate-400 transition-all duration-200 hover:border-blue-300 hover:bg-white focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                  placeholder="admin@isroute.com"
                  required
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label htmlFor="admin-password" className="mb-2 block text-sm font-semibold text-slate-700">
                Password
              </label>
              <div className="relative">
                <Lock
                  size={18}
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={handleTextChange(setPassword)}
                  autoComplete="current-password"
                  disabled={loading}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/80 py-3 pl-11 pr-12 text-sm text-slate-800 placeholder:text-slate-400 transition-all duration-200 hover:border-blue-300 hover:bg-white focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                  placeholder="Enter password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  disabled={loading}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 transition-colors duration-200 hover:bg-slate-100 hover:text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:cursor-not-allowed disabled:opacity-60"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {/* Error */}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600"
              >
                <AlertCircle size={18} className="mt-0.5 shrink-0" />
                <span className="leading-snug">{error}</span>
              </div>
            )}

            {/* Sign In */}
            <button
              type="submit"
              disabled={loading}
              className="group relative mt-1 flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-gradient-to-r from-blue-600 via-blue-600 to-sky-500 px-4 py-3.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/25 transition-all duration-300 hover:-translate-y-0.5 hover:from-blue-700 hover:via-blue-600 hover:to-sky-600 hover:shadow-xl hover:shadow-blue-600/30 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:translate-y-0"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Authenticating...
                </>
              ) : (
                <>
                  <Lock size={16} />
                  Sign In
                </>
              )}
            </button>
          </form>

          <p className="mt-5 flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-400">
            <ShieldCheck size={13} />
            Secure, role-based access control
          </p>
        </div>

        <p className="mt-5 text-center text-[11px] font-medium text-slate-400">
          isROUTE · Bacolod City Incident Reporting System
        </p>
      </div>
    </div>
  );
};

export default LoginPage;
