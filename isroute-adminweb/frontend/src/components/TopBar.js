import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  Bell, CheckCheck, MapPin, Clock, X, ChevronRight,
  AlertTriangle, Shield, Activity, Timer, ShieldCheck, Building2,
} from 'lucide-react';
import {
  collection, onSnapshot, orderBy, query, limit,
  doc, updateDoc, writeBatch,
} from 'firebase/firestore';
import { db } from '../services/firebaseConfig';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiService, incidentQuery } from '../services/apiService';

// ── localStorage helpers ──────────────────────────────────────────────────────
const INCIDENT_LIMIT = 40;

const getReadIds = key => {
  try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); }
  catch { return new Set(); }
};

function reportDate({ createdAt, timestamp }) {
  for (const value of [createdAt, timestamp]) {
    if (value == null) continue;
    const date = value?.toDate?.() ?? new Date(value);
    if (Number.isFinite(date.getTime())) return date;
  }
  return null;
}

// ── Time helper ───────────────────────────────────────────────────────────────
const timeAgo = (date) => {
  if (!date) return '—';
  const diff = (Date.now() - new Date(date).getTime()) / 1000;
  if (diff < 60)    return 'Just now';
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
};

// ── Notification-type meta ────────────────────────────────────────────────────
const NOTIF_META = {
  new_user_report: {
    Icon: Shield, color: 'text-violet-500',
    bg: 'bg-violet-100 dark:bg-violet-500/20',
    labelColor: 'bg-violet-100 dark:bg-violet-500/20 text-violet-600 dark:text-violet-300',
  },
  new_tanod_report: {
    Icon: Shield, color: 'text-teal-500',
    bg: 'bg-teal-100 dark:bg-teal-500/20',
    labelColor: 'bg-teal-100 dark:bg-teal-500/20 text-teal-600 dark:text-teal-300',
  },
  status_change: {
    Icon: Activity, color: 'text-blue-500',
    bg: 'bg-blue-100 dark:bg-blue-500/20',
    labelColor: 'bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-300',
  },
  pending_reminder: {
    Icon: Timer, color: 'text-amber-500',
    bg: 'bg-amber-100 dark:bg-amber-500/20',
    labelColor: 'bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-300',
  },
  default: {
    Icon: AlertTriangle, color: 'text-slate-400',
    bg: 'bg-slate-100 dark:bg-white/10',
    labelColor: 'bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-slate-300',
  },
};

const resolveMeta = (notifType = '') => {
  if (notifType === 'new_user_report')              return NOTIF_META.new_user_report;
  if (notifType === 'new_tanod_report')             return NOTIF_META.new_tanod_report;
  if (notifType.startsWith('pending_reminder'))     return NOTIF_META.pending_reminder;
  if (notifType.startsWith('status_change') ||
      notifType.includes('status'))                 return NOTIF_META.status_change;
  return NOTIF_META.default;
};

// ── Incident-type badge colours ───────────────────────────────────────────────
const TYPE_COLOR = {
  Theft:               'bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400',
  Robbery:             'bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400',
  Harassment:          'bg-orange-100 dark:bg-orange-500/20 text-orange-600 dark:text-orange-400',
  Accident:            'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-600 dark:text-yellow-400',
  'Suspicious Activity':'bg-purple-100 dark:bg-purple-500/20 text-purple-600 dark:text-purple-400',
  Vandalism:           'bg-pink-100 dark:bg-pink-500/20 text-pink-600 dark:text-pink-400',
  Disturbance:         'bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400',
};
const typeColor = (t) =>
  TYPE_COLOR[t] || 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-gray-400';

