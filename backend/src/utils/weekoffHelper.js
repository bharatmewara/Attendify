import { query } from '../db.js';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function normalizeDateStr(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  const m = String(val).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : String(val).trim();
}

export function getOrdinalLabel(n) {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  return `${n}th`;
}

/**
 * Pure check deciding whether a given YYYY-MM-DD date is a weekly off or declared working day.
 */
export function evaluateDateWeekoff({
  dateStr,
  rule = null,
  overridesMap = null,
  shift = null,
}) {
  const key = normalizeDateStr(dateStr);
  if (!key) return { isWeeklyOff: false, isDeclaredWorking: false, label: null };

  // 1. Explicit date override always wins (can declare a Sunday/off as Working Day OR declare any date as Week Off)
  const override = overridesMap instanceof Map ? overridesMap.get(key) : overridesMap?.[key];
  if (override) {
    if (override.day_type === 'working_day') {
      return {
        isWeeklyOff: false,
        isDeclaredWorking: true,
        label: override.title || 'Declared Working Day',
      };
    }
    if (override.day_type === 'week_off') {
      return {
        isWeeklyOff: true,
        isDeclaredWorking: false,
        label: override.title || 'Declared Week Off',
      };
    }
  }

  const parts = key.split('-').map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { isWeeklyOff: false, isDeclaredWorking: false, label: null };
  }
  const utcDate = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dayName = DAY_NAMES[utcDate.getUTCDay()];
  const dayOfMonth = parts[2];
  const nthOfDay = Math.floor((dayOfMonth - 1) / 7) + 1;

  // 2. If company has an explicit weekly-off rule, evaluate it authoritatively
  if (rule && rule.hasExplicitRule !== false) {
    const offDays = Array.isArray(rule.weekly_off_days)
      ? rule.weekly_off_days.map((d) => String(d).toLowerCase())
      : ['sunday'];
    const satPolicy = String(rule.saturday_policy || 'all_working');

    if (dayName === 'Saturday') {
      if (satPolicy === 'all_off' || offDays.includes('saturday')) {
        return { isWeeklyOff: true, isDeclaredWorking: false, label: 'Saturday (Weekly Off)' };
      }
      if (satPolicy === '2nd_and_4th_off' && (nthOfDay === 2 || nthOfDay === 4)) {
        return { isWeeklyOff: true, isDeclaredWorking: false, label: `${getOrdinalLabel(nthOfDay)} Saturday Off` };
      }
      if (satPolicy === '1st_and_3rd_off' && (nthOfDay === 1 || nthOfDay === 3)) {
        return { isWeeklyOff: true, isDeclaredWorking: false, label: `${getOrdinalLabel(nthOfDay)} Saturday Off` };
      }
    }

    if (offDays.includes(dayName.toLowerCase())) {
      return { isWeeklyOff: true, isDeclaredWorking: false, label: `${dayName} (Weekly Off)` };
    }
    return { isWeeklyOff: false, isDeclaredWorking: false, label: null };
  }

  // 3. Fallback when company_weekoff_rules isn't configured yet: check shift.weekly_off_days / shift.working_days
  if (shift) {
    const shiftOffs = Array.isArray(shift.weekly_off_days) ? shift.weekly_off_days : [];
    if (shiftOffs.some((d) => String(d).toLowerCase() === dayName.toLowerCase())) {
      return { isWeeklyOff: true, isDeclaredWorking: false, label: `${dayName} (Weekly Off)` };
    }
    const shiftWorking = Array.isArray(shift.working_days) ? shift.working_days : [];
    if (shiftWorking.length > 0 && !shiftWorking.some((d) => String(d).toLowerCase() === dayName.toLowerCase())) {
      return { isWeeklyOff: true, isDeclaredWorking: false, label: `${dayName} (Weekly Off)` };
    }
  }

  // Default universal Sunday off if nothing else set
  if (dayName === 'Sunday') {
    return { isWeeklyOff: true, isDeclaredWorking: false, label: 'Sunday (Weekly Off)' };
  }

  return { isWeeklyOff: false, isDeclaredWorking: false, label: null };
}

/**
 * Load company weekly off configuration & declared overrides from DB.
 */
export async function loadCompanyWeekoffConfig(companyId, startDate = null, endDate = null) {
  if (!companyId) {
    return {
      rule: { weekly_off_days: ['Sunday'], saturday_policy: 'all_working', hasExplicitRule: false },
      overrides: [],
      overridesMap: new Map(),
    };
  }

  const [ruleRes, overridesRes] = await Promise.all([
    query(`SELECT * FROM company_weekoff_rules WHERE company_id = $1::int LIMIT 1`, [companyId]),
    startDate && endDate
      ? query(
          `SELECT * FROM company_weekoff_overrides
           WHERE company_id = $1::int AND override_date BETWEEN $2::date AND $3::date
           ORDER BY override_date ASC`,
          [companyId, normalizeDateStr(startDate), normalizeDateStr(endDate)],
        )
      : query(
          `SELECT * FROM company_weekoff_overrides
           WHERE company_id = $1::int
           ORDER BY override_date DESC`,
          [companyId],
        ),
  ]);

  const ruleRow = ruleRes.rows[0];
  const rule = ruleRow
    ? {
        weekly_off_days: Array.isArray(ruleRow.weekly_off_days) ? ruleRow.weekly_off_days : ['Sunday'],
        saturday_policy: ruleRow.saturday_policy || 'all_working',
        hasExplicitRule: true,
      }
    : {
        weekly_off_days: ['Sunday'],
        saturday_policy: 'all_working',
        hasExplicitRule: false,
      };

  const overrides = overridesRes.rows || [];
  const overridesMap = new Map();
  for (const ov of overrides) {
    overridesMap.set(normalizeDateStr(ov.override_date), ov);
  }

  return { rule, overrides, overridesMap };
}
