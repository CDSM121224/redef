import React, { useState, useEffect, useCallback } from 'react';
import {
  UserPlus, Users, RefreshCw, Shield, ShieldOff,
  Eye, EyeOff, KeyRound, CheckCircle, XCircle, Loader2,
  Mail, User, Lock, AlertCircle, Search, Copy, CalendarDays, Pencil, Archive, RotateCcw,
} from 'lucide-react';
import { apiService } from '../services/apiService';
import { logActivity, ACTIONS } from '../services/activityLogger';
import { useAuth } from '../context/AuthContext';
import { BARANGAYS } from '../data/barangays';
import { formatScheduleTime } from '../utils/scheduleTime';
import { DUTY_DAYS, DUTY_HOURS, formatTanodSchedule, isTanodOnDuty } from '../utils/tanodSchedule';

const ACTION_BUTTON_CLASS = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-60';

// ── Utility ─────────────────────────────────────────────────────────────────
const formatDate = (val) => {
  if (!val) return '—';
  try {
    const d = val instanceof Date ? val : new Date(val);
    return d.toLocaleDateString('en-PH', {
      year: 'numeric', month: 'short', day: 'numeric',
    });
  } catch { return '—'; }
};

const generatePassword = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
  return Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
};

// ── Toast ────────────────────────────────────────────────────────────────────
function Toast({ message, type, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [onClose]);
  const bg = type === 'success'
    ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
    : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/20 text-red-700 dark:text-red-300';
  return (
    <div className={`fixed top-6 right-6 z-50 flex items-center gap-3 px-5 py-4 rounded-2xl border shadow-xl backdrop-blur-sm animate-slideIn ${bg}`}>
      {type === 'success' ? <CheckCircle size={18} /> : <XCircle size={18} />}
      <span className="font-medium text-sm">{message}</span>
      <button onClick={onClose} className="ml-2 opacity-60 hover:opacity-100 transition-opacity">x</button>
    </div>
  );
}

