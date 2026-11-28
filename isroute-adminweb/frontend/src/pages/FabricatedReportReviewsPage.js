import React, { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiService, recordData } from '../services/apiService';
import { checkFabricationDecision } from '../services/fabricationActions';
import { db } from '../services/firebaseConfig';

const CASE_LABELS = {
  pending_confirmation: 'Awaiting confirmation',
  confirmed: 'Intentional fabrication confirmed',
  dismissed: 'Dismissed',
  overturned: 'Overturned on appeal',
};

const PENALTY_LABELS = {
  warning: 'Warning',
  restriction_24h: '24-hour reporting restriction',
  restriction_7d: '7-day reporting restriction',
  admin_review: 'Referred for administrative review',
};

const APPEAL_LABELS = {
  upheld: 'Violation upheld',
  overturned: 'Violation overturned',
};

const DECISIONS = {
  confirm: {
    heading: 'Decide whether the report was intentionally false',
    options: [
      { value: 'confirm', label: 'Confirm intentional fabrication' },
      { value: 'dismiss', label: 'Dismiss the classification' },
    ],
    submit: apiService.decideFabricatedReport,
    queueAction: 'decide',
  },
  review: {
    heading: 'Record the administrative review outcome',
    submit: apiService.resolveFabricatedReportReview,
    queueAction: 'review',
  },
  appeal: {
    heading: 'Decide the resident’s appeal',
    options: [
      { value: 'uphold', label: 'Uphold the violation' },
      { value: 'overturn', label: 'Overturn the violation' },
    ],
    submit: apiService.resolveFabricatedReportAppeal,
    queueAction: 'resolve_appeal',
  },
};

const dateFormat = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Manila',
});

function dateMillis(value) {
  return value?.toMillis?.() ?? (Date.parse(value) || 0);
}

function formatDate(value) {
  const milliseconds = dateMillis(value);
  return milliseconds ? dateFormat.format(milliseconds) : '';
}

function currentAction(record) {
  if (record.state === 'pending_confirmation') return 'confirm';
  if (record.state !== 'confirmed') return null;
  if (record.appealStatus === 'open') return 'appeal';
  if (record.reviewStatus === 'pending') return 'review';
  return null;
}

