import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Loader2, MapPin, Search } from 'lucide-react';
import { apiService } from '../services/apiService';
import { useBarangayBoundaries } from '../hooks/useBarangayBoundaries';
import {
  addBoundaryLayers, BOUNDARY_FILL, fitBoundaries, MAP_CENTER, MAP_STYLE,
  setBoundarySelection, showBoundaries, sortBoundaryFeatures,
} from '../utils/barangayMap';

const FIELD = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 dark:border-white/10 dark:bg-slate-900 dark:text-white';
const PRIMARY = 'rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50';
const SECONDARY = 'rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-white/15';
const REVIEW_LABEL = {
  invalid_coordinates: 'Missing or invalid coordinates',
  outside: 'Outside all barangays',
  conflict: 'Overlapping boundaries',
};

function BoundaryMap({ features, selectedPsgc, onSelect }) {
  const container = useRef(null);
  const map = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      const instance = new maplibregl.Map({ container: container.current, style: MAP_STYLE, center: MAP_CENTER, zoom: 12 });
      map.current = instance;
      instance.addControl(new maplibregl.NavigationControl(), 'top-right');
      instance.on('load', () => {
        addBoundaryLayers(instance);
        instance.on('click', BOUNDARY_FILL, event => onSelect(event.features[0].properties.psgc));
        instance.on('mouseenter', BOUNDARY_FILL, () => { instance.getCanvas().style.cursor = 'pointer'; });
        instance.on('mouseleave', BOUNDARY_FILL, () => { instance.getCanvas().style.cursor = ''; });
        setReady(true);
      });
      return () => instance.remove();
    } catch {
      setError('The map could not open. Use the barangay list to make a selection.');
      return undefined;
    }
  }, [onSelect]);

  useEffect(() => {
    if (!ready) return;
    showBoundaries(map.current, features);
    fitBoundaries(map.current, features, { duration: 0 });
  }, [features, ready]);

  useEffect(() => {
    if (!ready) return;
    setBoundarySelection(map.current, selectedPsgc);
    const selected = features.find(feature => feature.properties.psgc === selectedPsgc);
    if (selected) fitBoundaries(map.current, [selected], { duration: 400 });
  }, [features, ready, selectedPsgc]);

  return (
    <div className="relative min-h-[400px] overflow-hidden rounded-2xl bg-slate-100 dark:bg-slate-900">
      <div ref={container} aria-label="Map of Bacolod City barangays" className="absolute inset-0" />
      {error && <p role="alert" className="absolute inset-x-4 top-4 rounded-xl bg-white p-3 text-sm text-slate-800">{error}</p>}
    </div>
  );
}