// ── Map a raw Firestore incident doc → virtual "new report" notification ──────
function incidentToVirtualNotif(docSnap) {
  const data    = docSnap.data ? docSnap.data() : docSnap;
  const id      = docSnap.id   || data.id;
  const isTanod = (data.source || '').toLowerCase().includes('tanod');
  const rawType = data.incidentType || data.type || 'Incident';
  const location = data.location || data.brgy || data.barangay || '';
  const reporter = data.reportedByName || data.userName ||
                   (isTanod ? 'Tanod Officer' : 'A user');
  return {
    id:           'virtual_' + id,
    virtualId:    id,
    isVirtual:    true,
    notifType:    isTanod ? 'new_tanod_report' : 'new_user_report',
    title:        isTanod ? '🛡️ New Tanod Report' : '🔔 New User Report',
    body:         `${reporter} reported a ${rawType}${location ? ` at ${location}` : ''}.`,
    category:     rawType,
    location,
    source:       isTanod ? 'Tanod Report' : 'User Report',
    incidentId:   id,
    prevStatus:   null,
    newStatus:    null,
    changedBy:    null,
    pendingHours: null,
    createdAt:    reportDate(data),
  };
}

// ── Build a virtual "status changed" notification ─────────────────────────────
function buildStatusChangeNotif(docSnap, prevStatus, newStatus) {
  const data    = docSnap.data ? docSnap.data() : docSnap;
  const id      = docSnap.id  || data.id;
  const isTanod = (data.source || '').toLowerCase().includes('tanod');
  const rawType = data.incidentType || data.type || 'Incident';
  const location = data.location || data.brgy || data.barangay || '';
  const changedBy = data.updatedBy || data.changedBy || null;

  const notifId = 'sc_' + id + '_' + Date.now();
  const changedByText = changedBy ? ` by ${changedBy}` : '';

  return {
    id:           notifId,
    virtualId:    notifId,          // unique key per status-change event
    isVirtual:    true,
    notifType:    'status_change',
    title:        '🔄 Report Status Updated',
    body:         `Report #${id.substring(0, 8)} (${rawType}) status changed from "${prevStatus}" to "${newStatus}"${changedByText}.`,
    category:     rawType,
    location,
    source:       isTanod ? 'Tanod Report' : 'User Report',
    incidentId:   id,
    prevStatus,
    newStatus,
    changedBy,
    pendingHours: null,
    createdAt:    new Date(),       // time we detected the change
  };
}

