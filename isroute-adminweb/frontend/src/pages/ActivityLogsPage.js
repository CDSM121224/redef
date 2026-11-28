import React, { useState, useEffect, useMemo } from 'react';
import { apiService } from '../services/apiService';
import { useAuth } from '../context/AuthContext';
import {
  History, Search, Filter, X, Eye, ChevronLeft, ChevronRight,
  RefreshCw, Download, Printer, Users, Shield, User, Activity, Loader2,
} from 'lucide-react';

// ── Constants ─────────────────────────────────────────────────────────────────

const PAGE_SIZE = 20;

const ROLE_OPTIONS = [
  { label: 'All Roles', value: '' },
  { label: 'Administrators', value: 'admin' },
  { label: 'Tanod', value: 'tanod' },
  { label: 'User', value: 'user' },
];

const ACTION_TYPE_OPTIONS = [
  { label: 'All Actions', value: '' },
  { label: 'Created', value: 'create' },
  { label: 'Updated', value: 'update' },
  { label: 'Status Changed', value: 'status_change' },
  { label: 'Login / Logout', value: 'login_logout' },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

const formatTimestamp = (ts) => {
  if (!ts) return '—';
  try {
    const d = ts.toDate ? ts.toDate() : new Date(ts);
    return d.toLocaleString('en-PH', {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch { return '—'; }
};

const shortId = (id = '') => id.slice(0, 8).toUpperCase();

const displayUserName = (userName) => {
  const name = String(userName || '').trim();
  if (name.toLowerCase() === 'unknown') return 'Brgy';
  return name || '—';
};

const getActionType = ({ action, actionType }) => {
  if (action === 'ARCHIVE_INCIDENT' || action === 'ARCHIVE_USER_REPORT') return 'update';
  return actionType;
};

const isLoginLogout = ({ action, actionType }) =>
  ['login', 'logout'].includes(actionType) || /^(?:(?:USER|TANOD)_)?(?:LOGIN|LOGOUT)$/.test(action);

const toTimestampDate = (timestamp) => {
  if (!timestamp) return null;
  try {
    const date = timestamp.toDate
      ? timestamp.toDate()
      : timestamp instanceof Date
        ? timestamp
        : new Date(timestamp);
    return Number.isNaN(date.getTime()) ? null : date;
  } catch {
    return null;
  }
};

const escapeXml = (value) => String(value ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const joinByteArrays = (parts) => {
  const totalLength = parts.reduce((total, part) => total + part.length, 0);
  const joined = new Uint8Array(totalLength);
  let offset = 0;
  parts.forEach((part) => {
    joined.set(part, offset);
    offset += part.length;
  });
  return joined;
};

const crc32 = (bytes) => {
  let crc = 0xFFFFFFFF;
  bytes.forEach((byte) => {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
    }
  });
  return (crc ^ 0xFFFFFFFF) >>> 0;
};

// XLSX files are ZIP archives. This creates the small, uncompressed ZIP
// container needed for the workbook without adding a runtime dependency.
const createZip = (files) => {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) |
    ((now.getMonth() + 1) << 5) | now.getDate();
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  files.forEach(({ name, content }) => {
    const nameBytes = encoder.encode(name);
    const dataBytes = encoder.encode(content);
    const checksum = crc32(dataBytes);
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034B50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, dosTime, true);
    localView.setUint16(12, dosDate, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, dataBytes.length, true);
    localView.setUint32(22, dataBytes.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);
    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014B50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, dosTime, true);
    centralView.setUint16(14, dosDate, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, dataBytes.length, true);
    centralView.setUint32(24, dataBytes.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, localOffset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);
    localOffset += localHeader.length + dataBytes.length;
  });

  const centralDirectory = joinByteArrays(centralParts);
  const endRecord = new Uint8Array(22);
  const endView = new DataView(endRecord.buffer);
  endView.setUint32(0, 0x06054B50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralDirectory.length, true);
  endView.setUint32(16, localOffset, true);
  endView.setUint16(20, 0, true);
  return joinByteArrays([...localParts, centralDirectory, endRecord]);
};

const createActivityWorkbook = (logs) => {
  const headers = ['Activity ID', 'User', 'Role', 'Action', 'Description', 'Date & Time'];
  const rows = logs.map((log) => [
    log.id || '',
    displayUserName(log.userName),
    log.userRole || '',
    actionTypeLabel(log.actionType || log.action),
    log.description || '',
    toTimestampDate(log.timestamp),
  ]);
  const columnNames = ['A', 'B', 'C', 'D', 'E', 'F'];
  const sheetRows = [headers, ...rows].map((row, rowIndex) => {
    const rowNumber = rowIndex + 1;
    const cells = row.map((value, columnIndex) => {
      const reference = `${columnNames[columnIndex]}${rowNumber}`;
      if (rowIndex > 0 && columnIndex === 5 && value instanceof Date) {
        const serial = Date.UTC(
          value.getFullYear(), value.getMonth(), value.getDate(),
          value.getHours(), value.getMinutes(), value.getSeconds(),
        ) / 86400000 + 25569;
        return `<c r="${reference}" s="2"><v>${serial}</v></c>`;
      }
      const cellValue = rowIndex > 0 && columnIndex === 5 && !value ? '—' : value;
      const style = rowIndex === 0 ? ' s="1"' : '';
      return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cellValue)}</t></is></c>`;
    }).join('');
    return `<row r="${rowNumber}"${rowIndex === 0 ? ' ht="28" customHeight="1"' : ''}>${cells}</row>`;
  }).join('');
  const lastRow = Math.max(1, rows.length + 1);
  const files = [
    {
      name: '[Content_Types].xml',
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    },
    {
      name: '_rels/.rels',
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Activity Logs" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    },
    {
      name: 'xl/styles.xml',
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F4C81"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFD6DEE8"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:F${lastRow}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="19"/><cols><col min="1" max="1" width="28" customWidth="1"/><col min="2" max="2" width="24" customWidth="1"/><col min="3" max="3" width="14" customWidth="1"/><col min="4" max="4" width="30" customWidth="1"/><col min="5" max="5" width="68" customWidth="1"/><col min="6" max="6" width="23" customWidth="1"/></cols><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:F${lastRow}"/><pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`,
    },
  ];
  return new Blob([createZip(files)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
};

// ── Badge Styles ──────────────────────────────────────────────────────────────

const getActionBadgeClass = (actionType) => {
  switch (actionType) {
    case 'create':        return 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20';
    case 'update':        return 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/20';
    case 'delete':        return 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/20';
    case 'status_change': return 'bg-orange-50 dark:bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-500/20';
    case 'login':
    case 'logout':        return 'bg-slate-100 dark:bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-500/20';
    default:              return 'bg-slate-100 dark:bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-500/20';
  }
};

const getRoleBadgeClass = (role) => {
  switch ((role || '').toLowerCase()) {
    case 'admin':
    case 'brgy':
    case 'brgy_admin': return 'bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-200 dark:border-primary-500/20';
    case 'super_admin': return 'bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-500/20';
    case 'tanod': return 'bg-purple-50 dark:bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-500/20';
    case 'user':  return 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20';
    default:      return 'bg-slate-100 dark:bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-500/20';
  }
};

const actionTypeLabel = (type) => {
  switch (type) {
    case 'create':        return 'Created';
    case 'update':        return 'Updated';
    case 'delete':        return 'Deleted';
    case 'status_change': return 'Status Change';
    case 'login':         return 'Login';
    case 'logout':        return 'Logout';
    default:              return type || 'Unknown';
  }
};

// ── Summary Card ──────────────────────────────────────────────────────────────

function SummaryCard({ label, count, icon: Icon, colorClass, borderClass }) {
  return (
    <div className={`glass-panel rounded-2xl p-5 flex items-center gap-4 border-l-4 ${borderClass}`}>
      <div className={`p-3 rounded-2xl ${colorClass}`}>
        <Icon size={22} className="opacity-80" />
      </div>
      <div>
        <p className="text-2xl font-bold text-slate-900 dark:text-white">{count}</p>
        <p className="text-sm text-slate-500 dark:text-gray-400">{label}</p>
      </div>
    </div>
  );
}

// ── Detail Modal ──────────────────────────────────────────────────────────────

function DetailModal({ log, onClose }) {
  if (!log) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="glass-panel w-full max-w-lg rounded-3xl p-8 shadow-2xl animate-fadeIn">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-primary-500/10 dark:bg-primary-500/20 rounded-2xl">
              <History size={22} className="text-primary-500" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">Activity Detail</h2>
              <p className="text-xs text-slate-500 dark:text-gray-400 font-mono">{log.id}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-all"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-4">
          {/* Action Type Badge */}
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold border ${getActionBadgeClass(log.actionType)}`}>
              {actionTypeLabel(log.actionType)}
            </span>
            <span className="text-xs font-mono text-slate-500 dark:text-gray-400 bg-slate-100 dark:bg-white/5 px-2 py-1 rounded-lg">
              {log.action}
            </span>
          </div>

          {/* Description */}
          <div className="bg-slate-50 dark:bg-white/5 rounded-xl p-4">
            <p className="text-sm text-slate-700 dark:text-gray-200 leading-relaxed">{log.description}</p>
          </div>

          {/* Person & Role */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-1">User</p>
              <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{displayUserName(log.userName)}</p>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-1">Role</p>
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getRoleBadgeClass(log.userRole)}`}>
                {(log.userRole || 'unknown').charAt(0).toUpperCase() + (log.userRole || 'unknown').slice(1)}
              </span>
            </div>
          </div>

          {/* Timestamp & IP */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-1">Timestamp</p>
              <p className="text-sm text-slate-700 dark:text-gray-300">{formatTimestamp(log.timestamp)}</p>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-1">IP Address</p>
              <p className="text-sm text-slate-700 dark:text-gray-300 font-mono">{log.ipAddress || '—'}</p>
            </div>
          </div>

          {/* Related ID */}
          {log.relatedId && (
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-1">Related ID</p>
              <p className="text-sm font-mono text-slate-700 dark:text-gray-300 bg-slate-100 dark:bg-white/5 px-3 py-1.5 rounded-lg">{log.relatedId}</p>
            </div>
          )}

          {/* Prev / New Value */}
          {(log.prevValue !== null && log.prevValue !== undefined) && (
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-1">Previous Value</p>
              <pre className="text-xs text-slate-600 dark:text-gray-300 bg-slate-50 dark:bg-white/5 rounded-xl p-3 overflow-auto max-h-28 whitespace-pre-wrap break-all">
                {typeof log.prevValue === 'object' ? JSON.stringify(log.prevValue, null, 2) : String(log.prevValue)}
              </pre>
            </div>
          )}
          {(log.newValue !== null && log.newValue !== undefined) && (
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider mb-1">New Value</p>
              <pre className="text-xs text-slate-600 dark:text-gray-300 bg-slate-50 dark:bg-white/5 rounded-xl p-3 overflow-auto max-h-28 whitespace-pre-wrap break-all">
                {typeof log.newValue === 'object' ? JSON.stringify(log.newValue, null, 2) : String(log.newValue)}
              </pre>
            </div>
          )}
        </div>

        <button
          onClick={onClose}
          className="mt-6 w-full py-3 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 font-medium transition-all"
        >
          Close
        </button>
      </div>
    </div>
  );
}

// ── Main Page Component ───────────────────────────────────────────────────────

const ActivityLogsPage = () => {
  const { isBrgyAdmin, isSuperAdmin, assignedBarangayPsgc } = useAuth();

  const [allLogs, setAllLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [selectedLog, setSelectedLog] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [printRequestedAt, setPrintRequestedAt] = useState(null);

  // Filters
  const [searchText, setSearchText] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [actionTypeFilter, setActionTypeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // ── Data Fetch ──────────────────────────────────────────────────────────────

  useEffect(() => {
    let current = true;
    setLoading(true);
    setLoadFailed(false);

    async function fetchLogs() {
      try {
        const logs = isBrgyAdmin && !assignedBarangayPsgc ? [] : await apiService.getActivityLogs(isSuperAdmin, assignedBarangayPsgc);
        if (!current) return;
        const visibleLogs = isBrgyAdmin ? logs.filter(log => !isLoginLogout(log)) : logs;
        setAllLogs(visibleLogs.map(log => ({ ...log, actionType: getActionType(log) })));
      } catch (err) {
        if (!current) return;
        console.error('Failed to fetch activity logs:', err);
        setAllLogs([]);
        setLoadFailed(true);
      } finally {
        if (current) setLoading(false);
      }
    }

    fetchLogs();
    return () => { current = false; };
  }, [assignedBarangayPsgc, isBrgyAdmin, isSuperAdmin, refreshCount]);

  useEffect(() => {
    if (!printRequestedAt) return undefined;
    const timer = window.setTimeout(() => window.print(), 100);
    return () => window.clearTimeout(timer);
  }, [printRequestedAt]);

  // ── Client-side Filtering ───────────────────────────────────────────────────

  const filteredLogs = useMemo(() => {
    let list = allLogs;

    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase();
      list = list.filter((l) =>
        displayUserName(l.userName).toLowerCase().includes(q) ||
        (l.description || '').toLowerCase().includes(q) ||
        (l.action || '').toLowerCase().includes(q)
      );
    }

    if (roleFilter) {
      if (roleFilter === 'admin') {
        list = list.filter((l) => ['admin', 'brgy', 'brgy_admin', 'super_admin'].includes((l.userRole || '').toLowerCase()));
      } else {
        list = list.filter((l) => (l.userRole || '').toLowerCase() === roleFilter);
      }
    }

    if (actionTypeFilter) {
      if (actionTypeFilter === 'login_logout') {
        list = list.filter((l) => ['login', 'logout'].includes(l.actionType));
      } else {
        list = list.filter((l) => l.actionType === actionTypeFilter);
      }
    }

    if (dateFrom) {
      const from = new Date(dateFrom);
      from.setHours(0, 0, 0, 0);
      list = list.filter((l) => {
        const ts = l.timestamp ? (l.timestamp.toDate ? l.timestamp.toDate() : new Date(l.timestamp)) : null;
        return ts && ts >= from;
      });
    }

    if (dateTo) {
      const to = new Date(dateTo);
      to.setHours(23, 59, 59, 999);
      list = list.filter((l) => {
        const ts = l.timestamp ? (l.timestamp.toDate ? l.timestamp.toDate() : new Date(l.timestamp)) : null;
        return ts && ts <= to;
      });
    }

    return list;
  }, [allLogs, searchText, roleFilter, actionTypeFilter, dateFrom, dateTo]);

  // ── Summary Counts ──────────────────────────────────────────────────────────

  const summaryAll    = filteredLogs.length;
  const summaryAdmin  = filteredLogs.filter((l) => ['admin', 'brgy', 'brgy_admin', 'super_admin'].includes((l.userRole || '').toLowerCase())).length;
  const summaryTanod  = filteredLogs.filter((l) => (l.userRole || '').toLowerCase() === 'tanod').length;
  const summaryUser   = filteredLogs.filter((l) => (l.userRole || '').toLowerCase() === 'user').length;

  // ── Pagination ──────────────────────────────────────────────────────────────

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
  const pagedLogs  = filteredLogs.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // Reset to page 1 on filter change
  useEffect(() => { setCurrentPage(1); }, [searchText, roleFilter, actionTypeFilter, dateFrom, dateTo]);

  // ── CSV Export ──────────────────────────────────────────────────────────────

  const handleExport = () => {
    const blob = createActivityWorkbook(filteredLogs);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ISROUTE_Activity_Logs.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const hasFilters = searchText || roleFilter || actionTypeFilter || dateFrom || dateTo;

  const clearFilters = () => {
    setSearchText('');
    setRoleFilter('');
    setActionTypeFilter('');
    setDateFrom('');
    setDateTo('');
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="activity-logs-page p-8 min-h-screen">
      {/* Detail Modal */}
      {selectedLog && (
        <DetailModal log={selectedLog} onClose={() => setSelectedLog(null)} />
      )}

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
            Activity <span className="text-primary-600 dark:text-primary-500 font-light">Logs</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-gray-400 mt-1">
            {isBrgyAdmin
              ? 'View admin, tanod, and user activity for your assigned barangay.'
              : 'Track all admin, tanod, and user actions across the platform.'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setRefreshCount(count => count + 1)}
            disabled={loading}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 font-medium transition-all text-sm disabled:opacity-60"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          <button
            onClick={handleExport}
            disabled={loading || filteredLogs.length === 0}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-primary-600 to-primary-500 hover:from-primary-700 hover:to-primary-600 text-white font-semibold text-sm shadow-lg shadow-primary-500/20 transition-all disabled:opacity-60"
          >
            <Download size={16} />
            Export Excel
          </button>
          <button
            onClick={() => setPrintRequestedAt(new Date())}
            disabled={loading || loadFailed}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-300 hover:bg-slate-100 dark:hover:bg-white/5 font-semibold text-sm transition-all disabled:opacity-60"
          >
            <Printer size={16} />
            Print
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <SummaryCard
          label="Total Activities"
          count={summaryAll}
          icon={Activity}
          colorClass="bg-primary-500/10 dark:bg-primary-500/20 text-primary-500"
          borderClass="border-primary-500"
        />
        <SummaryCard
          label="Admin Activities"
          count={summaryAdmin}
          icon={Shield}
          colorClass="bg-blue-500/10 dark:bg-blue-500/20 text-blue-500"
          borderClass="border-blue-500"
        />
        <SummaryCard
          label="Tanod Activities"
          count={summaryTanod}
          icon={Users}
          colorClass="bg-purple-500/10 dark:bg-purple-500/20 text-purple-500"
          borderClass="border-purple-500"
        />
        <SummaryCard
          label="User Activities"
          count={summaryUser}
          icon={User}
          colorClass="bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-500"
          borderClass="border-emerald-500"
        />
      </div>

      {/* Search & Filter Bar */}
      <div className="glass-panel rounded-2xl p-4 mb-4">
        <div className="flex flex-wrap gap-3 items-center">
          {/* Search */}
          <div className="relative flex-1 min-w-48">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search by name, action, description…"
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500/50 transition-all text-sm"
            />
          </div>

          {/* Role Filter */}
          <div className="relative">
            <Filter size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="pl-8 pr-8 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/50 transition-all text-sm appearance-none cursor-pointer"
            >
              {ROLE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          {/* Action Type Filter */}
          <div className="relative">
            <select
              value={actionTypeFilter}
              onChange={(e) => setActionTypeFilter(e.target.value)}
              className="px-3 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/50 transition-all text-sm appearance-none cursor-pointer"
            >
              {ACTION_TYPE_OPTIONS.filter((o) => !isBrgyAdmin || o.value !== 'login_logout').map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          {/* Date Range */}
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            title="Date from"
            className="px-3 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/50 transition-all text-sm"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            title="Date to"
            className="px-3 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/50 transition-all text-sm"
          />

          {/* Clear Filters */}
          {hasFilters && (
            <button
              onClick={clearFilters}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/20 text-slate-600 dark:text-gray-300 text-sm font-medium transition-all"
            >
              <X size={14} />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="glass-card rounded-2xl overflow-hidden mb-4">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-24 gap-3">
            <Loader2 size={36} className="animate-spin text-primary-500" />
            <p className="text-slate-500 dark:text-gray-400 text-sm">Loading activity logs…</p>
          </div>
        ) : loadFailed ? (
          <div role="alert" className="px-4 py-24 text-center text-sm font-medium text-slate-600 dark:text-gray-300">
            Activity logs could not be loaded. Select Refresh to try again.
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 gap-3">
            <History size={42} className="text-slate-300 dark:text-gray-600" />
            <p className="text-slate-500 dark:text-gray-400 font-medium">
              {hasFilters ? 'No logs match your filters.' : 'No activity logs yet.'}
            </p>
            {hasFilters && (
              <button
                onClick={clearFilters}
                className="mt-1 px-4 py-2 rounded-xl bg-primary-50 dark:bg-primary-500/10 text-primary-600 dark:text-primary-400 text-sm font-medium hover:bg-primary-100 dark:hover:bg-primary-500/20 transition-all"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02]">
                  <th className="text-left px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider w-10">#</th>
                  <th className="text-left px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Activity ID</th>
                  <th className="text-left px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">User</th>
                  <th className="text-left px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Role</th>
                  {isSuperAdmin && (
                    <th className="text-left px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Barangay</th>
                  )}
                  <th className="text-left px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Action</th>
                  <th className="text-left px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider max-w-xs">Description</th>
                  <th className="text-left px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Date & Time</th>
                  <th className="text-right px-4 py-4 text-xs font-semibold text-slate-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {pagedLogs.map((log, idx) => (
                  <tr
                    key={log.id}
                    className="hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors"
                  >
                    {/* Row Number */}
                    <td className="px-4 py-3 text-xs text-slate-400 dark:text-gray-500">
                      {(currentPage - 1) * PAGE_SIZE + idx + 1}
                    </td>

                    {/* Activity ID */}
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs text-slate-500 dark:text-gray-400 bg-slate-100 dark:bg-white/5 px-2 py-0.5 rounded-lg">
                        {shortId(log.id)}
                      </span>
                    </td>

                    {/* User */}
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary-500 to-primary-600 flex items-center justify-center text-white font-bold text-xs flex-shrink-0">
                          {displayUserName(log.userName) === '—' ? '?' : displayUserName(log.userName)[0].toUpperCase()}
                        </div>
                        <span className="font-medium text-slate-900 dark:text-white text-xs truncate max-w-32">
                          {displayUserName(log.userName)}
                        </span>
                      </div>
                    </td>

                    {/* Role */}
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getRoleBadgeClass(log.userRole)}`}>
                        {(log.userRole || 'unknown').charAt(0).toUpperCase() + (log.userRole || 'unknown').slice(1)}
                      </span>
                    </td>

                    {/* Barangay — super admin only */}
                    {isSuperAdmin && (
                      <td className="px-4 py-3">
                        {log.barangay ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-xs font-medium bg-primary-50 dark:bg-primary-500/10 text-primary-600 dark:text-primary-400 whitespace-nowrap">
                            {log.barangay}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-gray-600">—</span>
                        )}
                      </td>
                    )}

                    {/* Action Badge */}
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getActionBadgeClass(log.actionType)}`}>
                        {actionTypeLabel(log.actionType)}
                      </span>
                    </td>

                    {/* Description */}
                    <td className="px-4 py-3 max-w-xs">
                      <p className="text-slate-600 dark:text-gray-300 text-xs truncate" title={log.description}>
                        {log.description || '—'}
                      </p>
                    </td>

                    {/* Date & Time */}
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-gray-400 whitespace-nowrap">
                      {formatTimestamp(log.timestamp)}
                    </td>

                    {/* View Detail */}
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => setSelectedLog(log)}
                        className="p-2 rounded-xl text-slate-400 hover:text-primary-500 hover:bg-primary-50 dark:hover:bg-primary-500/10 transition-all"
                        title="View details"
                      >
                        <Eye size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      {!loading && filteredLogs.length > 0 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-slate-500 dark:text-gray-400">
            Showing{' '}
            <span className="font-semibold text-slate-700 dark:text-white">
              {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredLogs.length)}
            </span>{' '}
            of{' '}
            <span className="font-semibold text-slate-700 dark:text-white">{filteredLogs.length}</span>{' '}
            {filteredLogs.length !== allLogs.length && `(filtered from ${allLogs.length})`}
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-sm font-medium text-slate-700 dark:text-white px-2">
              Page {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:bg-slate-100 dark:hover:bg-white/5 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}

      <section className="activity-print hidden" aria-hidden="true">
        <div className="activity-print-heading">
          <p className="activity-print-brand">ISROUTE</p>
          <h1>Activity Logs</h1>
          <p className="activity-print-date">Printed: {printRequestedAt ? formatTimestamp(printRequestedAt) : ''}</p>
          <p className="activity-print-count">{filteredLogs.length} record{filteredLogs.length === 1 ? '' : 's'}</p>
        </div>
        <table>
          <thead>
            <tr>
              <th>Activity ID</th>
              <th>User</th>
              <th>Role</th>
              <th>Action</th>
              <th>Description</th>
              <th>Date &amp; Time</th>
            </tr>
          </thead>
          <tbody>
            {filteredLogs.map((log) => (
              <tr key={log.id}>
                <td>{log.id || '—'}</td>
                <td>{displayUserName(log.userName)}</td>
                <td>{log.userRole || 'Unknown'}</td>
                <td>{actionTypeLabel(log.actionType || log.action)}</td>
                <td>{log.description || '—'}</td>
                <td>{formatTimestamp(log.timestamp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: scale(0.96) translateY(8px); } to { opacity: 1; transform: scale(1) translateY(0); } }
        .animate-fadeIn { animation: fadeIn 0.22s ease-out; }
        .activity-print { display: none; }
        @media print {
          @page { size: landscape; margin: 12mm; }
          html, body, #root { height: auto !important; min-height: 0 !important; overflow: visible !important; background: #fff !important; }
          body * { visibility: hidden !important; }
          .activity-print, .activity-print * { visibility: visible !important; }
          .activity-print {
            display: block !important;
            position: absolute !important;
            top: 0 !important;
            left: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            color: #111827 !important;
            background: #fff !important;
            font: 10pt Arial, sans-serif !important;
          }
          .activity-print-heading { margin-bottom: 16px; border-bottom: 2px solid #0f4c81; padding-bottom: 10px; }
          .activity-print-brand { margin: 0 0 4px; color: #0f4c81; font-size: 11pt; font-weight: 700; letter-spacing: 0.12em; }
          .activity-print h1 { margin: 0; color: #111827; font-size: 20pt; font-weight: 700; }
          .activity-print-date, .activity-print-count { margin: 4px 0 0; color: #475569; font-size: 9pt; }
          .activity-print table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8pt; }
          .activity-print thead { display: table-header-group; }
          .activity-print th { background: #eaf1f7 !important; color: #0f172a !important; font-weight: 700; text-align: left; }
          .activity-print th, .activity-print td { border: 1px solid #cbd5e1; padding: 5px 6px; vertical-align: top; overflow-wrap: anywhere; }
          .activity-print th:nth-child(1), .activity-print td:nth-child(1) { width: 17%; }
          .activity-print th:nth-child(2), .activity-print td:nth-child(2) { width: 14%; }
          .activity-print th:nth-child(3), .activity-print td:nth-child(3) { width: 9%; }
          .activity-print th:nth-child(4), .activity-print td:nth-child(4) { width: 17%; }
          .activity-print th:nth-child(5), .activity-print td:nth-child(5) { width: 29%; }
          .activity-print th:nth-child(6), .activity-print td:nth-child(6) { width: 14%; }
          .activity-print tr { break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>
    </div>
  );
};

export default ActivityLogsPage;

