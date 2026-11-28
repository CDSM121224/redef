import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  UserPlus, Users, RefreshCw, Shield, ShieldOff, ShieldCheck,
  Eye, EyeOff, KeyRound, CheckCircle, XCircle, Loader2,
  Mail, User, Lock, AlertCircle, Search, Building2, Edit3,
  ChevronLeft, ChevronRight, Filter, X,
} from 'lucide-react';
import { apiService } from '../services/apiService';
import { logActivity, ACTIONS } from '../services/activityLogger';
import { useAuth } from '../context/AuthContext';
import { BARANGAYS } from '../data/barangays';
import { Link } from 'react-router-dom';
import { ROLES, isAccountActive } from '../utils/roles';

const PAGE_SIZE = 8;

// ── Utility ──────────────────────────────────────────────────────────────────
const formatDate = (val) => {
  if (!val) return '—';
  try {
    const d = val instanceof Date ? val : new Date(val);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return '—';
  }
};

const generatePassword = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%&';
  return Array.from({ length: 14 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
};

// ── Toast ─────────────────────────────────────────────────────────────────────
function Toast({ message, type, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 4500);
    return () => clearTimeout(t);
  }, [onClose]);

  const bg = type === 'success'
    ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
    : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/20 text-red-700 dark:text-red-300';

  return (
    <div className={`fixed top-6 right-6 z-[60] flex items-center gap-3 px-5 py-4 rounded-2xl border shadow-xl backdrop-blur-sm max-w-md ${bg}`}>
      {type === 'success' ? <CheckCircle size={18} className="shrink-0" /> : <XCircle size={18} className="shrink-0" />}
      <span className="font-medium text-sm">{message}</span>
      <button type="button" onClick={onClose} className="ml-2 opacity-60 hover:opacity-100 transition-opacity" aria-label="Dismiss">
        <X size={15} />
      </button>
    </div>
  );
}

// ── Confirmation dialog (sensitive actions) ─────────────────────────────────
const CONFIRM_TONES = {
  primary: 'bg-primary-500 hover:bg-primary-600 text-white shadow-primary-500/20',
  warning: 'bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/20',
  success: 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-emerald-500/20',
  danger: 'bg-red-500 hover:bg-red-600 text-white shadow-red-500/20',
};

