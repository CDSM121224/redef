export function formatScheduleTime(value) {
  const [hours, minute] = value.split(':');
  const hour = Number(hours);
  return `${hour % 12 || 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
}
