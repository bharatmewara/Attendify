/**
 * Attendify Duration Formatter Utility
 *
 * Normalizes all durations across Attendify HRMS into the standard format:
 *   - '8h 30m'
 *   - '7h 45m'
 *   - '6h 00m'
 *   - '45m'
 *   - 'Not marked'
 *
 * Prevents issues where decimal hours (e.g. 7.93) or unformatted strings were
 * incorrectly displayed as '7:93h' or '7.93 hrs'.
 */

export function parseDurationToMinutes(val, options = {}) {
  const { punchIn = null, punchOut = null } = options;

  // 1. If punchIn and punchOut are provided, calculate directly from timestamps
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

  // 2. Handle string formats
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '—') return 0;

    // Colon format like '08:30' or '7:93'
    if (trimmed.includes(':')) {
      const parts = trimmed.split(':');
      const h = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      if (!isNaN(h) && !isNaN(m)) {
        return Math.max(0, h * 60 + m);
      }
    }

    // String with 'h' or 'hrs' (e.g. '8h 30m', '7.93 hrs')
    const cleaned = trimmed.replace(/hrs?|h|min|m/gi, '').trim();
    const num = parseFloat(cleaned);
    if (!isNaN(num)) {
      return Math.max(0, Math.round(num * 60));
    }
    return 0;
  }

  // 3. Handle numeric values (decimal hours, e.g. 7.93, 8.5)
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

export function formatHoursDiff(val, expectedHours = 9) {
  const totalMinutes = parseDurationToMinutes(val);
  if (totalMinutes <= 0) return '—';

  const expectedMinutes = Math.round(expectedHours * 60);
  const diffMinutes = totalMinutes - expectedMinutes;

  if (diffMinutes === 0) return '0m';

  const sign = diffMinutes > 0 ? '+' : '-';
  const absDiff = Math.abs(diffMinutes);
  const h = Math.floor(absDiff / 60);
  const m = absDiff % 60;

  if (h === 0) {
    return `${sign}${m}m`;
  }
  return `${sign}${h}h ${String(m).padStart(2, '0')}m`;
}

export default formatDuration;
