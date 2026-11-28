const { db } = require('../config/database');
const { writeCrime } = require('../../../../functions/barangay-access');
const { listRecords, withRecord, recordUid, respondToError } = require('../middleware/incidentScope');

const genders = ['', 'Male', 'Female'];

function toMillis(timestamp) {
  return timestamp?.toMillis?.() || Date.parse(timestamp) || 0;
}

function recentFirst(records) {
  return records.sort((a, b) => toMillis(b.timestamp || b.createdAt) - toMillis(a.timestamp || a.createdAt));
}

function recordInput(body, editing = false) {
  const {
    latitude, longitude, crimeType, timestamp, location,
    complainant, respondent, status, complainant_gender, respondent_gender,
    involved_person_name, involved_person_gender,
  } = body;

  if (!crimeType || !timestamp || (!editing && (latitude == null || longitude == null))) {
    return { error: 'Location, crime type and timestamp are required.' };
  }
  if ([complainant_gender, respondent_gender, involved_person_gender].some(gender => !genders.includes(gender || ''))) {
    return { error: 'Invalid gender.' };
  }

  return { data: {
    ...(latitude !== undefined ? { latitude } : {}),
    ...(longitude !== undefined ? { longitude } : {}),
    crime_type: crimeType, timestamp, location: location || '',
    complainant: complainant || '', respondent: respondent || '',
    complainant_gender: complainant_gender || '', respondent_gender: respondent_gender || '',
    involved_person_name: involved_person_name || '', involved_person_gender: involved_person_gender || '',
    ...(status ? { status } : {}),
  } };
}

function route(handler) {
  return async (req, res) => {
    try {
      return await handler(req, res, recordUid(req));
    } catch (error) {
      return respondToError(res, error);
    }
  };
}

exports.getCrimes = route(async (req, res, uid) => {
  const { timePeriod } = req.query;
  const crimes = recentFirst(await listRecords(uid, 'crimes', 'active'));
  const inPeriod = crime => {
    if (!crime.timestamp) return false;
    const hour = new Date(toMillis(crime.timestamp)).getHours();
    return (hour >= 6 && hour < 12 ? 'morning' : 'night') === timePeriod;
  };
  return res.json(timePeriod && timePeriod !== 'all' ? crimes.filter(inPeriod) : crimes);
});

exports.getAllCrimes = route(async (req, res, uid) => res.json(recentFirst(await listRecords(uid, 'crimes'))));
exports.getArchivedCrimes = route(async (req, res, uid) => res.json(recentFirst(await listRecords(uid, 'crimes', 'archived'))));

exports.createCrime = route(async (req, res, uid) => {
  const input = recordInput(req.body);
  if (input.error) return res.status(400).json({ error: input.error });
  const { id } = await writeCrime(db, uid, input.data);
  return res.status(201).json({ id, message: 'Crime report created' });
});

exports.updateCrime = route(async (req, res, uid) => {
  const input = recordInput(req.body, true);
  if (input.error) return res.status(400).json({ error: input.error });
  await writeCrime(db, uid, input.data, req.params.id);
  return res.json({ message: 'Crime report updated' });
});

function changeStatus(status, message) {
  return route(async (req, res, uid) => {
    await withRecord(uid, 'crimes', req.params.id, (record, ref, tx) => {
      tx.update(ref, { status, updatedAt: new Date() });
    });
    return res.json({ message });
  });
}

exports.archiveCrime = changeStatus('archived', 'Crime report archived');
exports.restoreCrime = changeStatus('active', 'Crime report restored');

exports.getStatistics = route(async (req, res, uid) => {
  const crimes = recentFirst(await listRecords(uid, 'crimes'));
  const active = crimes.filter(crime => crime.status === 'active');
  const locations = new Map();
  for (const crime of active) {
    const latitude = crime.latitude ?? crime.lat;
    const longitude = crime.longitude ?? crime.lng;
    if (latitude == null || longitude == null) continue;
    const key = latitude + ',' + longitude;
    if (!locations.has(key)) locations.set(key, { latitude, longitude, crime_count: 0 });
    locations.get(key).crime_count++;
  }
  const highRiskLocations = [...locations.values()]
    .filter(area => area.crime_count >= 10)
    .sort((a, b) => b.crime_count - a.crime_count);
  return res.json({
    activeCrimes: active.length,
    archivedCrimes: crimes.filter(crime => crime.status === 'archived').length,
    highRiskAreas: highRiskLocations.length,
    recentCrimes: active.slice(0, 10),
    highRiskLocations,
  });
});
