/**
 * Attendify Duration Formatter Utility (Backend)
 */

export function parseDurationToMinutes(val, options = {}) {
  const { punchIn = null, punchOut = null } = options;

  if (punchIn && punchOut) {
    const start = new Date(punchIn).getTime();
    const end = new Date(punchOut).getTime();
    if (!isNaN(start) && !isNaN(end) && end > start) {
      return Math.round((end - start) / 60000);
    }
  }

  if (val === null || val === undefined || val === '') {
    return 0;
  }

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '—') return 0;

    if (trimmed.includes(':')) {
      const parts = trimmed.split(':');
      const h = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      if (!isNaN(h) && !isNaN(m)) {
        return Math.max(0, h * 60 + m);
      }
    }

    const cleaned = trimmed.replace(/hrs?|h|min|m/gi, '').trim();
    const num = parseFloat(cleaned);
    if (!isNaN(num)) {
      return Math.max(0, Math.round(num * 60));
    }
    return 0;
  }

  if (typeof val === 'number') {
    if (isNaN(val) || val <= 0) return 0;
    return Math.max(0, Math.round(val * 60));
  }

  return 0;
}

export function formatDuration(val, options = {}) {
  const {
    fallback = 'Not marked',
    punchIn = null,
    punchOut = null,
    padHours = false,
  } = options;

  const totalMinutes = parseDurationToMinutes(val, { punchIn, punchOut });

  if (totalMinutes <= 0) {
    return fallback;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0 && minutes > 0) {
    return `${minutes}m`;
  }

  const hoursStr = padHours ? String(hours).padStart(2, '0') : String(hours);
  const minutesStr = String(minutes).padStart(2, '0');

  return `${hoursStr}h ${minutesStr}m`;
}

export default formatDuration;
