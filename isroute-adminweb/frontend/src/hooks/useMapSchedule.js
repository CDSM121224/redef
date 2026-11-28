import { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot, runTransaction } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';

export { formatScheduleTime } from '../utils/scheduleTime';

const DEFAULT_TIMES = { morningStart: '06:00', morningEnd: '18:00', nightStart: '18:00', nightEnd: '06:00' };
const STORAGE_KEY = 'sw-crime-time-boundaries';
const MINUTES_PER_DAY = 24 * 60;
const BACOLOD_UTC_OFFSET_MINUTES = 8 * 60;

function scheduleMinute(value) {
  if (typeof value === 'string') {
    const time = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
    if (time) {
      const minute = Number(time[1]) * 60 + Number(time[2]);
      return minute <= MINUTES_PER_DAY ? minute % MINUTES_PER_DAY : null;
    }
    if (!/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
    value = Number(value);
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 24) return null;
  return Math.round(value * 60) % MINUTES_PER_DAY;
}

function timeValue(minutes) {
  const hour = String(Math.floor(minutes / 60)).padStart(2, '0');
  const minute = String(minutes % 60).padStart(2, '0');
  return `${hour}:${minute}`;
}

function normalizeSchedule(schedule) {
  return Object.fromEntries(Object.entries(DEFAULT_TIMES).map(([field, fallback]) => {
    const minute = scheduleMinute(schedule?.[field]);
    return [field, minute === null ? fallback : timeValue(minute)];
  }));
}

function loadSchedule() {
  try {
    return normalizeSchedule(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return DEFAULT_TIMES;
  }
}

function inWindow(minute, start, end) {
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function getTimePeriod(timestamp, schedule) {
  const date = typeof timestamp?.toDate === 'function' ? timestamp.toDate() : new Date(timestamp);
  if (timestamp == null || Number.isNaN(date.getTime())) return null;

  const minute = (date.getUTCHours() * 60 + date.getUTCMinutes() + BACOLOD_UTC_OFFSET_MINUTES) % MINUTES_PER_DAY;
  const isDay = inWindow(minute, scheduleMinute(schedule.morningStart), scheduleMinute(schedule.morningEnd));
  const isNight = inWindow(minute, scheduleMinute(schedule.nightStart), scheduleMinute(schedule.nightEnd));
  return isDay ? 'morning' : isNight ? 'night' : null;
}

export function useMapSchedule(canEdit) {
  const [boundaries, setBoundaries] = useState(loadSchedule);
  const [pendingEdits, setPendingEdits] = useState({});
  const saveQueue = useRef(Promise.resolve());

  useEffect(() => onSnapshot(doc(db, 'app_settings', 'mapSchedule'), snapshot => {
    if (snapshot.exists()) setBoundaries(normalizeSchedule(snapshot.data()));
  }, error => console.warn('[Map schedule] Could not load settings:', error.message)), []);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(boundaries)); } catch { }
  }, [boundaries]);

  function changeBoundary(field, value) {
    const minute = scheduleMinute(value);
    if (!canEdit || minute === null) return;
    const edit = { time: timeValue(minute) };
    setPendingEdits(previous => ({ ...previous, [field]: edit }));
    saveQueue.current = saveQueue.current.then(() => runTransaction(db, async transaction => {
      const ref = doc(db, 'app_settings', 'mapSchedule');
      const snapshot = await transaction.get(ref);
      const schedule = { ...normalizeSchedule(snapshot.data() ?? boundaries), [field]: edit.time };
      const hours = Object.fromEntries(Object.entries(schedule).map(([key, time]) => [key, scheduleMinute(time) / 60]));
      transaction.set(ref, { ...hours, updatedAt: new Date().toISOString() }, { merge: true });
    })).catch(error => console.warn('[Map schedule] Could not save settings:', error.message)).finally(() => {
      setPendingEdits(previous => {
        if (previous[field] !== edit) return previous;
        const next = { ...previous };
        delete next[field];
        return next;
      });
    });
  }

  const draftTimes = Object.fromEntries(Object.entries(pendingEdits).map(([field, edit]) => [field, edit.time]));
  return { boundaries: Object.keys(draftTimes).length ? { ...boundaries, ...draftTimes } : boundaries, changeBoundary };
}
