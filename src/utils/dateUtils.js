/**
 * Attendify Safe Date & Attendance Status Utilities
 * 
 * Prevents timezone conversion bugs (e.g. UTC midnight shifting date to previous day).
 * Provides centralized status configuration matching HR One HRMS design.
 */

export const toDateKey = (value) => {
  if (!value) return '';
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  const raw = String(value).trim();
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];

  const date = new Date(raw);
  if (!Number.isNaN(date.getTime())) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  return raw;
};

export const formatDateKey = (dateKey, options = {}) => {
  if (!dateKey) return '';
  const key = toDateKey(dateKey);
  const parts = key.split('-').map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return String(dateKey);
  }
  const [year, month, day] = parts;
  const d = new Date(year, month - 1, day);
  return d.toLocaleDateString('en-GB', options);
};

export const formatDisplayTime = (timeVal) => {
  if (!timeVal) return '—';
  if (timeVal instanceof Date) {
    return timeVal.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const str = String(timeVal).trim();
  // If ISO string
  if (str.includes('T')) {
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }
  // If HH:mm or HH:mm:ss
  if (/^\d{1,2}:\d{2}/.test(str)) {
    const [hh, mm] = str.split(':').map(Number);
    const period = hh >= 12 ? 'PM' : 'AM';
    const h12 = hh % 12 || 12;
    return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${period}`;
  }
  return str;
};

export const getAttendanceStatusConfig = (status, record = {}) => {
  const s = String(status || '').toLowerCase();
  const isEarlyRelease = Boolean(record?.is_early_release);
  const hlApplied = !isEarlyRelease && Boolean(record?.hl_applied || s === 'half_day');
  const isPast = record?.work_date && toDateKey(record.work_date) < toDateKey(new Date());
  const hasIn = Boolean(record?.punch_in_time);
  const hasOut = Boolean(record?.punch_out_time);

  // Early Release approved -> ALWAYS Full Day Present & punch-out is NOT required
  if (isEarlyRelease && (hasIn || s === 'present' || s === 'half_day')) {
    return {
      code: 'ER',
      label: 'Early Release (Full Day)',
      color: 'success',
      bg: '#f0fdf4',
      border: '#16a34a',
      chipBg: '#15803d',
      textColor: '#ffffff',
      isEarlyRelease: true,
      isMissingPunch: false,
    };
  }

  // Missing punches detection on past dates (never triggers on Early Release)
  if (isPast && hasIn && !hasOut) {
    return {
      code: 'MP',
      label: 'Missing Punch Out',
      color: 'warning',
      bg: '#fff7ed',
      border: '#ea580c',
      chipBg: '#ea580c',
      textColor: '#ffffff',
      isMissingPunch: true,
      missingType: 'missing_punch_out',
    };
  }

  if (s === 'on_duty') {
    return {
      code: 'OD',
      label: 'On Duty',
      color: 'info',
      bg: '#eff6ff',
      border: '#2563eb',
      chipBg: '#2563eb',
      textColor: '#ffffff',
      isMissingPunch: false,
    };
  }

  if (hlApplied) {
    return {
      code: 'HL',
      label: 'Half Day',
      color: 'warning',
      bg: '#fff7ed',
      border: '#f97316',
      chipBg: '#f97316',
      textColor: '#ffffff',
      isMissingPunch: false,
    };
  }

  if (s === 'present') {
    return {
      code: 'P',
      label: 'Present',
      color: 'success',
      bg: '#f0fdf4',
      border: '#16a34a',
      chipBg: '#16a34a',
      textColor: '#ffffff',
      isMissingPunch: false,
    };
  }

  if (s === 'on_leave') {
    return {
      code: 'L',
      label: 'On Leave',
      color: 'info',
      bg: '#fef3c7',
      border: '#d97706',
      chipBg: '#d97706',
      textColor: '#ffffff',
      isMissingPunch: false,
    };
  }

  if (s === 'holiday') {
    return {
      code: 'H',
      label: 'Holiday',
      color: 'default',
      bg: '#fefce8',
      border: '#ca8a04',
      chipBg: '#ca8a04',
      textColor: '#ffffff',
      isMissingPunch: false,
    };
  }

  if (s === 'weekend' || s === 'weekly_off') {
    return {
      code: 'WO',
      label: 'Weekly Off',
      color: 'default',
      bg: '#f8fafc',
      border: '#94a3b8',
      chipBg: '#64748b',
      textColor: '#ffffff',
      isMissingPunch: false,
    };
  }

  if (s === 'absent') {
    return {
      code: 'A',
      label: 'Absent',
      color: 'error',
      bg: '#fef2f2',
      border: '#dc2626',
      chipBg: '#dc2626',
      textColor: '#ffffff',
      isMissingPunch: false,
    };
  }

  return {
    code: '—',
    label: s ? s.toUpperCase() : 'Not Marked',
    color: 'default',
    bg: '#ffffff',
    border: 'rgba(0,0,0,0.12)',
    chipBg: '#94a3b8',
    textColor: '#ffffff',
    isMissingPunch: false,
  };
};

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const evaluateClientDateWeekoff = (dateOrKey, weekoffConfig = null) => {
  const key = toDateKey(dateOrKey);
  if (!key) return { isWeeklyOff: false, isDeclaredWorking: false, label: null };

  const overrides = Array.isArray(weekoffConfig?.overrides) ? weekoffConfig.overrides : [];
  const ov = overrides.find((o) => toDateKey(o.override_date) === key);
  if (ov) {
    if (ov.day_type === 'working_day') {
      return { isWeeklyOff: false, isDeclaredWorking: true, label: ov.title || 'Declared Working Day' };
    }
    return { isWeeklyOff: true, isDeclaredWorking: false, label: ov.title || 'Declared Week Off' };
  }

  const parts = key.split('-').map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { isWeeklyOff: false, isDeclaredWorking: false, label: null };
  }
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const dayName = WEEKDAY_NAMES[dt.getDay()];
  const nth = Math.floor((parts[2] - 1) / 7) + 1;
  const ord = nth === 1 ? '1st' : nth === 2 ? '2nd' : nth === 3 ? '3rd' : `${nth}th`;

  const rule = weekoffConfig?.rule;
  const offDays = Array.isArray(rule?.weekly_off_days)
    ? rule.weekly_off_days.map((d) => String(d).toLowerCase())
    : ['sunday'];
  const satPolicy = String(rule?.saturday_policy || 'all_working');

  if (dayName === 'Saturday') {
    if (satPolicy === 'all_off' || offDays.includes('saturday')) {
      return { isWeeklyOff: true, isDeclaredWorking: false, label: 'Saturday (Weekly Off)' };
    }
    if (satPolicy === '2nd_and_4th_off' && (nth === 2 || nth === 4)) {
      return { isWeeklyOff: true, isDeclaredWorking: false, label: `${ord} Saturday Off` };
    }
    if (satPolicy === '1st_and_3rd_off' && (nth === 1 || nth === 3)) {
      return { isWeeklyOff: true, isDeclaredWorking: false, label: `${ord} Saturday Off` };
    }
  }

  if (offDays.includes(dayName.toLowerCase())) {
    return { isWeeklyOff: true, isDeclaredWorking: false, label: `${dayName} (Weekly Off)` };
  }
  return { isWeeklyOff: false, isDeclaredWorking: false, label: null };
};