function CaseDecision({ reportId, action, onSaved }) {
  const config = DECISIONS[action];
  const [decision, setDecision] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState('');
  const residentCanReadReason = action !== 'confirm' || decision === 'confirm';
  const reasonHelpId = `resident-notice-${reportId}`;

  const submit = async event => {
    event.preventDefault();
    if (saving || (!queued && (!reason.trim() || (config.options && !decision)))) return;
    setSaving(true);
    setError('');
    try {
      if (queued) {
        await checkFabricationDecision(reportId, config.queueAction);
      } else {
        const input = { reportId, reason: reason.trim() };
        if (config.options) input.decision = decision;
        await config.submit(input, () => setQueued(true));
      }
      setQueued(false);
      setDecision('');
      setReason('');
      onSaved(action);
    } catch (failure) {
      if (failure.code === 'fabrication-decision-rejected') setQueued(false);
      if (failure.code !== 'fabrication-decision-pending') {
        setError(failure.message || 'The decision could not be saved. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="mt-5 border-t border-slate-200 pt-4 dark:border-white/10" onSubmit={submit}>
      <fieldset disabled={saving} className="space-y-3">
        <legend className="font-semibold text-slate-800 dark:text-white">{config.heading}</legend>
        {config.options && (
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {config.options.map(option => (
              <label key={option.value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`decision-${reportId}`}
                  value={option.value}
                  checked={decision === option.value}
                  onChange={event => setDecision(event.target.value)}
                  disabled={queued}
                  required
                />
                {option.label}
              </label>
            ))}
          </div>
        )}
        <label className="block text-sm font-medium">
          {action === 'review' ? 'Outcome and rationale' : 'Reason for decision'}
          <textarea
            required
            maxLength={1000}
            rows={3}
            value={reason}
            onChange={event => setReason(event.target.value)}
            disabled={queued}
            aria-describedby={residentCanReadReason ? reasonHelpId : undefined}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-white/10 dark:bg-slate-900 dark:text-white"
          />
        </label>
        {residentCanReadReason && (
          <p id={reasonHelpId} className="text-sm text-slate-600 dark:text-slate-400">
            The resident can read this {action === 'review' ? 'outcome' : 'reason'} in Reporting notices.
          </p>
        )}
        {queued && (
          <p role="status" className="text-sm text-amber-800 dark:text-amber-300">
            {saving ? 'Decision submitted. Waiting for confirmation…' : 'Decision submitted. Use Check decision status to see the result.'}
          </p>
        )}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
        <button
          type="submit"
          disabled={!queued && (!reason.trim() || (config.options && !decision))}
          className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
        >
          {saving ? (queued ? 'Checking status…' : 'Saving…') : queued ? 'Check decision status' : 'Save decision'}
        </button>
      </fieldset>
    </form>
  );
}

function CaseDetail({ label, value }) {
  if (!value) return null;
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words text-sm">{value}</dd>
    </div>
  );
}

function FabricatedReportCase({ record, onSaved }) {
  const reportId = record.reportId || record.id;
  const action = currentAction(record);
  const restrictionEnd = formatDate(record.restrictedUntil);
  return (
    <article className="glass-panel rounded-2xl p-5 text-slate-800 dark:text-slate-200">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold text-slate-900 dark:text-white">{record.incidentType || 'Incident report'}</h2>
          {record.location && <p className="mt-1 break-words text-sm">{record.location}</p>}
          <p className="mt-1 break-all text-xs text-slate-500 dark:text-slate-400">{reportId}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs font-semibold">
          <span className="rounded-full bg-slate-100 px-3 py-1 dark:bg-slate-700">
            {CASE_LABELS[record.state] || 'Fabrication review'}
          </span>
          {record.reviewStatus === 'pending' && (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
              Administrative review pending
            </span>
          )}
          {record.appealStatus === 'open' && (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
              Appeal pending
            </span>
          )}
        </div>
      </header>
      <Link
        to={`/incidents/${encodeURIComponent(reportId)}`}
        className="mt-3 inline-block text-sm font-semibold text-primary-600 underline dark:text-primary-400"
      >
        View incident report
      </Link>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <CaseDetail label="Classified by Tanod" value={record.classifiedByName} />
        <CaseDetail label="Classified on" value={formatDate(record.classifiedAt)} />
        <CaseDetail label="Tanod’s classification reason" value={record.classificationReason} />
        <CaseDetail label="Barangay admin’s decision reason" value={record.decisionReason} />
        <CaseDetail label="Decision recorded on" value={formatDate(record.decidedAt)} />
        <CaseDetail label="Violation number" value={record.violationNumber} />
        <CaseDetail
          label={record.state === 'overturned' ? 'Original penalty' : 'Penalty'}
          value={PENALTY_LABELS[record.penalty]}
        />
        {record.state === 'confirmed' && <CaseDetail label="Reporting restriction ends" value={restrictionEnd} />}
        <CaseDetail label="Administrative review outcome" value={record.reviewResolution} />
        <CaseDetail label="Administrative review completed on" value={formatDate(record.reviewedAt)} />
        <CaseDetail label="Resident’s appeal" value={record.appealReason} />
        <CaseDetail label="Appeal submitted on" value={formatDate(record.appealedAt)} />
        <CaseDetail label="Appeal outcome" value={APPEAL_LABELS[record.appealStatus]} />
        <CaseDetail label="Appeal decision reason" value={record.appealResolution} />
        <CaseDetail label="Appeal decided on" value={formatDate(record.appealResolvedAt)} />
      </dl>
      {action && <CaseDecision key={action} reportId={reportId} action={action} onSaved={onSaved} />}
    </article>
  );
}

const SUCCESS_MESSAGES = {
  confirm: 'The classification decision has been saved.',
  review: 'The administrative review outcome has been saved.',
  appeal: 'The appeal decision has been saved.',
};

export default function FabricatedReportReviewsPage() {
  const { assignedBarangayPsgc } = useAuth();
  const [searchParams] = useSearchParams();
  const reportId = searchParams.get('reportId');
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!assignedBarangayPsgc) return undefined;
    const request = { barangayPsgc: assignedBarangayPsgc, attempt };
    setResult(request);
    const scopedCases = query(
      collection(db, 'incident_fabrication_cases'),
      where('barangayPsgc', '==', assignedBarangayPsgc),
    );
    let listening = true;
    const unsubscribe = onSnapshot(scopedCases, { includeMetadataChanges: true }, snapshot => {
      if (!listening || snapshot.metadata.fromCache) return;
      const records = snapshot.docs.map(recordData).sort(
        (a, b) => dateMillis(b.classifiedAt) - dateMillis(a.classifiedAt),
      );
      setResult({ ...request, records });
    }, error => {
      if (listening) setResult({ ...request, errorCode: error.code || 'unknown' });
    });
    return () => {
      listening = false;
      unsubscribe();
    };
  }, [assignedBarangayPsgc, attempt]);

  const currentResult = result?.barangayPsgc === assignedBarangayPsgc && result?.attempt === attempt ? result : null;
  const records = currentResult?.records;
  const errorCode = currentResult?.errorCode;
  const visibleCases = (records || []).filter(record => {
    if (reportId) return record.id === reportId;
    return showAll || currentAction(record);
  });

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Fabricated Report Reviews</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Review Tanod classifications, escalated violations, and resident appeals in your barangay.</p>
        </div>
        {reportId ? (
          <Link to="/fabricated-reports" className="text-sm font-semibold text-primary-600 underline dark:text-primary-400">
            Back to report reviews
          </Link>
        ) : assignedBarangayPsgc && (
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input type="checkbox" checked={showAll} onChange={event => setShowAll(event.target.checked)} />
            Include decided cases
          </label>
        )}
      </div>
      {status?.barangayPsgc === assignedBarangayPsgc && status?.message && (
        <p role="status" className="mb-4 text-sm text-emerald-700 dark:text-emerald-300">{status.message}</p>
      )}
      {!assignedBarangayPsgc && (
        <p className="glass-panel rounded-2xl p-5 text-sm text-slate-600 dark:text-slate-400">
          A barangay assignment is required to open report reviews.
        </p>
      )}
      {errorCode && (
        <div className="glass-panel rounded-2xl p-5">
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {errorCode === 'permission-denied'
              ? 'Access to this review queue was denied. Ask your Super Admin to verify your barangay assignment. If it is correct, ask your ISROUTE administrator to check that the Fabricated Report Control rules are deployed.'
              : 'Report reviews could not be loaded. Check your connection and try again.'}
          </p>
          <button
            type="button"
            onClick={() => setAttempt(previous => previous + 1)}
            className="mt-3 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
          >
            Retry
          </button>
        </div>
      )}
      {assignedBarangayPsgc && !errorCode && !records && <p role="status">Loading report cases…</p>}
      {records && visibleCases.length === 0 && (
        <p className="glass-panel rounded-2xl p-5 text-sm text-slate-600 dark:text-slate-400">
          {reportId ? 'No fabrication case was found for this report.' : 'There are no fabricated report cases to display.'}
        </p>
      )}
      <div className="space-y-4">
        {visibleCases.map(record => (
          <FabricatedReportCase
            key={record.id}
            record={record}
            onSaved={action => setStatus({ barangayPsgc: assignedBarangayPsgc, message: SUCCESS_MESSAGES[action] })}
          />
        ))}
      </div>
    </div>
  );
}