function ConfirmDialog({ title, message, confirmLabel, tone = 'primary', loading, onConfirm, onCancel }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="glass-panel w-full max-w-md rounded-3xl p-7 shadow-2xl">
        <div className="flex items-start gap-3 mb-4">
          <div className="p-2.5 rounded-2xl bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0">
            <AlertCircle size={22} />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">{message}</p>
          </div>
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors font-medium text-sm disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`flex-1 py-2.5 rounded-xl font-semibold text-sm transition-colors shadow-lg disabled:opacity-60 flex items-center justify-center gap-2 ${CONFIRM_TONES[tone] || CONFIRM_TONES.primary}`}
          >
            {loading && <Loader2 size={15} className="animate-spin" />}
            {loading ? 'Please wait…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Create / Edit Barangay Admin Modal ───────────────────────────────────────
function BrgyAdminModal({ existing, existingEmails, occupied, onClose, onSaved }) {
  const isEdit = Boolean(existing);
  const [form, setForm] = useState({
    fullName: existing?.name || '',
    email: existing?.email || '',
    password: '',
    psgc: existing?.assignedBarangayPsgc || '',
    status: existing && !isAccountActive(existing) ? 'inactive' : 'active',
  });
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const handleGenerate = () => {
    const password = generatePassword();
    setForm((current) => ({ ...current, password }));
    setShowPass(true);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');

    const cleanName = form.fullName.trim();
    const cleanEmail = form.email.trim().toLowerCase();

    if (!cleanName) return setError('Full name is required.');
    if (!isEdit && !form.psgc) return setError('Please select an assigned barangay.');
    if (!isEdit && !cleanEmail) return setError('Email address is required.');
    if (!isEdit && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return setError('Please enter a valid email address.');
    if (!isEdit && !form.password) return setError('A secure password is required.');
    if (!isEdit && form.password.length < 8) return setError('Password must be at least 8 characters.');
    if (!isEdit && existingEmails.includes(cleanEmail)) return setError('An account with that email already exists.');

    const selectedBrgy = BARANGAYS.find(({ psgc }) => psgc === form.psgc);
    if (form.psgc && !selectedBrgy) return setError('Invalid barangay selected.');

    setLoading(true);
    try {
      if (isEdit) {
        if (form.psgc && form.psgc !== existing.assignedBarangayPsgc) {
          await apiService.assignBarangayAdmin({
            uid: existing.uid, psgc: form.psgc, expectedAssignedUid: null,
            expectedPreviousPsgc: existing.assignedBarangayPsgc || null, fullName: cleanName,
          });
        } else {
          await apiService.updateBrgyAdmin(existing.uid, { fullName: cleanName });
        }
        logActivity(ACTIONS.EDIT_BRGY_ADMIN, 'Barangay Admin edited: ' + cleanName, {
          relatedId: existing.uid,
          newValue: { name: cleanName, barangay: selectedBrgy?.name || null },
        });
        onSaved(`Barangay Admin "${cleanName}" updated successfully.`);
      } else {
        await apiService.createBrgyAdmin({
          fullName: cleanName,
          email: cleanEmail,
          password: form.password,
          psgc: form.psgc,
          status: form.status,
        });
        logActivity(ACTIONS.CREATE_BRGY_ADMIN, `Barangay Admin created: ${cleanName} for ${selectedBrgy.name}`, {
          newValue: {
            name: cleanName,
            email: cleanEmail,
            barangay: selectedBrgy.name,
            status: form.status,
          },
        });
        onSaved(`Barangay Admin for ${selectedBrgy.name} created successfully.`);
      }
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to save account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm overflow-y-auto">
      <div className="glass-panel w-full max-w-lg rounded-3xl p-6 sm:p-8 shadow-2xl my-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-3 bg-primary-500/10 dark:bg-primary-500/20 rounded-2xl">
            {isEdit ? <Edit3 size={22} className="text-primary-500" /> : <UserPlus size={22} className="text-primary-500" />}
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              {isEdit ? 'Edit Barangay Account' : 'Create Barangay Account'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-gray-400">
              {isEdit ? `Editing the account for ${existing.barangay || 'this barangay'}` : 'Set up a Barangay Administrator account'}
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl flex items-center gap-2 text-red-600 dark:text-red-400 text-sm">
            <AlertCircle size={16} className="shrink-0" />
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Full Name */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">
              Full Name
            </label>
            <div className="relative">
              <User size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={form.fullName}
                onChange={set('fullName')}
                placeholder="e.g. Juan Dela Cruz"
                autoComplete="off"
                required
                className="w-full pl-9 pr-4 py-3 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white placeholder-slate-400 text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
              />
            </div>
          </div>

          {/* Email — new accounts only */}
          {!isEdit && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="email"
                  value={form.email}
                  onChange={set('email')}
                  placeholder="admin@example.com"
                  autoComplete="off"
                  required
                  className="w-full pl-9 pr-4 py-3 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white placeholder-slate-400 text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
                />
              </div>
            </div>
          )}

          {/* Assigned Barangay */}
          <div>
            <label htmlFor="assigned-barangay" className="block text-xs font-semibold text-slate-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">
              Assigned Barangay
            </label>
            <div className="relative">
              <Building2 size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <select
                id="assigned-barangay"
                value={form.psgc}
                onChange={set('psgc')}
                required={!isEdit}
                className="w-full pl-9 pr-4 py-3 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none appearance-none"
              >
                <option value="" disabled>— Select a Barangay —</option>
                {BARANGAYS.map(({ psgc, name }) => {
                  const taken = occupied.has(psgc) && occupied.get(psgc) !== existing?.uid;
                  return <option key={psgc} value={psgc} disabled={taken}>{name}{taken ? ' (Assigned)' : ''}</option>;
                })}
              </select>
            </div>
          </div>

          <p className="-mt-1 text-xs text-slate-500 dark:text-slate-400">Use <Link to="/barangay-boundaries" className="underline">Barangay Boundaries</Link> to replace another barangay’s administrator.</p>

          {/* Role — fixed */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">
              Account Role
            </label>
            <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-200/60 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 text-sm">
              <ShieldCheck size={16} className="text-primary-500 shrink-0" />
              <span className="font-semibold">Barangay Admin</span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">— assigned automatically</span>
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
              Super Admin privileges can never be granted from this page.
            </p>
          </div>

          {/* Account Status — new accounts only */}
          {!isEdit && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">
                Account Status
              </label>
              <select
                value={form.status}
                onChange={set('status')}
                className="w-full px-4 py-3 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
              >
                <option value="active">Active — can sign in immediately</option>
                <option value="inactive">Inactive — sign-in blocked until activated</option>
              </select>
            </div>
          )}

          {/* Secure password — new accounts only */}
          {!isEdit && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">
                Secure Password
              </label>
              <div className="relative">
                <Lock size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type={showPass ? 'text' : 'password'}
                  value={form.password}
                  onChange={set('password')}
                  placeholder="Min. 8 characters"
                  autoComplete="new-password"
                  required
                  className="w-full pl-9 pr-20 py-3 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white placeholder-slate-400 text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((value) => !value)}
                  className="absolute right-10 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
                <button
                  type="button"
                  onClick={handleGenerate}
                  title="Generate a strong password"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-primary-500 transition-colors"
                >
                  <KeyRound size={15} />
                </button>
              </div>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                Passwords are hashed by Firebase Authentication and never stored in the database in plain text.
              </p>
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors font-medium text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-3 rounded-xl bg-primary-500 hover:bg-primary-600 text-white font-semibold text-sm transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {loading && <Loader2 size={16} className="animate-spin" />}
              {loading ? 'Saving…' : (isEdit ? 'Save Changes' : 'Create Account')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
const ManageBarangayAdminsPage = () => {
  const { admin: currentAdmin } = useAuth();
  const currentUid = currentAdmin?.id || null;

  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [barangayFilter, setBarangayFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [editingAccount, setEditingAccount] = useState(null);
  const [actionLoading, setActionLoading] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type, key: Date.now() });
  }, []);

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiService.getAdmins();
      setAccounts(data);
    } catch (err) {
      showToast(err.message || 'Failed to load accounts.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  // This page manages Barangay Administrators only. Super Admin profiles are
  // never listed or editable here.
  const brgyAccounts = useMemo(
    () => accounts.filter((account) => account.role === ROLES.BRGY_ADMIN),
    [accounts],
  );

  const occupied = useMemo(() => new Map(brgyAccounts.filter(account => account.assignedBarangayPsgc)
    .map(account => [account.assignedBarangayPsgc, account.uid])), [brgyAccounts]);

  const existingEmails = useMemo(
    () => accounts.map((account) => String(account.email || '').toLowerCase()).filter(Boolean),
    [accounts],
  );

  const activeCount = brgyAccounts.filter(isAccountActive).length;
  const inactiveCount = brgyAccounts.length - activeCount;
  const assignedBarangays = new Set(
    brgyAccounts.map((account) => account.assignedBarangayPsgc).filter(Boolean),
  ).size;

  const filteredAccounts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return brgyAccounts.filter((account) => {
      const active = isAccountActive(account);
      if (barangayFilter !== 'all' && (account.assignedBarangayPsgc || 'unassigned') !== barangayFilter) return false;
      if (statusFilter !== 'all' && (statusFilter === 'active') !== active) return false;
      if (!query) return true;

      return (
        String(account.name || '').toLowerCase().includes(query)
        || String(account.email || '').toLowerCase().includes(query)
        || String(account.barangay || '').toLowerCase().includes(query)
        || (active ? 'active' : 'inactive').includes(query)
        || 'barangay admin'.includes(query)
      );
    });
  }, [brgyAccounts, searchQuery, barangayFilter, statusFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredAccounts.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageAccounts = filteredAccounts.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, barangayFilter, statusFilter]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const hasFilters = Boolean(searchQuery.trim()) || barangayFilter !== 'all' || statusFilter !== 'all';

  const clearFilters = () => {
    setSearchQuery('');
    setBarangayFilter('all');
    setStatusFilter('all');
  };

  const requestToggleStatus = (account) => {
    const active = isAccountActive(account);
    setConfirm({
      title: active ? 'Deactivate this account?' : 'Activate this account?',
      message: active
        ? `${account.name || 'This administrator'} (${account.barangay || 'Unassigned'}) will be blocked from signing in immediately. Existing incident records are not affected.`
        : `${account.name || 'This administrator'} (${account.barangay || 'Unassigned'}) will regain access to the Barangay Admin portal.`,
      confirmLabel: active ? 'Deactivate Account' : 'Activate Account',
      tone: active ? 'warning' : 'success',
      action: async () => {
        setActionLoading(account.uid);
        try {
          await apiService.setAdminStatus(account.uid, !active);
          logActivity(
            active ? ACTIONS.DEACTIVATE_BRGY_ADMIN : ACTIONS.ACTIVATE_BRGY_ADMIN,
            `${active ? 'Deactivated' : 'Activated'} Barangay Admin: ${account.name} (${account.barangay})`,
            { relatedId: account.uid, newValue: { status: active ? 'inactive' : 'active' } },
          );
          setAccounts((current) => current.map((item) => (
            item.uid === account.uid
              ? { ...item, isActive: !active, status: active ? 'inactive' : 'active' }
              : item
          )));
          showToast(`Account ${active ? 'deactivated' : 'activated'} successfully.`);
        } finally {
          setActionLoading(null);
        }
      },
    });
  };

  const requestResetPassword = (account) => {
    setConfirm({
      title: 'Send a password reset link?',
      message: `Firebase will email a secure reset link to ${account.email}. The current password is never displayed or stored in plain text. Only the account owner can complete the reset.`,
      confirmLabel: 'Send Reset Email',
      tone: 'primary',
      action: async () => {
        setActionLoading(`${account.uid}_reset`);
        try {
          await apiService.resetBrgyAdminPassword(account.uid);
          logActivity(ACTIONS.RESET_BRGY_ADMIN_PASSWORD, `Password reset sent for: ${account.name} (${account.barangay})`, {
            relatedId: account.uid,
          });
          showToast(`Password reset email sent to ${account.email}.`);
        } finally {
          setActionLoading(null);
        }
      },
    });
  };

  const handleConfirm = async () => {
    if (!confirm) return;
    setConfirmLoading(true);
    try {
      await confirm.action();
      setConfirm(null);
    } catch (err) {
      showToast(err.message || 'The action could not be completed.', 'error');
    } finally {
      setConfirmLoading(false);
    }
  };

  const openCreateModal = () => {
    setEditingAccount(null);
    setShowModal(true);
  };

  const openEditModal = (account) => {
    setEditingAccount(account);
    setShowModal(true);
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto">
      {toast && (
        <Toast
          key={toast.key}
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          tone={confirm.tone}
          loading={confirmLoading}
          onConfirm={handleConfirm}
          onCancel={() => { if (!confirmLoading) setConfirm(null); }}
        />
      )}

      {showModal && (
        <BrgyAdminModal
          existing={editingAccount}
          existingEmails={existingEmails}
          occupied={occupied}
          onClose={() => { setShowModal(false); setEditingAccount(null); }}
          onSaved={(message) => { showToast(message); fetchAccounts(); }}
        />
      )}

      {/* Header */}
      <div className="mb-6">
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-primary-500/10 dark:bg-primary-500/20 rounded-2xl shrink-0">
              <Building2 size={24} className="text-primary-500" />
            </div>
            <div>
              <p className="text-[11px] font-bold tracking-widest uppercase text-primary-600 dark:text-primary-400 mb-1">
                Super Admin
              </p>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                Manage Barangay Accounts
              </h1>
              <p className="text-slate-500 dark:text-gray-400 text-sm mt-1 max-w-2xl">
                Create and manage Barangay Administrator accounts for Bacolod City.
                Every account is scoped to its assigned barangay.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={fetchAccounts}
              disabled={loading}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 text-slate-700 dark:text-white hover:bg-slate-50 dark:hover:bg-white/10 transition-all text-sm font-medium flex items-center gap-2 disabled:opacity-60"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              disabled={loading}
              className="px-5 py-2.5 rounded-xl bg-primary-500 hover:bg-primary-600 text-white font-semibold text-sm transition-colors flex items-center gap-2 shadow-lg shadow-primary-500/20"
            >
              <UserPlus size={16} />
              Add Barangay Admin
            </button>
          </div>
        </div>

      {/* Summary badges */}
        <div className="flex gap-2.5 mt-4 flex-wrap">
          <span className="px-3 py-1.5 rounded-xl bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-400 text-xs font-semibold border border-primary-200 dark:border-primary-500/20">
            {brgyAccounts.length} Barangay Admin{brgyAccounts.length === 1 ? '' : 's'}
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-xs font-semibold border border-emerald-200 dark:border-emerald-500/20">
            {activeCount} Active
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-500/10 text-slate-600 dark:text-slate-400 text-xs font-semibold border border-slate-200 dark:border-slate-500/20">
            {inactiveCount} Inactive
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-400 text-xs font-semibold border border-violet-200 dark:border-violet-500/20">
            {assignedBarangays} Barangay{assignedBarangays === 1 ? '' : 's'} Assigned
          </span>
        </div>
      </div>

      {/* Filters */}
      <div className="glass-card p-4 mb-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <Filter size={14} className="text-primary-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Search &amp; Filter</h2>
          </div>
          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            >
              <X size={13} />
              Clear filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search by name, email, barangay, or status…"
              className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white placeholder-slate-400 text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
            />
          </div>

          <select
            value={barangayFilter}
            onChange={(event) => setBarangayFilter(event.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
          >
            <option value="all">All Barangays</option>
            <option value="unassigned">Unassigned</option>
            {BARANGAYS.map(({ psgc, name }) => (
              <option key={psgc} value={psgc}>{name}</option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="glass-card overflow-hidden rounded-2xl">
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="text-center">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-500 mx-auto mb-3" />
              <p className="text-slate-500 dark:text-gray-400 text-sm">Loading administrator accounts…</p>
            </div>
          </div>
        ) : filteredAccounts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-slate-400 dark:text-gray-500 px-4 text-center">
            <Users size={40} className="opacity-30" />
            <p className="font-medium text-slate-600 dark:text-slate-300">
              {hasFilters ? 'No accounts match your filters' : 'No Barangay Administrators yet'}
            </p>
            <p className="text-sm max-w-sm">
              {hasFilters
                ? 'Try a different name, barangay, or status, or clear the filters.'
                : 'Create the first Barangay Administrator account to get started.'}
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
              >
                Clear Filters
              </button>
            ) : (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-2 px-4 py-2 rounded-xl bg-primary-500 text-white text-sm font-medium hover:bg-primary-600 transition-colors"
              >
                Create the first account
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/10 text-slate-500 dark:text-gray-400 text-[11px] tracking-widest uppercase bg-slate-50/50 dark:bg-white/[0.02]">
                  <th className="text-left p-4 font-semibold">Barangay</th>
                  <th className="text-left p-4 font-semibold">Administrator</th>
                  <th className="text-left p-4 font-semibold">Role</th>
                  <th className="text-left p-4 font-semibold">Email</th>
                  <th className="text-left p-4 font-semibold">Status</th>
                  <th className="text-left p-4 font-semibold">Date Created</th>
                  <th className="text-right p-4 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {pageAccounts.map((account) => {
                  const active = isAccountActive(account);
                  const isSelf = account.uid === currentUid;
                  const busy = actionLoading === account.uid;
                  const resetting = actionLoading === `${account.uid}_reset`;

                  return (
                    <tr key={account.uid} className="hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors group">
                      <td className="p-4">
                        <div className="flex items-center gap-2">
                          <div className="p-1.5 rounded-lg bg-primary-50 dark:bg-primary-500/10">
                            <Building2 size={14} className="text-primary-500" />
                          </div>
                          <span className="font-semibold text-slate-900 dark:text-white text-sm">
                            {account.assignedBarangayName || 'Unassigned'}
                          </span>
                        </div>
                      </td>

                      <td className="p-4">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-primary-500/20 flex items-center justify-center text-primary-600 dark:text-primary-400 text-xs font-bold flex-shrink-0">
                            {(account.name || '?')[0].toUpperCase()}
                          </div>
                          <span className="text-sm font-medium text-slate-700 dark:text-gray-300">
                            {account.name || '—'}
                            {isSelf && (
                              <span className="ml-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                You
                              </span>
                            )}
                          </span>
                        </div>
                      </td>

                      <td className="p-4">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-200 dark:border-primary-500/20">
                          <ShieldCheck size={11} />
                          Barangay Admin
                        </span>
                      </td>

                      <td className="p-4">
                        <span className="text-xs text-slate-500 dark:text-gray-400 font-mono">
                          {account.email || '—'}
                        </span>
                      </td>

                      <td className="p-4">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                          active
                            ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20'
                            : 'bg-slate-50 dark:bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-500/20'
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                          {active ? 'Active' : 'Inactive'}
                        </span>
                      </td>

                      <td className="p-4 text-sm text-slate-500 dark:text-gray-400">
                        {formatDate(account.createdAt)}
                      </td>

                      <td className="p-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(account)}
                            disabled={isSelf}
                            title={isSelf ? 'Edit your own Super Admin profile from another module' : 'Edit account'}
                            className="p-2 rounded-lg text-slate-400 hover:text-primary-500 hover:bg-primary-50 dark:hover:bg-primary-500/10 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <Edit3 size={15} />
                          </button>

                          <button
                            type="button"
                            onClick={() => requestToggleStatus(account)}
                            disabled={isSelf || busy}
                            title={isSelf ? 'You cannot deactivate your own account' : active ? 'Deactivate account' : 'Activate account'}
                            className={`p-2 rounded-lg transition-all ${
                              active
                                ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-500/10'
                                : 'text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-500/10'
                            } disabled:opacity-30 disabled:cursor-not-allowed`}
                          >
                            {busy ? <Loader2 size={15} className="animate-spin" /> : active ? <ShieldOff size={15} /> : <Shield size={15} />}
                          </button>

                          <button
                            type="button"
                            onClick={() => requestResetPassword(account)}
                            disabled={resetting}
                            title="Send secure password reset email"
                            className="p-2 rounded-lg text-slate-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-all disabled:opacity-50"
                          >
                            {resetting ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      {!loading && filteredAccounts.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mt-4">
          <p className="text-xs text-slate-400 dark:text-gray-500">
            Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredAccounts.length)} of{' '}
            {filteredAccounts.length} account{filteredAccounts.length === 1 ? '' : 's'}
            {hasFilters ? ` (filtered from ${brgyAccounts.length})` : ''}
          </p>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={safePage <= 1}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
            >
              <ChevronLeft size={14} />
              Prev
            </button>

            <span className="px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
              Page {safePage} of {pageCount}
            </span>

            <button
              type="button"
              onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
              disabled={safePage >= pageCount}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
            >
              Next
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ManageBarangayAdminsPage;