// ════════════════════════════════════════════════════════════════════════════
export default function TopBar() {
  const navigate = useNavigate();
  const {
    barangay: adminBarangay,
    assignedBarangayPsgc,
    isBrgyAdmin,
    isSuperAdmin,
    adminName,
    admin,
  } = useAuth();
  const panelRef = useRef(null);
  const bellRef  = useRef(null);
  const [open, setOpen] = useState(false);

  // ── Layer 1: admin_notifications (Cloud Functions — richer data) ──────────
  const [adminNotifs,  setAdminNotifs]  = useState([]);
  const [adminLoading, setAdminLoading] = useState(true);
  const [scopedNotifs, setScopedNotifs] = useState([]);

  // ── Layer 2a: virtual NEW report notifications (from incidents stream) ─────
  const [directIncidents, setDirectIncidents] = useState([]);
  const [directLoading,   setDirectLoading]   = useState(true);
  const [directError, setDirectError] = useState(false);

  // ── Layer 2b: virtual STATUS CHANGE notifications (detected in real-time) ──
  // These fire when a Tanod (or anyone) updates an incident's status field.
  const [statusChangeNotifs, setStatusChangeNotifs] = useState([]);

  // ── Status map: incidentId → last known status, used to detect diffs ───────
  const statusMapRef = useRef({});     // { [incidentId]: statusString }
  const initializedRef = useRef(false); // skip diff on first snapshot

  // ── Read tracking ─────────────────────────────────────────────────────────
  const readKey = `isroute_notif_read_ids:${admin?.id}`;
  const [readIds, setReadIds] = useState(() => getReadIds(readKey));
  useEffect(() => {
    try { localStorage.setItem(readKey, JSON.stringify([...readIds].slice(-300))); }
    catch { /* ignore */ }
  }, [readIds, readKey]);

  // ── LISTENER 1: admin_notifications ───────────────────────────────────────
  useEffect(() => {
    if (!isSuperAdmin) {
      setAdminLoading(false);
      return undefined;
    }
    setAdminLoading(true);
    const constraints = [orderBy('createdAt', 'desc'), limit(50)];
    const q = query(collection(db, 'admin_notifications'), ...constraints);
    const unsub = onSnapshot(
      q,
      (snap) => {
        setAdminNotifs(snap.docs.map((d) => {
          const data = d.data();
          return {
            id:           d.id,
            isVirtual:    false,
            read:         data.read === true,
            notifType:    data.notifType   || '',
            title:        data.title       || 'Notification',
            body:         data.body        || '',
            category:     data.category    || data.incidentType || '',
            location:     data.location    || data.barangay || '',
            source:       data.source      || '',
            incidentId:   data.incidentId  || null,
            prevStatus:   data.prevStatus  || null,
            newStatus:    data.newStatus   || null,
            changedBy:    data.changedBy   || null,
            pendingHours: data.pendingHours || null,
            createdAt:    data.createdAt?.toDate?.() || null,
          };
        }));
        setAdminLoading(false);
      },
      (err) => {
        // Collection may not exist yet — fall back gracefully to Layer 2
        console.info('[TopBar] admin_notifications not available:', err.code);
        setAdminNotifs([]);
        setAdminLoading(false);
      },
    );
    return unsub;
  }, [isSuperAdmin]);

  // ── LISTENER 2: incidents — detects NEW reports AND status changes ─────────

  useEffect(() => {
    const scope = isSuperAdmin ? null : assignedBarangayPsgc || '';
    if (scope === '') {
      setDirectLoading(false);
      return undefined;
    }

    setDirectLoading(true);
    setDirectError(false);
    let active = true;
    statusMapRef.current = {};
    initializedRef.current = false;

    const handleSnapshot = snap => {
      if (!active || snap.metadata.fromCache) return;
      const latest = isSuperAdmin ? snap.docs : [...snap.docs].sort((a, b) =>
        (reportDate(b.data())?.getTime() ?? 0) - (reportDate(a.data())?.getTime() ?? 0)
      ).slice(0, INCIDENT_LIMIT);
      const visible = new Set(latest.map(doc => doc.id));
      const changes = [];
      for (const doc of latest) {
        const current = String(doc.data().status || '').toLowerCase();
        const previous = statusMapRef.current[doc.id];
        if (initializedRef.current && previous !== undefined && previous !== current) {
          changes.push(buildStatusChangeNotif(doc, previous, current));
        }
        statusMapRef.current[doc.id] = current;
      }
      Object.keys(statusMapRef.current).forEach(id => {
        if (!visible.has(id)) delete statusMapRef.current[id];
      });
      initializedRef.current = true;
      setStatusChangeNotifs(previous => [...changes, ...previous.filter(notif => visible.has(notif.incidentId))].slice(0, 40));
      setDirectIncidents(latest);
      setDirectLoading(false);
    };

    const fail = error => {
      if (!active) return;
      console.warn('[TopBar] incident notifications:', error.code);
      setDirectIncidents([]);
      setStatusChangeNotifs([]);
      setDirectError(true);
      setDirectLoading(false);
    };
    // Barangay Admins use the incident list's verified scope. Sorting locally
    // includes older reports and reports that become visible after verification.
    const constraints = isSuperAdmin ? [orderBy('createdAt', 'desc'), limit(INCIDENT_LIMIT)] : [];
    const snapshotOptions = { includeMetadataChanges: true };
    const unsubscribe = onSnapshot(incidentQuery('incidents', scope, ...constraints), snapshotOptions, handleSnapshot, fail);

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isSuperAdmin, assignedBarangayPsgc]);

  // Load persistent reminders and report history only for incidents in the
  // authorized live snapshot. The callable checks the latest assignment again.
  useEffect(() => {
    if (!isBrgyAdmin || !assignedBarangayPsgc || !directIncidents.length) {
      setScopedNotifs([]);
      return undefined;
    }
    let active = true;
    apiService.getIncidentNotifications(directIncidents.map(doc => doc.id)).then(notifications => {
      if (!active) return;
      setScopedNotifs(notifications.map(notif => ({
        ...notif, isVirtual: true, virtualId: 'stored-' + notif.id,
      })));
    }).catch(() => {
      if (active) setScopedNotifs([]);
    });
    return () => { active = false; };
  }, [assignedBarangayPsgc, directIncidents, isBrgyAdmin]);

  // Merge persistent Super Admin notifications with authorized live incident notifications.
  // Priority order:
  //   1. admin_notifications (richest — Cloud Functions)
  //   2. statusChangeNotifs  (session-local — detected in real-time)
  //   3. virtual new-report notifs from directIncidents (fallback)
  const merged = useMemo(() => {
    const visibleIncidentIds = new Set(directIncidents.map(doc => doc.id));
    const stored = isSuperAdmin ? adminNotifs : scopedNotifs.filter(notif => visibleIncidentIds.has(notif.incidentId));

    // Incident IDs already covered by admin_notifications
    const coveredByAdmin = new Set(
      stored.map((n) => n.incidentId).filter(Boolean)
    );

    // Status change notif IDs that are already in admin_notifications
    // (once Cloud Functions are deployed, admin_notifications will have these too)

    // Virtual status-change notifs: skip if already in admin_notifications for same incident + prevStatus + newStatus
    const filteredStatusChange = statusChangeNotifs.filter((sc) => {
      // Don't duplicate: if admin_notifications has a status change for this incident already, skip
      const adminHasIt = stored.some(
        (n) =>
          n.incidentId === sc.incidentId &&
          n.prevStatus  === sc.prevStatus &&
          n.newStatus   === sc.newStatus
      );
      return !adminHasIt;
    });

    // Virtual new-report notifs: skip if admin_notifications already covers this incidentId
    const virtualNewReports = directIncidents
      .filter((d) => !coveredByAdmin.has(d.id))
      .map(incidentToVirtualNotif);

    const all = [...stored, ...filteredStatusChange, ...virtualNewReports];
    all.sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
    return all.slice(0, 60);
  }, [adminNotifs, statusChangeNotifs, directIncidents, isSuperAdmin, scopedNotifs]);

  const loading = merged.length === 0 && (directLoading || (isSuperAdmin && adminLoading));

  // ── Unread count ───────────────────────────────────────────────────────────
  const isUnread = useCallback(notif => notif.isVirtual ? !readIds.has(notif.virtualId) : !notif.read, [readIds]);
  const unread = merged.filter(isUnread).length;

  // ── Outside click ──────────────────────────────────────────────────────────
  useEffect(() => {
    const h = (e) => {
      if (
        panelRef.current && !panelRef.current.contains(e.target) &&
        bellRef.current  && !bellRef.current.contains(e.target)
      ) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  // ── Mark single Firestore notification as read ─────────────────────────────
  const markFirestoreRead = useCallback(async (notifId) => {
    try {
      await updateDoc(doc(db, 'admin_notifications', notifId), { read: true });
    } catch (err) {
      console.warn('[TopBar] markFirestoreRead:', err.message);
    }
  }, []);

  // ── Mark all as read ───────────────────────────────────────────────────────
  const markAllRead = useCallback(async () => {
    const virtualIds = merged.filter(notif => notif.isVirtual).map(notif => notif.virtualId);
    setReadIds(previous => new Set([...previous, ...virtualIds]));

    const unreadFirestore = adminNotifs.filter((n) => !n.read);
    if (unreadFirestore.length > 0) {
      try {
        const batch = writeBatch(db);
        unreadFirestore.forEach((n) =>
          batch.update(doc(db, 'admin_notifications', n.id), { read: true })
        );
        await batch.commit();
      } catch (err) {
        console.warn('[TopBar] markAllRead batch:', err.message);
      }
    }
  }, [adminNotifs, merged]);

  // ── Notification row click ─────────────────────────────────────────────────
  const handleNotifClick = useCallback(async (notif) => {
    setOpen(false);
    if (isUnread(notif)) {
      if (notif.isVirtual) {
        setReadIds(previous => new Set([...previous, notif.virtualId]));
      } else {
        await markFirestoreRead(notif.id);
      }
    }
    navigate(notif.incidentId ? '/incidents/' + encodeURIComponent(notif.incidentId)
      : isSuperAdmin ? '/super-admin/dashboard' : '/incidents', {
      state: { tab: 'incidents', highlightId: notif.incidentId },
    });
  }, [isSuperAdmin, isUnread, markFirestoreRead, navigate]);

  // ── Render one notification row ────────────────────────────────────────────
  const renderNotif = (notif) => {
    const meta  = resolveMeta(notif.notifType);
    const { Icon } = meta;
    const isNew = isUnread(notif);

    return (
      <button
        key={notif.id}
        onClick={() => handleNotifClick(notif)}
        className={`w-full flex items-start gap-3 px-5 py-4 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-left group ${
          isNew ? 'bg-primary-50/60 dark:bg-primary-500/[0.06]' : ''
        }`}
      >
        {/* Icon bubble */}
        <div className={`shrink-0 mt-0.5 w-8 h-8 rounded-xl flex items-center justify-center ${meta.bg}`}>
          <Icon size={15} className={meta.color} />
        </div>

        <div className="flex-1 min-w-0">
          {/* Title + source badge */}
          <div className="flex items-start gap-2 mb-0.5 flex-wrap">
            <p className={`text-xs font-bold text-slate-800 dark:text-white leading-tight ${isNew ? '' : 'opacity-70'}`}>
              {notif.title}
            </p>
            {notif.source && (
              <span className={`shrink-0 px-1.5 py-px rounded-md text-[9px] font-bold uppercase tracking-wide ${meta.labelColor}`}>
                {notif.source}
              </span>
            )}
          </div>

          {/* Body */}
          <p className="text-[11px] text-slate-500 dark:text-gray-400 leading-relaxed line-clamp-2 mb-1">
            {notif.body}
          </p>

          {/* Category + Location + Time */}
          <div className="flex items-center gap-2 flex-wrap">
            {notif.category && (
              <span className={`px-1.5 py-px rounded-md text-[9px] font-bold uppercase tracking-wide ${typeColor(notif.category)}`}>
                {notif.category}
              </span>
            )}
            {notif.location && (
              <span className="flex items-center gap-0.5 text-[10px] text-slate-400 dark:text-gray-500">
                <MapPin size={9} className="shrink-0" />
                <span className="truncate max-w-[120px]">{notif.location}</span>
              </span>
            )}
            <span className="flex items-center gap-0.5 text-[10px] text-slate-400 dark:text-gray-500">
              <Clock size={9} className="shrink-0" />
              {timeAgo(notif.createdAt)}
            </span>
          </div>

          {/* Status change → prev ──→ new */}
          {notif.prevStatus && notif.newStatus && (
            <div className="mt-1.5 flex items-center gap-1.5 flex-wrap text-[10px]">
              <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-gray-400 font-mono font-semibold border border-slate-200 dark:border-white/10">
                {notif.prevStatus}
              </span>
              <span className="text-slate-400 font-bold">→</span>
              <span className="px-2 py-0.5 rounded-lg bg-primary-50 dark:bg-primary-500/20 text-primary-600 dark:text-primary-400 font-mono font-bold border border-primary-200 dark:border-primary-500/30">
                {notif.newStatus}
              </span>
              {notif.changedBy && (
                <span className="text-slate-400 dark:text-gray-500 italic">by {notif.changedBy}</span>
              )}
            </div>
          )}

          {/* Pending reminder */}
          {notif.pendingHours && (
            <div className="mt-1 text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
              ⏳ Pending for {notif.pendingHours}h — action required
            </div>
          )}
        </div>

        {/* Unread dot + arrow */}
        <div className="flex items-center gap-1.5 shrink-0 mt-1">
          {isNew && (
            <span className="w-2 h-2 rounded-full bg-primary-500 shadow shadow-primary-500/50" />
          )}
          <ChevronRight size={14} className="text-slate-300 dark:text-gray-600 group-hover:text-primary-500 transition-colors" />
        </div>
      </button>
    );
  };

  const roleLabel = isSuperAdmin ? 'Super Admin' : 'Barangay Admin';
  const displayName = adminName || admin?.email || 'Administrator';

  // ════════════════════════════════════════════════════════════════════════════
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-3 px-3 sm:px-6 py-2.5 glass-panel border-b border-slate-200 dark:border-white/10 shadow-sm">
      {/* Portal identity */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="hidden xs:flex sm:flex items-center justify-center w-9 h-9 rounded-xl bg-[#1e3a8a] text-white shrink-0">
          {isSuperAdmin ? <ShieldCheck size={18} /> : <Building2 size={18} />}
        </div>
        <div className="min-w-0">
          <h1 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight truncate leading-tight">
            IsRoute – {roleLabel} Portal
          </h1>
          <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
            Bacolod City Incident Management System
          </p>
          <p className="sm:hidden text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {displayName} · {roleLabel}{isBrgyAdmin && adminBarangay ? ` · ${adminBarangay}` : ''}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {/* Authenticated administrator */}
        <div className="hidden sm:flex flex-col items-end mr-1 min-w-0 max-w-[240px]">
          <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate max-w-full" title={displayName}>
            {displayName}
          </span>
          <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider ${
            isSuperAdmin
              ? 'text-violet-600 dark:text-violet-400'
              : 'text-primary-600 dark:text-primary-400'
          }`}>
            {isSuperAdmin ? <ShieldCheck size={10} /> : <Building2 size={10} />}
            {roleLabel}
            {isBrgyAdmin && adminBarangay ? <span className="text-slate-400 dark:text-slate-500">· {adminBarangay}</span> : null}
          </span>
        </div>

        <div className="relative">
        {/* Bell button */}
        <button
          ref={bellRef}
          onClick={() => setOpen((v) => !v)}
          id="notif-bell-btn"
          aria-expanded={open}
          className="relative flex items-center justify-center w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/20 text-slate-600 dark:text-gray-300 transition-all duration-200 hover:scale-105 active:scale-95"
          title="Notifications"
        >
          <Bell size={20} className={unread > 0 ? 'animate-[wiggle_1s_ease-in-out_infinite]' : ''} />
          {unread > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shadow-lg shadow-red-500/40 animate-bounce">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>

        {/* Dropdown panel */}
        {open && (
          <div
            ref={panelRef}
            id="notif-panel"
            className="absolute right-0 top-12 w-96 glass-panel rounded-2xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden animate-fadeIn"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-white/10">
              <div className="flex items-center gap-2">
                <Bell size={16} className="text-primary-500" />
                <span className="font-bold text-slate-900 dark:text-white text-sm">Notifications</span>
                {unread > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold">
                    {unread} unread
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={markAllRead}
                  disabled={unread === 0}
                  className="flex items-center gap-1 text-xs text-slate-500 dark:text-gray-400 hover:text-primary-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Mark all as read"
                >
                  <CheckCheck size={14} />
                  Mark all read
                </button>
                <button
                  onClick={() => setOpen(false)}
                  className="text-slate-400 hover:text-slate-600 dark:hover:text-white transition-colors"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* List */}
            <div className="max-h-[440px] overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-10 gap-2 text-slate-400 dark:text-gray-500">
                  <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary-500" />
                  <p className="text-xs">Loading notifications…</p>
                </div>
              ) : directError && merged.length === 0 ? (
                <p role="alert" className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  Could not load notifications. Reload the page to try again.
                </p>
              ) : merged.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 gap-3 text-slate-400 dark:text-gray-500">
                  <CheckCheck size={32} className="opacity-40" />
                  <p className="text-sm font-medium">No reports yet</p>
                  <p className="text-xs">Alerts appear here as reports come in.</p>
                </div>
              ) : (
                merged.map(renderNotif)
              )}
            </div>

            {/* Footer */}
            {merged.length > 0 && (
              <div className="px-5 py-3 border-t border-slate-100 dark:border-white/5 flex items-center justify-between">
                <span className="text-[10px] text-slate-400 dark:text-gray-600">
                  {merged.length} notification{merged.length !== 1 ? 's' : ''}
                </span>
                <button
                  onClick={() => { setOpen(false); navigate(isSuperAdmin ? '/super-admin/dashboard' : '/incidents'); }}
                  className="text-xs font-semibold text-primary-500 hover:text-primary-600 transition-colors py-1"
                >
                  {isSuperAdmin ? 'Open analytics →' : 'View all reports →'}
                </button>
              </div>
            )}
          </div>
        )}
        </div>
      </div>
    </header>
  );
}
