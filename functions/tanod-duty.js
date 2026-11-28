const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dutyHour = /^([01][0-9]|2[0-3]):00$/;

function isTanodOnDuty(schedule, now = Date.now()) {
  const { dutyDays, allDay, startTime, endTime } = schedule || {};
  if (!Array.isArray(dutyDays) || !dutyDays.length || new Set(dutyDays).size !== dutyDays.length
      || !dutyDays.every(day => weekdays.includes(day))) return false;

  const pht = new Date(now + 8 * 60 * 60 * 1000);
  const day = pht.getUTCDay();
  const today = dutyDays.includes(weekdays[day]);
  if (allDay === true) return today && startTime === null && endTime === null;
  if (allDay !== false || typeof startTime !== 'string' || typeof endTime !== 'string'
      || !dutyHour.test(startTime) || !dutyHour.test(endTime) || startTime === endTime) return false;

  const hour = `${String(pht.getUTCHours()).padStart(2, '0')}:00`;
  if (startTime < endTime) return today && hour >= startTime && hour < endTime;
  const yesterday = dutyDays.includes(weekdays[(day + 6) % 7]);
  return (today && hour >= startTime) || (yesterday && hour < endTime);
}

module.exports = { isTanodOnDuty };