// ── Create Account Modal ─────────────────────────────────────────────────────
function CreateTanodModal({ onClose, onCreated }) {
  const [form, setForm] = useState({ fullName: '', email: '', password: '' });
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const handleGenerate = () => {
    const p = generatePassword();
    setForm(f => ({ ...f, password: p }));
    setShowPass(true);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(form.password).catch(() => {});
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.fullName.trim()) return setError('Full name is required.');
    if (!form.email.trim()) return setError('Email is required.');
    if (!form.password) return setError('Password is required.');
    if (form.password.length < 6) return setError('Password must be at least 6 characters.');

    setLoading(true);
    try {
      const account = await apiService.createTanodAccount({
        fullName: form.fullName.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
      });
      logActivity(ACTIONS.CREATE_TANOD_ACCOUNT, `Tanod account created for ${form.fullName.trim()} (${form.email.trim().toLowerCase()})`, {
        relatedId: account.uid,
        newValue: { fullName: form.fullName.trim(), email: form.email.trim().toLowerCase() },
      });
      onCreated(`Tanod account for ${form.fullName.trim()} created successfully.`);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to create account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="glass-panel w-full max-w-md rounded-3xl p-8 shadow-2xl animate-fadeIn">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-3 bg-primary-500/10 dark:bg-primary-500/20 rounded-2xl">
            <UserPlus size={22} className="text-primary-500" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Create Tanod Account</h2>
            <p className="text-sm text-slate-500 dark:text-gray-400">Fill in the details below</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-gray-300 mb-1.5">Full Name</label>
            <div className="relative">
              <User size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={form.fullName}
                onChange={set('fullName')}
                placeholder="e.g. Juan dela Cruz"
                className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500 transition-all"
                autoComplete="off"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-gray-300 mb-1.5">Email Address</label>
            <div className="relative">
              <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="email"
                value={form.email}
                onChange={set('email')}
                placeholder="tanod@isroute.com"
                className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500 transition-all"
                autoComplete="off"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-sm font-semibold text-slate-700 dark:text-gray-300">Password</label>
              <button
                type="button"
                onClick={handleGenerate}
                className="text-xs font-medium text-primary-500 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
              >
                Auto-generate
              </button>
            </div>
            <div className="relative">
              <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type={showPass ? 'text' : 'password'}
                value={form.password}
                onChange={set('password')}
                placeholder="Min. 6 characters"
                className="w-full pl-10 pr-20 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500 transition-all font-mono"
                autoComplete="new-password"
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex gap-1">
                {form.password && (
                  <button
                    type="button"
                    onClick={handleCopy}
                    title="Copy password"
                    className="p-1.5 text-slate-400 hover:text-primary-500 transition-colors"
                  >
                    <Copy size={14} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPass(v => !v)}
                  className="p-1.5 text-slate-400 hover:text-primary-500 transition-colors"
                >
                  {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
            <p className="text-xs text-slate-400 dark:text-gray-500 mt-1">
              Share this password securely with the Tanod officer.
            </p>
          </div>

          <div className="flex items-center gap-2 px-4 py-3 bg-primary-500/5 dark:bg-primary-500/10 rounded-xl border border-primary-500/20">
            <Shield size={16} className="text-primary-500" />
            <span className="text-sm text-primary-700 dark:text-primary-300 font-medium">
              Role: <strong>Tanod</strong> — assigned automatically
            </span>
          </div>

          {error && (
            <div className="flex items-center gap-2 px-4 py-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl text-red-700 dark:text-red-300 text-sm">
              <AlertCircle size={16} />
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="flex-1 py-3 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 font-medium transition-all disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-3 rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 hover:from-primary-700 hover:to-primary-600 text-white font-semibold shadow-lg shadow-primary-500/20 transition-all disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {loading ? <Loader2 size={18} className="animate-spin" /> : <UserPlus size={18} />}
              {loading ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Reset Password Modal ─────────────────────────────────────────────────────
function ResetPasswordModal({ tanod, onClose, onReset }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSend = async () => {
    setError('');
    setLoading(true);
    try {
      await apiService.resetTanodPassword(tanod.uid);
      logActivity(ACTIONS.RESET_TANOD_PASSWORD, `Password reset email sent to Tanod ${tanod.name} (${tanod.email})`, {
        relatedId: tanod.uid,
      });
      onReset(`Password reset email sent to ${tanod.email}.`);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to send reset email.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="glass-panel w-full max-w-md rounded-3xl p-8 shadow-2xl animate-fadeIn">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-3 bg-amber-500/10 dark:bg-amber-500/20 rounded-2xl">
            <KeyRound size={22} className="text-amber-500" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Reset Password</h2>
            <p className="text-sm text-slate-500 dark:text-gray-400">{tanod.name} &middot; {tanod.email}</p>
          </div>
        </div>

        <div className="space-y-4">
          {/* Info box */}
          <div className="flex items-start gap-3 px-4 py-3 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-xl">
            <Mail size={18} className="text-amber-500 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-amber-800 dark:text-amber-200 leading-relaxed">
              A password reset link will be sent to <strong>{tanod.email}</strong>.
              The Tanod officer will receive an email with instructions to set a new password.
            </p>
          </div>

          {error && (
            <div className="flex items-center gap-2 px-4 py-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl text-red-700 dark:text-red-300 text-sm">
              <AlertCircle size={16} />{error}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="flex-1 py-3 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 font-medium transition-all disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSend}
              disabled={loading}
              className="flex-1 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-600 hover:to-amber-500 text-white font-semibold shadow-lg shadow-amber-500/20 transition-all disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {loading ? <Loader2 size={18} className="animate-spin" /> : <Mail size={18} />}
              {loading ? 'Sending...' : 'Send Reset Email'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TanodScheduleModal({ tanod, onClose, onSaved }) {
  const legacySchedule = typeof tanod.schedule === 'string' ? tanod.schedule : '';
  const [dutyDays, setDutyDays] = useState(tanod.schedule?.dutyDays ?? []);
  const [startTime, setStartTime] = useState(tanod.schedule?.startTime ?? '');
  const [endTime, setEndTime] = useState(tanod.schedule?.endTime ?? '');
  const [allDay, setAllDay] = useState(tanod.schedule?.allDay ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const saveSchedule = async (schedule) => {
    setError('');
    setSaving(true);
    try {
      await apiService.setTanodSchedule(tanod.uid, schedule);
      onSaved(schedule === null ? 'Tanod schedule cleared.' : 'Tanod schedule saved.');
    } catch (err) {
      setError(err.message || 'Failed to save the schedule.');
      setSaving(false);
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    saveSchedule({ dutyDays, allDay, startTime: allDay ? null : startTime, endTime: allDay ? null : endTime });
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tanod-schedule-title"
        onKeyDown={event => {
          if (event.key === 'Escape' && !saving) onClose();
        }}
        className="glass-panel max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-3xl p-6 sm:p-8 shadow-2xl animate-fadeIn"
      >
        <div className="flex items-center gap-3 mb-6">
          <div className="p-3 bg-primary-500/10 dark:bg-primary-500/20 rounded-2xl">
            <CalendarDays size={22} className="text-primary-500" />
          </div>
          <div>
            <h2 id="tanod-schedule-title" className="text-xl font-bold text-slate-900 dark:text-white">Edit Tanod Schedule</h2>
            <p className="text-sm text-slate-500 dark:text-gray-400">{tanod.name || tanod.email}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {legacySchedule && (
            <div className="rounded-xl bg-slate-100 dark:bg-white/5 px-4 py-3 text-sm text-slate-700 dark:text-gray-300">
              <p className="font-semibold">Current schedule</p>
              <p className="[overflow-wrap:anywhere]">{legacySchedule}</p>
            </div>
          )}

          <fieldset disabled={saving}>
            <legend className="mb-2 text-sm font-semibold text-slate-700 dark:text-gray-300">Duty Days</legend>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {DUTY_DAYS.map(day => (
                <label key={day} className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-white/10 px-3 py-2 text-sm text-slate-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    autoFocus={day === DUTY_DAYS[0]}
                    checked={dutyDays.includes(day)}
                    onChange={event => {
                      const { checked } = event.target;
                      setDutyDays(days => checked ? [...days, day] : days.filter(selected => selected !== day));
                    }}
                    className="h-4 w-4 shrink-0 accent-primary-600"
                  />
                  {day}
                </label>
              ))}
            </div>
          </fieldset>

          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={allDay}
              onChange={event => setAllDay(event.target.checked)}
              disabled={saving}
              className="h-4 w-4 accent-primary-600"
            />
            All Day
          </label>

          <fieldset disabled={saving || allDay} className="grid grid-cols-2 gap-3 disabled:opacity-60">
            {[
              { id: 'tanod-start-time', label: 'Start Time', value: allDay ? '' : startTime, onChange: setStartTime },
              { id: 'tanod-end-time', label: 'End Time', value: allDay ? '' : endTime, onChange: setEndTime },
            ].map(({ id, label, value, onChange }) => (
              <div key={id}>
                <label htmlFor={id} className="block mb-1.5 text-sm font-semibold text-slate-700 dark:text-gray-300">{label}</label>
                <select
                  id={id}
                  value={value}
                  onChange={event => onChange(event.target.value)}
                  aria-describedby="tanod-schedule-timezone"
                  className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/50"
                >
                  <option value="" disabled>Select time</option>
                  {DUTY_HOURS.map(hour => <option key={hour} value={hour}>{formatScheduleTime(hour)}</option>)}
                </select>
              </div>
            ))}
          </fieldset>
          <p id="tanod-schedule-timezone" className="text-xs text-slate-500 dark:text-gray-400">
            All times are Philippine time (PHT).
            {!allDay && endTime && endTime < startTime && ' This shift ends the next day.'}
          </p>

          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            {tanod.schedule && (
              <button
                type="button"
                onClick={() => saveSchedule(null)}
                disabled={saving}
                className="mr-auto px-2 py-2.5 text-sm font-semibold text-red-700 hover:underline dark:text-red-300 disabled:opacity-60"
              >
                Clear Schedule
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-sm text-slate-600 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 font-medium disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 hover:from-primary-700 hover:to-primary-600 text-sm text-white font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Schedule'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ArchiveTanodModal({ tanod, busy, onClose, onConfirm }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="archive-tanod-title"
        onKeyDown={event => {
          if (event.key === 'Escape' && !busy) onClose();
        }}
        className="glass-panel w-full max-w-md rounded-3xl p-6 shadow-2xl animate-fadeIn"
      >
        <h2 id="archive-tanod-title" className="flex items-center gap-2 text-xl font-bold text-slate-900 dark:text-white">
          <Archive size={20} className="text-primary-500" />
          Archive Tanod Account
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          Archive <strong>{tanod.name || tanod.email}</strong> and remove their access to the Tanod app?
          You can restore the account as Deactivated from the Archived view.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} autoFocus
            className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-60 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={busy}
            className="rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-500 disabled:opacity-60">
            {busy ? 'Archiving…' : 'Archive Account'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main Page ────────────────────────────────────────────────────────────────

const ManageTanodPage = () => {
  const { isSuperAdmin, assignedBarangayPsgc, barangay } = useAuth();
  const canManage = isSuperAdmin || Boolean(assignedBarangayPsgc);
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [resetTarget, setResetTarget] = useState(null);
  const [scheduleTarget, setScheduleTarget] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [toast, setToast] = useState(null);
  const [search, setSearch] = useState('');
  const [dutyTime, setDutyTime] = useState(Date.now);

  useEffect(() => {
    const hour = 60 * 60 * 1000;
    let timer;
    const updateDutyTime = () => {
      clearTimeout(timer);
      const now = Date.now();
      setDutyTime(now);
      timer = setTimeout(updateDutyTime, hour - now % hour);
    };
    updateDutyTime();
    document.addEventListener('visibilitychange', updateDutyTime);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', updateDutyTime);
    };
  }, []);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
  }, []);

  const fetchAccounts = useCallback(async () => {
    if (!canManage) {
      setAccounts([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await apiService.getTanodAccounts();
      setAccounts(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || 'Failed to load tanod accounts.', 'error');
      setAccounts([]);
    } finally {
      setLoading(false);
    }
  }, [canManage, showToast]);

  useEffect(() => { fetchAccounts(); }, [fetchAccounts]);

  const handleToggleStatus = async (tanod) => {
    setActionLoading(tanod.uid);
    try {
      const willActivate = !tanod.isActive;
      await apiService.setTanodAccountStatus(tanod.uid, willActivate);
      logActivity(
        willActivate ? ACTIONS.ACTIVATE_TANOD_ACCOUNT : ACTIONS.DEACTIVATE_TANOD_ACCOUNT,
        `Tanod account ${willActivate ? 'activated' : 'deactivated'}: ${tanod.name} (${tanod.email})`,
        {
          relatedId: tanod.uid,
          prevValue: { isActive: tanod.isActive },
          newValue: { isActive: willActivate },
        }
      );
      showToast(`${tanod.name} has been ${willActivate ? 'activated' : 'deactivated'}.`);
      await fetchAccounts();
    } catch (err) {
      showToast(err.message || 'Failed to update status.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  const handleAssignBarangay = async (tanod, psgc) => {
    setActionLoading(tanod.uid);
    try {
      const barangay = BARANGAYS.find(entry => entry.psgc === psgc);
      await apiService.setTanodBarangay(tanod.uid, psgc);
      logActivity(ACTIONS.ASSIGN_TANOD_BARANGAY, tanod.name + ' assigned to ' + barangay.name, {
        relatedId: tanod.uid,
        prevValue: { assignedBarangayPsgc: tanod.assignedBarangayPsgc },
        newValue: { assignedBarangayPsgc: psgc },
      });
      showToast(tanod.name + ' assigned to ' + barangay.name + '.');
      await fetchAccounts();
    } catch (err) {
      showToast(err.message || 'Failed to assign the Tanod account.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  const handleArchiveChange = async (tanod, archive) => {
    setActionLoading(tanod.uid);
    try {
      const transition = await apiService.setTanodArchived(tanod.uid, archive);
      const message = archive ? 'Tanod account archived' : 'Tanod account restored as Deactivated';
      if (transition) {
        logActivity(archive ? ACTIONS.ARCHIVE_TANOD_ACCOUNT : ACTIONS.RESTORE_TANOD_ACCOUNT,
          `${message} for ${tanod.name || tanod.email}`, {
            relatedId: tanod.uid,
            prevValue: { status: transition.previousStatus },
            newValue: { status: transition.status, isActive: false },
          });
      }
      setArchiveTarget(null);
      showToast(`${message}.`);
      await fetchAccounts();
    } catch (err) {
      showToast(err.message || 'Failed to update the Tanod archive.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  const currentAccounts = accounts.filter(account => account.status !== 'archived');
  const searchTerm = search.trim().toLowerCase();
  const filtered = accounts.filter(account =>
    (account.status === 'archived') === showArchived
    && (account.name.toLowerCase().includes(searchTerm) || account.email.toLowerCase().includes(searchTerm))
  );

  const totalActive = currentAccounts.filter(account => account.isActive).length;
  const totalDeactivated = currentAccounts.length - totalActive;
  const actionBusy = actionLoading !== null;

  return (
    <div className="p-6 space-y-6 min-h-screen">
      {toast && (
        <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />
      )}
      {showCreate && (
        <CreateTanodModal
          onClose={() => setShowCreate(false)}
          onCreated={(msg) => { showToast(msg); fetchAccounts(); }}
        />
      )}
      {resetTarget && (
        <ResetPasswordModal
          tanod={resetTarget}
          onClose={() => setResetTarget(null)}
          onReset={(msg) => { showToast(msg); setResetTarget(null); }}
        />
      )}
      {scheduleTarget && (
        <TanodScheduleModal
          tanod={scheduleTarget}
          onClose={() => setScheduleTarget(null)}
          onSaved={message => {
            setScheduleTarget(null);
            showToast(message);
            fetchAccounts();
          }}
        />
      )}
      {archiveTarget && (
        <ArchiveTanodModal tanod={archiveTarget} busy={actionLoading === archiveTarget.uid}
          onClose={() => setArchiveTarget(null)} onConfirm={() => handleArchiveChange(archiveTarget, true)} />
      )}

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Shield size={26} className="text-primary-500" />
            Manage Tanod Accounts
          </h1>
          <p className="text-sm text-slate-500 dark:text-gray-400 mt-1">
            {isSuperAdmin ? 'Create and manage Tanod personnel accounts for the mobile app.'
              : canManage ? 'Manage Tanod accounts assigned to ' + barangay + '.'
                : 'A Super Admin must assign you a barangay before you can manage Tanod accounts.'}
          </p>
        </div>
        <div className="flex gap-3">
          <button
            onClick={fetchAccounts}
            disabled={loading || actionBusy || !canManage}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 font-medium transition-all text-sm disabled:opacity-60"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          <button
            onClick={() => setShowCreate(true)}
            disabled={actionBusy || !canManage}
            className="disabled:opacity-60 flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 hover:from-primary-700 hover:to-primary-600 text-white font-semibold shadow-lg shadow-primary-500/20 transition-all text-sm"
          >
            <UserPlus size={16} />
            Create Tanod Account
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: 'Total Accounts', value: currentAccounts.length, icon: Users, color: 'text-primary-500', bg: 'bg-primary-500/10 dark:bg-primary-500/20' },
          { label: 'Active', value: totalActive, icon: Shield, color: 'text-emerald-500', bg: 'bg-emerald-500/10 dark:bg-emerald-500/20' },
          { label: 'Deactivated', value: totalDeactivated, icon: ShieldOff, color: 'text-slate-400', bg: 'bg-slate-500/10 dark:bg-slate-500/20' },
        ].map(s => (
          <div key={s.label} className="glass-panel rounded-2xl p-5 flex items-center gap-4">
            <div className={`p-3 rounded-2xl ${s.bg}`}>
              <s.icon size={22} className={s.color} />
            </div>
            <div>
              <p className="text-2xl font-bold text-slate-900 dark:text-white">{s.value}</p>
              <p className="text-sm text-slate-500 dark:text-gray-400">{s.label}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="glass-panel flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by name or email..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500/50 transition-all text-sm"
          />
        </div>
        <div role="group" aria-label="Account views" className="flex gap-1 self-start rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-white/10 dark:bg-white/5">
          {['Accounts', 'Archived'].map(label => {
            const archived = label === 'Archived';
            return (
              <button key={label} type="button" aria-pressed={showArchived === archived}
                onClick={() => setShowArchived(archived)}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${showArchived === archived
                  ? 'bg-primary-500 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'}`}>
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3">
            <Loader2 size={36} className="animate-spin text-primary-500" />
            <p className="text-slate-500 dark:text-gray-400 text-sm">Loading accounts...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3">
            <Users size={42} className="text-slate-300 dark:text-gray-600" />
            <p className="text-slate-500 dark:text-gray-400 font-medium">
              {searchTerm ? 'No accounts match your search.' : showArchived ? 'No archived Tanod accounts.' : 'No Tanod accounts assigned.'}
            </p>
            {!searchTerm && canManage && !showArchived && (
              <button
                onClick={() => setShowCreate(true)}
                className="mt-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 text-white font-semibold text-sm hover:from-primary-700 transition-all"
              >
                Create First Account
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02]">
                  <th className="text-left px-6 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Officer</th>
                  <th className="text-left px-6 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Email</th>
                  <th className="text-left px-6 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Status</th>
                  <th scope="col" className="whitespace-nowrap text-left px-6 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Duty Status</th>
                  <th scope="col" className="text-left px-6 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Schedule</th>
                  <th className="text-left px-6 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Date Created</th>
                  <th className="text-right px-6 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {filtered.map(tanod => {
                  const isActing = actionLoading === tanod.uid;
                  const onDuty = tanod.isActive && isTanodOnDuty(tanod.schedule, dutyTime);
                  const scheduleLabel = formatTanodSchedule(tanod.schedule);
                  const statusActionLabel = tanod.isActive ? 'Deactivate account' : 'Activate account';
                  return (
                    <tr key={tanod.uid} className="hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-primary-500 to-primary-600 flex items-center justify-center text-white font-bold text-sm flex-shrink-0 shadow-md">
                            {(tanod.name || '?')[0].toUpperCase()}
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">{tanod.name || '—'}</p>
                            <p className="text-xs text-slate-400 dark:text-gray-500">Tanod Officer</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-slate-600 dark:text-gray-400 font-mono text-xs">
                        {tanod.email}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
                          tanod.isActive
                            ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20'
                            : 'bg-slate-100 dark:bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-500/20'
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${tanod.isActive ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                          {showArchived ? 'Archived' : tanod.isActive ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold ${onDuty
                          ? 'border-primary-500/25 bg-primary-500/10 text-primary-600 dark:text-blue-300'
                          : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-400'}`}>
                          {onDuty ? 'On Duty' : 'Off Duty'}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-slate-500 dark:text-gray-400 text-xs">
                        {showArchived ? (scheduleLabel || '—') : <button
                          type="button"
                          onClick={() => setScheduleTarget(tanod)}
                          disabled={actionBusy}
                          aria-label={`${scheduleLabel ? 'Edit schedule' : 'Set schedule'} for ${tanod.name || tanod.email}${scheduleLabel ? `, ${scheduleLabel}` : ''}`}
                          className="inline-flex min-w-[7rem] max-w-xs items-center gap-2 text-left hover:text-primary-600 dark:hover:text-primary-400 disabled:opacity-60"
                        >
                          <span className="whitespace-normal [overflow-wrap:anywhere]">{scheduleLabel || 'Set schedule'}</span>
                          <Pencil size={12} className="shrink-0" aria-hidden="true" />
                        </button>}
                      </td>
                      <td className="px-6 py-4 text-slate-500 dark:text-gray-400 text-xs">
                        {formatDate(tanod.createdAt)}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                          {showArchived ? (
                            <button type="button" onClick={() => handleArchiveChange(tanod, false)} disabled={actionBusy}
                              aria-label="Restore account" title="Restore account"
                              className={`${ACTION_BUTTON_CLASS} border-primary-500/25 bg-primary-500/10 text-primary-600 hover:bg-primary-500/20 dark:text-blue-300`}>
                              {isActing ? <Loader2 size={16} aria-hidden="true" className="animate-spin" /> : <RotateCcw size={16} aria-hidden="true" />}
                            </button>
                          ) : (
                            <>
                              {isSuperAdmin && (
                                <select
                                  aria-label={'Assigned barangay for ' + (tanod.name || tanod.email)}
                                  value={tanod.assignedBarangayPsgc || ''}
                                  disabled={actionBusy}
                                  onChange={event => handleAssignBarangay(tanod, event.target.value)}
                                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 disabled:opacity-60 dark:border-white/10 dark:bg-slate-900 dark:text-slate-200"
                                >
                                  <option value="" disabled>Unassigned</option>
                                  {BARANGAYS.map(({ psgc, name }) => (
                                    <option key={psgc} value={psgc}>{name}</option>
                                  ))}
                                </select>
                              )}
                              <button
                                type="button"
                                onClick={() => handleToggleStatus(tanod)}
                                disabled={actionBusy}
                                aria-label={statusActionLabel}
                                title={statusActionLabel}
                                className={`${ACTION_BUTTON_CLASS} ${
                                  tanod.isActive
                                    ? 'bg-slate-100 dark:bg-slate-500/10 hover:bg-red-50 dark:hover:bg-red-500/10 text-slate-600 dark:text-gray-400 hover:text-red-600 dark:hover:text-red-400 border-slate-200 dark:border-white/10 hover:border-red-200 dark:hover:border-red-500/20'
                                    : 'bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/20'
                                }`}
                              >
                                {isActing ? <Loader2 size={16} aria-hidden="true" className="animate-spin" />
                                  : tanod.isActive ? <ShieldOff size={16} aria-hidden="true" /> : <Shield size={16} aria-hidden="true" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => setResetTarget(tanod)}
                                disabled={actionBusy}
                                aria-label="Reset password"
                                title="Reset password"
                                className={`${ACTION_BUTTON_CLASS} border-amber-200 bg-amber-50 text-amber-600 hover:bg-amber-100 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-400 dark:hover:bg-amber-500/20`}
                              >
                                <KeyRound size={16} aria-hidden="true" />
                              </button>
                              <button type="button" onClick={() => setArchiveTarget(tanod)} disabled={actionBusy}
                                aria-label="Archive account" title="Archive account"
                                className={`${ACTION_BUTTON_CLASS} border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10`}>
                                <Archive size={16} aria-hidden="true" />
                              </button>
                            </>
                          )}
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

      <p className="text-xs text-slate-400 dark:text-gray-600 text-center pb-4">
        Firebase Authentication manages Tanod sign-in credentials.
      </p>

      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: scale(0.96) translateY(8px); } to { opacity: 1; transform: scale(1) translateY(0); } }
        @keyframes slideIn { from { opacity: 0; transform: translateX(20px); } to { opacity: 1; transform: translateX(0); } }
        .animate-fadeIn { animation: fadeIn 0.22s ease-out; }
        .animate-slideIn { animation: slideIn 0.22s ease-out; }
      `}</style>
    </div>
  );
};

export default ManageTanodPage;
