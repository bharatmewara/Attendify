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
  const hlApplied = Boolean(record.hl_applied || s === 'half_day');
  const isPast = record.work_date && toDateKey(record.work_date) < toDateKey(new Date());
  const hasIn = Boolean(record.punch_in_time);
  const hasOut = Boolean(record.punch_out_time);

  // Missing punches detection on past dates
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
