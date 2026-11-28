import { formatScheduleTime } from './scheduleTime';

export const DUTY_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Duty times are recurring Philippine wall-clock hours.
export const DUTY_HOURS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);

export function getTanodScheduleError(schedule) {
  const { dutyDays, allDay, startTime, endTime } = schedule ?? {};
  if (!Array.isArray(dutyDays) || !dutyDays.length) return 'Select at least one duty day.';
  if (new Set(dutyDays).size !== dutyDays.length || !dutyDays.every(day => DUTY_DAYS.includes(day))) {
    return 'Select valid duty days from Monday through Sunday.';
  }
  if (allDay === true && startTime === null && endTime === null) return '';
  if (allDay !== false || !DUTY_HOURS.includes(startTime) || !DUTY_HOURS.includes(endTime)) {
    return 'Select a start and end time or choose All Day.';
  }
  return startTime === endTime ? 'Start and end times must differ unless All Day is selected.' : '';
}

export function isTanodOnDuty(schedule, now = Date.now()) {
  if (getTanodScheduleError(schedule)) return false;

  const { dutyDays, allDay, startTime, endTime } = schedule;
  const pht = new Date(now + 8 * 60 * 60 * 1000);
  const day = (pht.getUTCDay() + 6) % DUTY_DAYS.length;
  const today = dutyDays.includes(DUTY_DAYS[day]);
  if (allDay) return today;

  const hour = DUTY_HOURS[pht.getUTCHours()];
  if (startTime < endTime) return today && hour >= startTime && hour < endTime;

  const yesterday = dutyDays.includes(DUTY_DAYS[(day + DUTY_DAYS.length - 1) % DUTY_DAYS.length]);
  return (today && hour >= startTime) || (yesterday && hour < endTime);
}

export function formatTanodSchedule(schedule) {
  if (!schedule) return '';
  if (typeof schedule === 'string') return schedule;

  const { dutyDays, allDay, startTime, endTime } = schedule;
  const days = dutyDays.map(day => day.slice(0, 3)).join(', ');
  if (allDay) return `${days} · All Day`;
  const nextDay = endTime < startTime ? ' (next day)' : '';
  return `${days} · ${formatScheduleTime(startTime)} – ${formatScheduleTime(endTime)}${nextDay}`;
}
