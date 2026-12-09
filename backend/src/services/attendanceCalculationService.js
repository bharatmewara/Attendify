/**
 * attendanceCalculationService.js
 * ----------------------------------------------------------------------
 * Authoritative shared attendance service for Attendify HRMS.
 *
 * Rules:
 *  1. Inactive, resigned, or terminated employees must NEVER appear as present,
 *     absent, or attendance-eligible for dates after their effective exit/termination.
 *  2. Historical attendance records created while active remain intact and accessible.
 *  3. Absence is NEVER auto-generated for future dates, holidays, non-working days,
 *     or dates with approved leave.
 *  4. Provides day-wise grouped attendance and reconciled statistics across the application.
 */

import { query } from '../db.js';
import { loadCompanyWeekoffConfig, evaluateDateWeekoff } from '../utils/weekoffHelper.js';

const ACTIVE_EMPLOYEE_FILTER_SQL =
  " AND e.deleted_at IS NULL AND e.status = 'active' AND COALESCE(u.is_active, TRUE) = TRUE";

export const normalizeDateKey = (val) => {
  if (!val) return null;
  if (val instanceof Date) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : str;
};

/**
 * Determine if an employee is attendance-eligible on a given date (YYYY-MM-DD)
 */
export function isEmployeeEligibleOnDate(employee, dateStr) {
  if (!employee || !dateStr) return false;

  const joinStr = normalizeDateKey(employee.joining_date);
  if (joinStr && dateStr < joinStr) {
    return false;
  }

  const exitStr = normalizeDateKey(employee.exit_date);
  if (exitStr && dateStr > exitStr) {
    return false;
  }

  const delStr = normalizeDateKey(employee.deleted_at);
  if (delStr && dateStr > delStr) {
    return false;
  }

  const empStatus = String(employee.status || '').toLowerCase();
  if (['inactive', 'terminated', 'resigned'].includes(empStatus)) {
    // If exit_date or deleted_at is set, it was checked above.
    // If not set, check against updated_at date as effective transition date.
    if (!exitStr && !delStr && employee.updated_at) {
      const updatedStr = normalizeDateKey(employee.updated_at);
      if (updatedStr && dateStr > updatedStr) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Shared, robust auto-mark absent generation.
 * Idempotent, safe, and strictly respects employment lifecycle.
 */
export async function autoMarkAbsentService({ companyId, employeeId = null, startDate, endDate }) {
  if (!companyId || !startDate || !endDate) return 0;

  const start = normalizeDateKey(startDate);
  const end = normalizeDateKey(endDate);

  try {
    const { rule, overridesMap } = await loadCompanyWeekoffConfig(companyId, start, end);
    const companyOffDates = [];
    const workingOverrideDates = [];

    // Collect explicit overrides & explicit company weekly-off dates across [start, end]
    const cur = new Date(`${start}T00:00:00Z`);
    const endDt = new Date(`${end}T00:00:00Z`);
    while (!Number.isNaN(cur.getTime()) && !Number.isNaN(endDt.getTime()) && cur <= endDt) {
      const k = cur.toISOString().slice(0, 10);
      const ov = overridesMap.get(k);
      if (ov?.day_type === 'working_day') {
        workingOverrideDates.push(k);
      } else if (ov?.day_type === 'week_off') {
        companyOffDates.push(k);
      } else if (rule?.hasExplicitRule) {
        const evalRes = evaluateDateWeekoff({ dateStr: k, rule, overridesMap });
        if (evalRes.isWeeklyOff) companyOffDates.push(k);
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }

    const sql = `
      INSERT INTO attendance_records (employee_id, company_id, work_date, status)
      SELECT e.id, e.company_id, gs.date::date, 'absent'
      FROM employees e
      CROSS JOIN generate_series($2::date, $3::date, '1 day'::interval) gs(date)
      LEFT JOIN employee_shifts es 
        ON e.id = es.employee_id 
       AND es.effective_from <= gs.date::date 
       AND (es.effective_to IS NULL OR es.effective_to >= gs.date::date)
      LEFT JOIN shifts s ON s.id = COALESCE(
        es.shift_id,
        (SELECT s2.id FROM shifts s2 WHERE s2.company_id = e.company_id AND s2.is_active = TRUE ORDER BY s2.id DESC LIMIT 1)
      )
      WHERE e.company_id = $1::int
        AND ($4::int IS NULL OR e.id = $4::int)
        -- Must not be future date
        AND gs.date::date < CURRENT_DATE
        -- Employment lifecycle eligibility checks
        AND (e.joining_date IS NULL OR gs.date::date >= e.joining_date::date)
        AND (e.exit_date IS NULL OR gs.date::date <= e.exit_date::date)
        AND (e.deleted_at IS NULL OR gs.date::date <= e.deleted_at::date)
        AND (
          e.status = 'active' 
          OR (e.status IN ('inactive', 'terminated', 'resigned') AND (
            (e.exit_date IS NOT NULL AND gs.date::date <= e.exit_date::date)
            OR (e.deleted_at IS NOT NULL AND gs.date::date <= e.deleted_at::date)
            OR (e.exit_date IS NULL AND e.deleted_at IS NULL AND gs.date::date <= e.updated_at::date)
          ))
        )
        -- Company Week-Off Overrides & Rules (never mark absent on declared week-offs/Sundays; always allow declared working days)
        AND NOT (gs.date::date = ANY($5::date[]))
        AND (
          gs.date::date = ANY($6::date[])
          OR $7::boolean = TRUE
          OR (
            (s.working_days IS NULL OR s.working_days @> jsonb_build_array(to_char(gs.date, 'FMDay')))
            AND NOT (
              COALESCE(s.weekly_off_days, '[]'::jsonb) @> jsonb_build_array(to_char(gs.date, 'FMDay'))
            )
          )
        )
        -- Not a company holiday
        AND NOT EXISTS (
          SELECT 1 FROM holidays h 
          WHERE h.company_id = e.company_id AND h.holiday_date = gs.date::date
        )
        -- Not on approved leave
        AND NOT EXISTS (
          SELECT 1 FROM leave_requests lr
          WHERE lr.employee_id = e.id 
            AND lr.status = 'approved'
            AND gs.date::date BETWEEN lr.start_date AND lr.end_date
        )
        -- Record doesn't already exist
        AND NOT EXISTS (
          SELECT 1 FROM attendance_records ar 
          WHERE ar.employee_id = e.id AND ar.work_date = gs.date::date
        )
      ON CONFLICT (employee_id, work_date) DO NOTHING
    `;

    const result = await query(sql, [
      companyId,
      start,
      end,
      employeeId,
      companyOffDates,
      workingOverrideDates,
      Boolean(rule?.hasExplicitRule),
    ]);
    return result.rowCount || 0;
  } catch (error) {
    console.error('Error in autoMarkAbsentService:', error.message);
    return 0;
  }
}

/**
 * Reconciled Attendance Summary
 *
 * Supports:
 * - Specific single date (e.g. today)
 * - Date range (startDate to endDate)
 * - Specific month & year
 * - Filter by employee or department
 *
 * Denominator counts only attendance-eligible employees on the specified dates.
 */
export async function getAttendanceSummaryService({
  companyId,
  date = null,
  startDate = null,
  endDate = null,
  month = null,
  year = null,
  employeeId = null,
  departmentId = null,
  activeOnly = false,
}) {
  let dateCondition = '';
  const params = [companyId];

  if (date) {
    const singleDate = normalizeDateKey(date);
    dateCondition = ` AND ar.work_date = $${params.length + 1}::date`;
    params.push(singleDate);
  } else if (startDate && endDate) {
    dateCondition = ` AND ar.work_date >= $${params.length + 1}::date AND ar.work_date <= $${params.length + 2}::date`;
    params.push(normalizeDateKey(startDate), normalizeDateKey(endDate));
  } else if (month && year) {
    dateCondition = ` AND EXTRACT(MONTH FROM ar.work_date) = $${params.length + 1} AND EXTRACT(YEAR FROM ar.work_date) = $${params.length + 2}`;
    params.push(Number(month), Number(year));
  }

  let empFilter = '';
  if (employeeId) {
    empFilter += ` AND ar.employee_id = $${params.length + 1}::int`;
    params.push(Number(employeeId));
  }
  if (departmentId) {
    empFilter += ` AND e.department_id = $${params.length + 1}::int`;
    params.push(Number(departmentId));
  }
  const activeSql = activeOnly ? ACTIVE_EMPLOYEE_FILTER_SQL : '';

  const sql = `
    SELECT
      COUNT(*) FILTER (WHERE ar.status = 'present' OR ((COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AND ar.punch_in_time IS NOT NULL))::int AS present_count,
      COUNT(*) FILTER (WHERE ar.status = 'absent' AND NOT ((COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AND ar.punch_in_time IS NOT NULL))::int AS absent_count,
      COUNT(*) FILTER (WHERE ar.status = 'on_leave')::int AS leave_count,
      COUNT(*) FILTER (WHERE ar.status = 'half_day' AND NOT ((COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AND ar.punch_in_time IS NOT NULL))::int AS half_day_count,
      COUNT(*) FILTER (WHERE ar.status = 'on_duty')::int AS od_count,
      COUNT(*) FILTER (WHERE ar.late_minutes > 0)::int AS late_count,
      COUNT(*) FILTER (WHERE ar.punch_in_time IS NOT NULL AND ar.punch_out_time IS NULL AND COALESCE(ar.is_early_release, FALSE) = FALSE AND cer.id IS NULL AND ar.work_date < CURRENT_DATE)::int AS missing_punch_count,
      COUNT(DISTINCT ar.work_date)::int AS working_days_count,
      COALESCE(SUM(ar.late_minutes), 0)::int AS total_late_minutes,
      COALESCE(SUM(ar.total_hours), 0)::decimal(10,2) AS total_hours
    FROM attendance_records ar
    JOIN employees e ON ar.employee_id = e.id
    LEFT JOIN users u ON e.user_id = u.id
    LEFT JOIN company_early_releases cer ON cer.company_id = ar.company_id AND cer.release_date = ar.work_date
    WHERE ar.company_id = $1::int
      ${dateCondition}
      ${empFilter}
      ${activeSql}
  `;

  const result = await query(sql, params);
  const counts = result.rows[0] || {
    present_count: 0,
    absent_count: 0,
    leave_count: 0,
    half_day_count: 0,
    od_count: 0,
    late_count: 0,
    missing_punch_count: 0,
    working_days_count: 0,
    total_late_minutes: 0,
    total_hours: 0,
  };

  // Calculate count of eligible employees for the period
  let eligibleCount = 0;
  if (date && !activeOnly) {
    const singleDate = normalizeDateKey(date);
    const eligibleRes = await query(
      `SELECT COUNT(*)::int AS count
       FROM employees e
       WHERE e.company_id = $1::int
         AND (e.joining_date IS NULL OR e.joining_date::date <= $2::date)
         AND (e.exit_date IS NULL OR e.exit_date::date >= $2::date)
         AND (e.deleted_at IS NULL OR e.deleted_at::date >= $2::date)
         AND (
           e.status = 'active'
           OR (e.status IN ('inactive', 'terminated', 'resigned') AND (
             (e.exit_date IS NOT NULL AND $2::date <= e.exit_date::date)
             OR (e.deleted_at IS NOT NULL AND $2::date <= e.deleted_at::date)
             OR (e.exit_date IS NULL AND e.deleted_at IS NULL AND $2::date <= e.updated_at::date)
           ))
         )
         AND ($3::int IS NULL OR e.id = $3::int)
         AND ($4::int IS NULL OR e.department_id = $4::int)`,
      [companyId, singleDate, employeeId, departmentId],
    );
    eligibleCount = Number(eligibleRes.rows[0]?.count || 0);
  } else {
    // Current active employees (with optional joining_date check when single date + activeOnly)
    const singleDate = date ? normalizeDateKey(date) : null;
    const eligibleRes = await query(
      `SELECT COUNT(*)::int AS count
       FROM employees e
       LEFT JOIN users u ON e.user_id = u.id
       WHERE e.company_id = $1::int
         ${ACTIVE_EMPLOYEE_FILTER_SQL}
         AND ($4::date IS NULL OR e.joining_date IS NULL OR e.joining_date::date <= $4::date)
         AND ($2::int IS NULL OR e.id = $2::int)
         AND ($3::int IS NULL OR e.department_id = $3::int)`,
      [companyId, employeeId, departmentId, singleDate],
    );
    eligibleCount = Number(eligibleRes.rows[0]?.count || 0);
  }

  const todayKey = new Date().toISOString().split('T')[0];
  const odCount = Number(counts.od_count || 0);
  const presentCount = Number(counts.present_count || 0);
  const halfDayCount = Number(counts.half_day_count || 0);
  let absentCount = Number(counts.absent_count || 0);
  const leaveCount = Number(counts.leave_count || 0);

  let notMarkedCount = 0;
  if (date) {
    const singleDate = normalizeDateKey(date);
    const recordedTotal = presentCount + halfDayCount + absentCount + leaveCount + odCount;
    const unrecorded = Math.max(0, eligibleCount - recordedTotal);
    if (singleDate === todayKey) {
      notMarkedCount = unrecorded;
    } else if (singleDate < todayKey) {
      absentCount += unrecorded;
    }
  } else {
    // Range query (e.g. today or month)
    const recordedTotal = presentCount + halfDayCount + absentCount + leaveCount + odCount;
    if (eligibleCount > 0 && recordedTotal < eligibleCount) {
      notMarkedCount = Math.max(0, eligibleCount - recordedTotal);
    }
  }

  const workingCount = presentCount + halfDayCount + absentCount + odCount;
  const presentEquivalent = presentCount + odCount + (halfDayCount * 0.5);

  const attendancePercentage = workingCount > 0
    ? Math.round((presentEquivalent / workingCount) * 100)
    : (eligibleCount > 0 && (presentCount + odCount) > 0 ? Math.round(((presentCount + odCount) / eligibleCount) * 100) : 0);

  return {
    ...counts,
    absent_count: absentCount,
    not_marked_count: notMarkedCount,
    on_duty_count: odCount,
    working_days: Number(counts.working_days_count || 0),
    eligible_count: eligibleCount,
    total_eligible: eligibleCount,
    attendance_percentage: attendancePercentage,
  };
}

/**
 * Day-Wise Grouped Attendance for Admin
 *
 * Implements Phase 5:
 * - Groups records by attendance date (descending)
 * - Parent grouping is the attendance date
 * - Expandable child records for associated employees
 * - Daily summary counts (present, absent, late, half-day, on-leave, eligible)
 * - Filtering by date range, month, department, designation, status, and search
 * - Pagination support
 * - Clean reconciliation between summary counts and employee rows
 */
export async function getDayWiseGroupedAttendanceService({
  companyId,
  startDate,
  endDate,
  month = null,
  year = null,
  search = null,
  employeeId = null,
  departmentId = null,
  designationId = null,
  status = null,
  activeOnly = false,
  page = 1,
  limit = 15,
}) {
  let start = normalizeDateKey(startDate);
  let end = normalizeDateKey(endDate);

  if (!start && !end && month && year) {
    const y = Number(year);
    const m = Number(month);
    start = normalizeDateKey(new Date(Date.UTC(y, m - 1, 1)));
    end = normalizeDateKey(new Date(Date.UTC(y, m, 0)));
  }

  if (!start) {
    // Default to current month start
    const now = new Date();
    start = normalizeDateKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  }
  if (!end) {
    const now = new Date();
    end = normalizeDateKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)));
  }

  // Ensure automated absences are up to date for this range
  await autoMarkAbsentService({ companyId, employeeId: employeeId ? Number(employeeId) : null, startDate: start, endDate: end });

  // 1. Fetch all distinct dates that have records or fall in range
  const dateParams = [companyId, start, end];
  let filterSql = activeOnly ? ACTIVE_EMPLOYEE_FILTER_SQL : '';

  if (employeeId) {
    dateParams.push(Number(employeeId));
    filterSql += ` AND e.id = $${dateParams.length}::int`;
  }
  if (departmentId) {
    dateParams.push(Number(departmentId));
    filterSql += ` AND e.department_id = $${dateParams.length}::int`;
  }
  if (designationId) {
    dateParams.push(Number(designationId));
    filterSql += ` AND e.designation_id = $${dateParams.length}::int`;
  }
  if (status) {
    dateParams.push(String(status).toLowerCase());
    filterSql += ` AND LOWER(ar.status) = $${dateParams.length}`;
  }
  if (search) {
    dateParams.push(String(search).trim());
    filterSql += ` AND (
      e.first_name ILIKE '%' || $${dateParams.length} || '%'
      OR e.last_name ILIKE '%' || $${dateParams.length} || '%'
      OR e.employee_code ILIKE '%' || $${dateParams.length} || '%'
    )`;
  }

  // Count total distinct dates for pagination
  const countSql = `
    SELECT COUNT(DISTINCT ar.work_date)::int AS total_dates
    FROM attendance_records ar
    JOIN employees e ON ar.employee_id = e.id
    LEFT JOIN users u ON e.user_id = u.id
    WHERE ar.company_id = $1::int
      AND ar.work_date >= $2::date
      AND ar.work_date <= $3::date
      ${filterSql}
  `;
  const countResult = await query(countSql, dateParams);
  const totalDates = Number(countResult.rows[0]?.total_dates || 0);

  // Paginate dates
  const offset = Math.max(0, (Number(page) - 1) * Number(limit));
  const datesSql = `
    SELECT DISTINCT ar.work_date
    FROM attendance_records ar
    JOIN employees e ON ar.employee_id = e.id
    LEFT JOIN users u ON e.user_id = u.id
    WHERE ar.company_id = $1::int
      AND ar.work_date >= $2::date
      AND ar.work_date <= $3::date
      ${filterSql}
    ORDER BY ar.work_date DESC
    LIMIT $${dateParams.length + 1} OFFSET $${dateParams.length + 2}
  `;
  const datesParams = [...dateParams, Number(limit), offset];
  const datesResult = await query(datesSql, datesParams);
  const pageDates = datesResult.rows.map((r) => normalizeDateKey(r.work_date));

  if (pageDates.length === 0) {
    return {
      total_dates: 0,
      page: Number(page),
      limit: Number(limit),
      groups: [],
      overall_summary: {
        present_count: 0,
        absent_count: 0,
        leave_count: 0,
        half_day_count: 0,
        late_count: 0,
        total_late_minutes: 0,
      },
    };
  }

  // 2. Fetch records for the selected page of dates
  const recordsParams = [companyId, pageDates];
  if (employeeId) recordsParams.push(Number(employeeId));
  if (departmentId) recordsParams.push(Number(departmentId));
  if (designationId) recordsParams.push(Number(designationId));
  if (status) recordsParams.push(String(status).toLowerCase());
  if (search) recordsParams.push(String(search).trim());

  // Remap parameter indices consistently from dateParams (start/end at $2,$3 -> pageDates at $2)
  const adjustedFilterSql = filterSql.replace(/\$(\d+)/g, (_m, n) => `$${Number(n) - 1}`);

  const finalRecordsSql = `
    SELECT
      ar.id,
      ar.employee_id,
      ar.work_date,
      ar.punch_in_time,
      ar.punch_out_time,
      ar.total_hours,
      ar.late_minutes,
      ar.early_leave_minutes,
      CASE
        WHEN (COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AND ar.punch_in_time IS NOT NULL THEN 'present'
        ELSE ar.status
      END AS status,
      CASE
        WHEN (COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AND ar.punch_in_time IS NOT NULL THEN FALSE
        ELSE ar.hl_applied
      END AS hl_applied,
      (COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AS is_early_release,
      cer.reason AS early_release_reason,
      ar.early_punch_out_reason,
      ar.notes,
      e.first_name,
      e.last_name,
      e.employee_code,
      d.name AS department_name,
      ds.title AS designation_name
    FROM attendance_records ar
    JOIN employees e ON ar.employee_id = e.id
    LEFT JOIN users u ON e.user_id = u.id
    LEFT JOIN company_early_releases cer ON cer.company_id = ar.company_id AND cer.release_date = ar.work_date
    LEFT JOIN departments d ON e.department_id = d.id
    LEFT JOIN designations ds ON e.designation_id = ds.id
    WHERE ar.company_id = $1::int
      AND ar.work_date = ANY($2::date[])
      ${adjustedFilterSql}
    ORDER BY ar.work_date DESC, e.first_name ASC, e.last_name ASC
  `;

  const [recordsResult, weekoffCfg, holidayRowsRes] = await Promise.all([
    query(finalRecordsSql, recordsParams),
    loadCompanyWeekoffConfig(companyId, start, end),
    query(
      `SELECT holiday_date FROM holidays WHERE company_id = $1::int AND holiday_date = ANY($2::date[])`,
      [companyId, pageDates],
    ),
  ]);
  const holidaySet = new Set((holidayRowsRes.rows || []).map((h) => normalizeDateKey(h.holiday_date)));

  // Group by date
  const groupsMap = new Map();
  for (const dateKey of pageDates) {
    groupsMap.set(dateKey, {
      date: dateKey,
      summary: {
        present: 0,
        absent: 0,
        late: 0,
        half_day: 0,
        on_leave: 0,
        on_duty: 0,
        missing_punch: 0,
        total_records: 0,
      },
      employees: [],
    });
  }

  const todayStr = new Date().toISOString().split('T')[0];

  for (const row of recordsResult.rows) {
    const dKey = normalizeDateKey(row.work_date);
    if (!groupsMap.has(dKey)) continue;

    const group = groupsMap.get(dKey);
    group.employees.push({
      ...row,
      work_date: dKey,
    });
    group.summary.total_records += 1;

    const s = String(row.status || '').toLowerCase();
    if (s === 'present') group.summary.present += 1;
    else if (s === 'absent') group.summary.absent += 1;
    else if (s === 'on_leave') group.summary.on_leave += 1;
    else if (s === 'half_day') group.summary.half_day += 1;
    else if (s === 'on_duty') group.summary.on_duty += 1;

    if (Number(row.late_minutes || 0) > 0) {
      group.summary.late += 1;
    }

    if (row.punch_in_time && !row.punch_out_time && !row.is_early_release && dKey < todayStr) {
      group.summary.missing_punch += 1;
    }
  }

  // Reconcile missing active eligible employees for each day (skip holidays & weekly offs unless declared working)
  for (const dateKey of pageDates) {
    if (!groupsMap.has(dateKey)) continue;
    if (holidaySet.has(dateKey)) continue;
    const weekoffEval = evaluateDateWeekoff({
      dateStr: dateKey,
      rule: weekoffCfg.rule,
      overridesMap: weekoffCfg.overridesMap,
    });
    if (weekoffEval.isWeeklyOff) continue;
    const group = groupsMap.get(dateKey);

    const missingEmpSql = `
      SELECT
        e.id AS employee_id,
        e.first_name,
        e.last_name,
        e.employee_code,
        d.name AS department_name,
        ds.title AS designation_name,
        s.name AS shift_name,
        s.start_time AS shift_start,
        s.end_time AS shift_end,
        lr.id AS leave_id,
        od.id AS od_id
      FROM employees e
      LEFT JOIN users u ON e.user_id = u.id
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN designations ds ON e.designation_id = ds.id
      LEFT JOIN employee_shifts es 
        ON e.id = es.employee_id 
       AND es.effective_from <= $2::date 
       AND (es.effective_to IS NULL OR es.effective_to >= $2::date)
      LEFT JOIN shifts s ON s.id = COALESCE(
        es.shift_id,
        (SELECT s2.id FROM shifts s2 WHERE s2.company_id = e.company_id AND s2.is_active = TRUE ORDER BY s2.id DESC LIMIT 1)
      )
      LEFT JOIN leave_requests lr 
        ON lr.employee_id = e.id 
       AND lr.status = 'approved' 
       AND $2::date BETWEEN lr.start_date AND lr.end_date
      LEFT JOIN attendance_regularization_requests od 
        ON od.employee_id = e.id 
       AND od.status = 'approved' 
       AND od.request_type IN ('od', 'on_duty') 
       AND od.work_date = $2::date
      WHERE e.company_id = $1::int
        ${ACTIVE_EMPLOYEE_FILTER_SQL}
        AND (e.joining_date IS NULL OR e.joining_date::date <= $2::date)
        AND (e.exit_date IS NULL OR e.exit_date::date >= $2::date)
        AND NOT EXISTS (
          SELECT 1 FROM attendance_records ar 
          WHERE ar.employee_id = e.id AND ar.work_date = $2::date
        )
        ${employeeId ? 'AND e.id = ' + Number(employeeId) : ''}
        ${departmentId ? 'AND e.department_id = ' + Number(departmentId) : ''}
        ${designationId ? 'AND e.designation_id = ' + Number(designationId) : ''}
        ${search ? `AND (e.first_name ILIKE '%' || $3 || '%' OR e.last_name ILIKE '%' || $3 || '%' OR e.employee_code ILIKE '%' || $3 || '%')` : ''}
      ORDER BY e.first_name ASC, e.last_name ASC
    `;

    const missingResult = await query(
      missingEmpSql,
      search ? [companyId, dateKey, String(search).trim()] : [companyId, dateKey],
    );

    for (const mEmp of missingResult.rows) {
      let resolvedStatus = 'absent';
      let resolvedNotes = 'Absent (No Punch)';

      if (mEmp.leave_id) {
        resolvedStatus = 'on_leave';
        resolvedNotes = 'Approved Leave';
      } else if (mEmp.od_id) {
        resolvedStatus = 'on_duty';
        resolvedNotes = 'Approved On Duty';
      } else if (dateKey === todayStr) {
        resolvedStatus = 'not_marked';
        resolvedNotes = 'Not Marked / Pending Punch';
      }

      // Filter check
      if (status) {
        const targetStatus = String(status).toLowerCase();
        if (targetStatus === 'absent') {
          if (resolvedStatus !== 'absent' && resolvedStatus !== 'not_marked') continue;
        } else if (targetStatus === 'not_marked') {
          if (resolvedStatus !== 'not_marked') continue;
        } else if (targetStatus !== resolvedStatus) {
          continue;
        }
      }

      group.employees.push({
        id: `unmarked_${mEmp.employee_id}_${dateKey}`,
        employee_id: mEmp.employee_id,
        work_date: dateKey,
        punch_in_time: null,
        punch_out_time: null,
        total_hours: 0,
        late_minutes: 0,
        early_leave_minutes: 0,
        status: resolvedStatus,
        hl_applied: false,
        notes: resolvedNotes,
        first_name: mEmp.first_name,
        last_name: mEmp.last_name,
        employee_code: mEmp.employee_code,
        department_name: mEmp.department_name,
        designation_name: mEmp.designation_name,
        shift_name: mEmp.shift_name || 'General Shift',
        shift_start: mEmp.shift_start,
        shift_end: mEmp.shift_end,
      });

      group.summary.total_records += 1;
      if (resolvedStatus === 'absent') group.summary.absent += 1;
      else if (resolvedStatus === 'not_marked') group.summary.not_marked = (group.summary.not_marked || 0) + 1;
      else if (resolvedStatus === 'on_leave') group.summary.on_leave += 1;
      else if (resolvedStatus === 'on_duty') group.summary.on_duty += 1;
    }
  }

  // 3. Overall summary for the full queried range
  const overallSummary = await getAttendanceSummaryService({
    companyId,
    startDate: start,
    endDate: end,
    employeeId,
    departmentId,
    activeOnly,
  });

  const formattedGroups = Array.from(groupsMap.values()).map(g => {
    const present = g.summary?.present || 0;
    const totalEligible = overallSummary?.eligible_count || g.employees?.length || 0;
    const attPct = totalEligible > 0 ? Math.round((present / totalEligible) * 100) : 0;

    return {
      date: g.date,
      is_today: g.date === todayStr,
      day_name: new Date(g.date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long' }),
      counts: {
        present: g.summary?.present || 0,
        absent: g.summary?.absent || 0,
        late: g.summary?.late || 0,
        half_day: g.summary?.half_day || 0,
        on_leave: g.summary?.on_leave || 0,
        on_duty: g.summary?.on_duty || 0,
        missing_punch: g.summary?.missing_punch || 0,
        not_marked: g.summary?.not_marked || 0,
        total_eligible: totalEligible,
        attendance_percentage: attPct,
      },
      summary: g.summary,
      employees: g.employees,
      records: g.employees,
    };
  });

  return {
    total_dates: totalDates,
    page: Number(page),
    limit: Number(limit),
    start_date: start,
    end_date: end,
    overall_summary: overallSummary,
    groups: formattedGroups,
    dates: formattedGroups,
  };
}