function ReviewPanel() {
  const [records, setRecords] = useState([]);
  const [selected, setSelected] = useState(null);
  const [coordinates, setCoordinates] = useState({ lat: '', lng: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setRecords(await apiService.getBoundaryReview());
      setError('');
    } catch (error) {
      setError(error.message || 'Reports awaiting boundary review could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const saveLocation = async event => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const result = await apiService.relocateIncident({
        collection: selected.collection, id: selected.id, lat: coordinates.lat, lng: coordinates.lng,
      });
      setSelected(null);
      setMessage(result.barangayName ? 'Verified inside ' + result.barangayName + '.'
        : 'Coordinates saved. ' + REVIEW_LABEL[result.boundaryStatus] + '.');
      await refresh();
    } catch (error) {
      setError(error.message || 'Coordinates could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="glass-card mt-6 p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Incidents awaiting boundary review</h2>
        <button type="button" onClick={refresh} disabled={loading} className={SECONDARY}>Refresh</button>
      </div>
      {error && <p role="alert" className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {message && <p role="status" className="mb-3 text-sm text-green-700 dark:text-green-400">{message}</p>}
      {loading ? <p className="text-sm text-slate-500">Loading reports…</p> : records.length === 0
        ? <p className="text-sm text-slate-500">No reports are awaiting boundary review.</p>
        : (
          <ul className="max-h-80 divide-y divide-slate-200 overflow-y-auto dark:divide-white/10">
            {records.map(record => (
              <li key={record.collection + '/' + record.id} className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{record.type || record.crimeType || record.crime_type || 'Incident'}</p>
                  <p className="text-sm text-slate-500 dark:text-slate-400">{record.location || record.id} · {REVIEW_LABEL[record.boundaryStatus]}</p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {record.collection === 'incidents' && <Link to={'/incidents/' + encodeURIComponent(record.id)} className={SECONDARY}>View report</Link>}
                  <button type="button" className={SECONDARY} onClick={() => {
                    setMessage('');
                    setSelected(record);
                    setCoordinates({ lat: record.lat ?? record.latitude ?? '', lng: record.lng ?? record.longitude ?? '' });
                  }}>Edit location</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      {selected && (
        <form onSubmit={saveLocation} className="mt-4 grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-white/10">
          <label className="text-sm font-medium">Latitude
            <input className={FIELD} value={coordinates.lat} type="number" min="-90" max="90" step="any" required
              onChange={event => setCoordinates({ ...coordinates, lat: event.target.value })} />
          </label>
          <label className="text-sm font-medium">Longitude
            <input className={FIELD} value={coordinates.lng} type="number" min="-180" max="180" step="any" required
              onChange={event => setCoordinates({ ...coordinates, lng: event.target.value })} />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" disabled={saving} className={PRIMARY}>{saving ? 'Saving…' : 'Verify and save'}</button>
            <button type="button" disabled={saving} className={SECONDARY} onClick={() => setSelected(null)}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}

export default function BarangayBoundariesPage() {
  const { features, error: boundaryError, loading: boundaryLoading } = useBarangayBoundaries();
  const [accounts, setAccounts] = useState([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountError, setAccountError] = useState('');
  const [psgc, setPsgc] = useState('');
  const [search, setSearch] = useState('');
  const [uid, setUid] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const refreshAccounts = useCallback(async () => {
    setAccountsLoading(true);
    try {
      setAccounts(await apiService.getBrgyAdmins());
      setAccountError('');
    } catch (error) {
      setAccountError(error.message || 'Administrator accounts could not be loaded.');
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  useEffect(() => { refreshAccounts(); }, [refreshAccounts]);

  const sorted = useMemo(() => sortBoundaryFeatures(features), [features]);
  const byPsgc = useMemo(() => new Map(accounts.filter(account => account.assignedBarangayPsgc)
    .map(account => [account.assignedBarangayPsgc, account])), [accounts]);
  const selected = sorted.find(feature => feature.properties.psgc === psgc)?.properties;
  const assigned = byPsgc.get(psgc);
  const candidate = accounts.find(account => account.uid === uid);
  const query = search.trim().toLowerCase();
  const visible = sorted.filter(({ properties }) => {
    const admin = byPsgc.get(properties.psgc);
    const searchable = [properties.name, properties.psgc, admin?.name, admin?.email].join(' ').toLowerCase();
    return searchable.includes(query);
  });

  const select = useCallback(next => {
    setPsgc(next);
    setUid('');
    setNotice('');
    setError('');
  }, []);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await apiService.assignBarangayAdmin(confirmation.input);
      setNotice(confirmation.name + ' is assigned to ' + confirmation.barangay + '.');
      setConfirmation(null);
      setUid('');
    } catch (error) {
      setError(error.message || 'The assignment could not be saved.');
      setConfirmation(null);
    } finally {
      setSaving(false);
      await refreshAccounts();
    }
  };

  const confirmAssignment = () => {
    if (!candidate || !selected) return;
    setConfirmation({
      input: { psgc, uid, expectedAssignedUid: assigned?.uid || null, expectedPreviousPsgc: candidate.assignedBarangayPsgc || null },
      name: candidate.name || candidate.email,
      barangay: selected.name,
      previous: candidate.assignedBarangayName,
      displaced: assigned && assigned.uid !== uid ? assigned.name || assigned.email : null,
    });
  };

  return (
    <div className="mx-auto max-w-[1600px] p-4 sm:p-6 lg:p-8">
      <h1 className="mb-1 text-3xl font-bold text-slate-900 dark:text-white">Barangay Boundaries</h1>
      <p className="mb-5 text-sm text-slate-500 dark:text-slate-400">Select a Bacolod City barangay to view its boundary and assign an administrator.</p>
      {(boundaryError || accountError || error) && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{boundaryError || accountError || error}</p>}
      {notice && <p role="status" className="mb-4 rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-500/10 dark:text-green-300">{notice}</p>}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
        <section className="glass-card p-3">
          <BoundaryMap features={sorted} selectedPsgc={psgc} onSelect={select} />
        </section>
        <section className="glass-card p-4">
          <label className="relative block">
            <span className="sr-only">Search barangays and administrators</span>
            <Search size={16} className="pointer-events-none absolute left-3 top-3 text-slate-400" />
            <input className={FIELD + ' pl-9'} value={search} onChange={event => setSearch(event.target.value)}
              placeholder="Search barangay, PSGC, or admin" />
          </label>
          {boundaryLoading || accountsLoading ? (
            <p className="flex items-center gap-2 py-4 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading boundaries and accounts…</p>
          ) : (
            <ul className="mt-2 max-h-56 overflow-y-auto">
              {visible.map(({ properties }) => (
                <li key={properties.psgc}>
                  <button type="button" aria-pressed={psgc === properties.psgc} onClick={() => select(properties.psgc)}
                    className={'w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-white/10 ' + (psgc === properties.psgc ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' : '')}>
                    <span className="block font-medium">{properties.name}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{byPsgc.get(properties.psgc)?.name || byPsgc.get(properties.psgc)?.email || 'Unassigned'}</span>
                  </button>
                </li>
              ))}
              {visible.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No matching barangays.</li>}
            </ul>
          )}
          {selected && (
            <div className="mt-4 border-t border-slate-200 pt-4 dark:border-white/10">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white"><MapPin size={17} className="text-blue-600" />{selected.name}</h2>
              <dl className="my-3 grid grid-cols-2 gap-2 text-sm">
                <div><dt className="text-slate-500">PSGC</dt><dd>{selected.psgc}</dd></div>
                <div><dt className="text-slate-500">Area</dt><dd>{selected.area_km2} km²</dd></div>
                <div className="col-span-2">
                  <dt className="text-slate-500">Assigned administrator</dt>
                  <dd>{assigned ? (assigned.name || assigned.email) + (assigned.isActive ? '' : ' (Inactive)') : 'Unassigned'}</dd>
                  {assigned?.name && assigned.email && <dd className="text-xs text-slate-500">{assigned.email}</dd>}
                </div>
              </dl>
              <label className="block text-sm font-medium">
                Barangay Administrator
                <select className={FIELD + ' mt-1'} value={uid} onChange={event => setUid(event.target.value)} disabled={accountsLoading || Boolean(accountError)}>
                  <option value="">Select an administrator</option>
                  {accounts.filter(account => account.uid !== assigned?.uid).map(account => (
                    <option key={account.uid} value={account.uid}>
                      {account.name || account.email}{account.assignedBarangayName ? ' · ' + account.assignedBarangayName : ''}{account.isActive ? '' : ' (Inactive)'}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className={PRIMARY + ' mt-3'} disabled={!candidate || saving} onClick={confirmAssignment}>
                {assigned ? 'Change assignment' : 'Assign admin'}
              </button>
            </div>
          )}
        </section>
      </div>
      <ReviewPanel />
      {confirmation && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="confirm-assignment" className="glass-panel w-full max-w-md rounded-2xl p-6">
            <h2 id="confirm-assignment" className="text-lg font-semibold text-slate-900 dark:text-white">Confirm barangay assignment</h2>
            <p className="mt-2 text-sm">Assign {confirmation.name} to {confirmation.barangay}?</p>
            {confirmation.previous && <p className="mt-2 text-sm">Their assignment to {confirmation.previous} will be removed.</p>}
            {confirmation.displaced && <p className="mt-2 text-sm">{confirmation.displaced} will become unassigned.</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className={SECONDARY} disabled={saving} onClick={() => setConfirmation(null)}>Cancel</button>
              <button type="button" className={PRIMARY} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save assignment'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
