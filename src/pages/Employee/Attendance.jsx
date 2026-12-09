import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Grid,
  IconButton,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  BeachAccess,
  Today,
  WarningAmber,
  CheckCircle,
  Cancel,
  Schedule,
  Work,
  EventBusy,
  ArrowForward,
  Assignment,
} from '@mui/icons-material';
import { apiRequest } from '../../lib/api';
import { formatDuration, formatHoursDiff } from '../../utils/durationFormatter';
import { toDateKey, formatDateKey, formatDisplayTime, getAttendanceStatusConfig, evaluateClientDateWeekoff } from '../../utils/dateUtils';

const shellCardSx = {
  borderRadius: 3,
  boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
};

const kpiCardSx = {
  p: 2,
  borderRadius: 3,
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  bgcolor: '#ffffff',
  border: '1px solid rgba(0,0,0,0.08)',
  boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
};

export default function EmployeeAttendance() {
  const navigate = useNavigate();
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [records, setRecords] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [earlyReleases, setEarlyReleases] = useState([]);
  const [weekoffConfig, setWeekoffConfig] = useState(null);
  const [summary, setSummary] = useState(null);
  const [expectedHours, setExpectedHours] = useState(9);
  const [selectedDate, setSelectedDate] = useState(toDateKey(new Date()));

  const loadData = async () => {
    try {
      const year = currentMonth.getFullYear();
      const month = currentMonth.getMonth() + 1;
      const startRecord = toDateKey(new Date(year, month - 1, 1));
      const endRecord = toDateKey(new Date(year, month, 0));

      const [recordsRes, holidayRes, todayRes, summaryRes, earlyRes, weekoffRes] = await Promise.all([
        apiRequest(`/attendance/records?start_date=${startRecord}&end_date=${endRecord}`).catch(() => []),
        apiRequest(`/holidays?year=${year}`).catch(() => []),
        apiRequest('/attendance/today').catch(() => null),
        apiRequest(`/attendance/summary?start_date=${startRecord}&end_date=${endRecord}`).catch(() => null),
        apiRequest('/attendance/early-releases').catch(() => []),
        apiRequest(`/holidays/weekoff-config?start_date=${startRecord}&end_date=${endRecord}`).catch(() => null),
      ]);

      setRecords(Array.isArray(recordsRes) ? recordsRes : []);
      setHolidays(Array.isArray(holidayRes) ? holidayRes : []);
      setEarlyReleases(Array.isArray(earlyRes) ? earlyRes : []);
      setWeekoffConfig(weekoffRes || null);
      setSummary(summaryRes);
      if (todayRes?.expected_hours) {
        setExpectedHours(Number(todayRes.expected_hours));
      }
    } catch (error) {
      console.error('Error loading attendance data:', error);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMonth]);

  useEffect(() => {
    const handleAttendanceRefresh = () => {
      loadData();
    };

    const handleVisibilityRefresh = () => {
      if (document.visibilityState === 'visible') {
        loadData();
      }
    };

    window.addEventListener('attendance:updated', handleAttendanceRefresh);
    window.addEventListener('focus', handleAttendanceRefresh);
    document.addEventListener('visibilitychange', handleVisibilityRefresh);

    return () => {
      window.removeEventListener('attendance:updated', handleAttendanceRefresh);
      window.removeEventListener('focus', handleAttendanceRefresh);
      document.removeEventListener('visibilitychange', handleVisibilityRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMonth]);

  const handlePrevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };

  const handleTodayMonth = () => {
    const now = new Date();
    setCurrentMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    setSelectedDate(toDateKey(now));
  };

  const handleDownload = () => {
    const headers = ['Date', 'Status', 'Punch In', 'Punch Out', 'Total Hours', 'Plus/Minus Hours', 'Notes'];
    const csvContent = [
      headers.join(','),
      ...records.map((r) => {
        const punchIn = r.punch_in_time ? formatDisplayTime(r.punch_in_time) : '-';
        const punchOut = r.punch_out_time ? formatDisplayTime(r.punch_out_time) : '-';
        const total = formatDuration(r.total_hours, { punchIn: r.punch_in_time, punchOut: r.punch_out_time });
        const diff = formatHoursDiff(r.total_hours, expectedHours);
        const notesRaw = [r.notes, r.early_punch_out_reason ? `Early Punch-Out: ${r.early_punch_out_reason}` : '']
          .filter(Boolean)
          .join(' | ');
        const notes = notesRaw.replace(/"/g, '""');
        return `"${formatDateKey(r.work_date)}","${r.status}","${punchIn}","${punchOut}","${total}","${diff}","${notes}"`;
      }),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `attendance_${currentMonth.getFullYear()}_${currentMonth.getMonth() + 1}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getDaysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();
  const getFirstDayOfMonth = (year, month) => new Date(year, month, 1).getDay();

  const days = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const daysInMonth = getDaysInMonth(year, month);
    const firstDay = getFirstDayOfMonth(year, month);

    const blanks = Array.from({ length: firstDay === 0 ? 6 : firstDay - 1 }).map(() => null);
    const daysArr = Array.from({ length: daysInMonth }).map((_, i) => new Date(year, month, i + 1));

    return [...blanks, ...daysArr];
  }, [currentMonth]);

  const getRecordForDate = (date) => {
    if (!date) return null;
    const dateStr = toDateKey(date);
    return records.find((r) => toDateKey(r.work_date) === dateStr);
  };

  const getHolidayForDate = (date) => {
    if (!date) return null;
    const dateStr = toDateKey(date);
    return holidays.find((h) => toDateKey(h.holiday_date) === dateStr);
  };

  const getEarlyReleaseForDate = (date) => {
    if (!date) return null;
    const dateStr = toDateKey(date);
    return earlyReleases.find((er) => toDateKey(er.release_date) === dateStr);
  };

  const selectedRecord = getRecordForDate(selectedDate);
  const selectedHoliday = getHolidayForDate(selectedDate);
  const selectedEarlyRelease = getEarlyReleaseForDate(selectedDate);
  const selectedWeekoff = evaluateClientDateWeekoff(selectedDate, weekoffConfig);
  const todayKey = toDateKey(new Date());

  // Upcoming holidays in next 30 days
  const upcomingHolidays = holidays.filter((h) => {
    const d = new Date(toDateKey(h.holiday_date));
    const today = new Date();
    const diff = Math.ceil((d - today) / (1000 * 60 * 60 * 24));
    return diff >= 0 && diff <= 30;
  });

  // Calculate local count fallbacks if summary not yet loaded
  const kpiData = useMemo(() => {
    if (summary) {
      return {
        workingDays: summary.working_days || records.length || 0,
        present: summary.present_count || 0,
        absent: summary.absent_count || 0,
        halfDay: summary.half_day_count || 0,
        late: summary.late_count || 0,
        leave: summary.leave_count || 0,
        onDuty: summary.od_count || summary.on_duty_count || 0,
        missingPunch: summary.missing_punch_count || 0,
      };
    }
    let p = 0, a = 0, hl = 0, l = 0, od = 0, late = 0, mp = 0;
    records.forEach((r) => {
      const s = String(r.status || '').toLowerCase();
      if (s === 'present') p++;
      else if (s === 'absent') a++;
      else if (s === 'half_day' || r.hl_applied) hl++;
      else if (s === 'on_leave') l++;
      else if (s === 'on_duty') od++;
      if (Number(r.late_minutes || 0) > 0) late++;
      if (r.punch_in_time && !r.punch_out_time && toDateKey(r.work_date) < todayKey) mp++;
    });
    return {
      workingDays: records.length,
      present: p,
      absent: a,
      halfDay: hl,
      late,
      leave: l,
      onDuty: od,
      missingPunch: mp,
    };
  }, [summary, records, todayKey]);

  return (
    <Box sx={{ p: { xs: 2, md: 4 }, width: '100%', maxWidth: '100%' }}>
      {/* Top Header */}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, mb: 3, gap: 2 }}>
        <Box>
          <Typography variant="h4" sx={{ fontWeight: 800 }}>My Attendance</Typography>
          <Typography color="text.secondary">View monthly attendance logs, punch-in timestamps, and regularization status.</Typography>
        </Box>
        <Stack direction="row" spacing={1.5}>
          <Button
            variant="outlined"
            startIcon={<Assignment />}
            onClick={() => navigate('/app/attendance-er')}
            sx={{ borderRadius: 2 }}
          >
            Regularization & OD
          </Button>
          <Button
            variant="contained"
            startIcon={<Download />}
            onClick={handleDownload}
            sx={{ bgcolor: '#4f46e5', '&:hover': { bgcolor: '#4338ca' }, borderRadius: 2 }}
          >
            Download Sheet
          </Button>
        </Stack>
      </Box>

      {/* HR One Style KPI Summary Banner */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={6} sm={4} md={3} lg={1.5}>
          <Paper sx={kpiCardSx}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase' }}>Working Days</Typography>
            <Typography variant="h5" sx={{ fontWeight: 900, color: '#1e293b', my: 0.5 }}>{kpiData.workingDays}</Typography>
            <Typography variant="caption" color="text.secondary">Total expected</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={4} md={3} lg={1.5}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #16a34a' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#16a34a', textTransform: 'uppercase' }}>Present (P)</Typography>
            <Typography variant="h5" sx={{ fontWeight: 900, color: '#16a34a', my: 0.5 }}>{kpiData.present}</Typography>
            <Typography variant="caption" color="text.secondary">Full days</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={4} md={3} lg={1.5}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #dc2626' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#dc2626', textTransform: 'uppercase' }}>Absent (A)</Typography>
            <Typography variant="h5" sx={{ fontWeight: 900, color: '#dc2626', my: 0.5 }}>{kpiData.absent}</Typography>
            <Typography variant="caption" color="text.secondary">No attendance</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={4} md={3} lg={1.5}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #f97316' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#f97316', textTransform: 'uppercase' }}>Half Day (HL)</Typography>
            <Typography variant="h5" sx={{ fontWeight: 900, color: '#f97316', my: 0.5 }}>{kpiData.halfDay}</Typography>
            <Typography variant="caption" color="text.secondary">0.5 day credit</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={4} md={3} lg={1.5}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #ea580c' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#ea580c', textTransform: 'uppercase' }}>Late (L)</Typography>
            <Typography variant="h5" sx={{ fontWeight: 900, color: '#ea580c', my: 0.5 }}>{kpiData.late}</Typography>
            <Typography variant="caption" color="text.secondary">Past grace period</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={4} md={3} lg={1.5}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #2563eb' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#2563eb', textTransform: 'uppercase' }}>On Duty (OD)</Typography>
            <Typography variant="h5" sx={{ fontWeight: 900, color: '#2563eb', my: 0.5 }}>{kpiData.onDuty}</Typography>
            <Typography variant="caption" color="text.secondary">Client / field work</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={4} md={3} lg={1.5}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #d97706' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#d97706', textTransform: 'uppercase' }}>Leave (L)</Typography>
            <Typography variant="h5" sx={{ fontWeight: 900, color: '#d97706', my: 0.5 }}>{kpiData.leave}</Typography>
            <Typography variant="caption" color="text.secondary">Approved leave</Typography>
          </Paper>
        </Grid>
        <Grid item xs={6} sm={4} md={3} lg={1.5}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #b91c1c', bgcolor: kpiData.missingPunch > 0 ? '#fff1f2' : '#ffffff' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#b91c1c', textTransform: 'uppercase' }}>Missing Punch</Typography>
            <Typography variant="h5" sx={{ fontWeight: 900, color: '#b91c1c', my: 0.5 }}>{kpiData.missingPunch}</Typography>
            <Typography variant="caption" color="text.secondary">Needs regularize</Typography>
          </Paper>
        </Grid>
      </Grid>

      {/* Upcoming Holidays Alert */}
      {upcomingHolidays.length > 0 && (
        <Alert
          icon={<BeachAccess />}
          severity="info"
          sx={{ mb: 3, bgcolor: 'rgba(234,179,8,0.1)', color: '#854d0e', border: '1px solid rgba(234,179,8,0.3)', '& .MuiAlert-icon': { color: '#ca8a04' } }}
        >
          <strong>Upcoming Holidays:</strong>{' '}
          {upcomingHolidays.map((h, i) => {
            const hDate = new Date(toDateKey(h.holiday_date));
            const daysLeft = Math.ceil((hDate - new Date()) / (1000 * 60 * 60 * 24));
            return (
              <span key={h.id}>
                {i > 0 && ' • '}
                <strong>{h.name}</strong> on {formatDateKey(h.holiday_date, { day: 'numeric', month: 'short' })}
                {daysLeft === 0 ? ' (Today!)' : ` (in ${daysLeft} day${daysLeft > 1 ? 's' : ''})`}
              </span>
            );
          })}
        </Alert>
      )}

      <Stack spacing={4} sx={{ width: '100%' }}>
        {/* Full Width Calendar Card */}
        <Card sx={{ ...shellCardSx, overflow: 'visible', width: '100%', minWidth: 0 }}>
          <CardContent sx={{ p: { xs: 2, md: 3 } }}>
            {/* Calendar Controls */}
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <IconButton onClick={handlePrevMonth}><ChevronLeft /></IconButton>
                <Typography variant="h5" sx={{ fontWeight: 800 }}>
                  {currentMonth.toLocaleString('default', { month: 'long', year: 'numeric' })}
                </Typography>
                <IconButton onClick={handleNextMonth}><ChevronRight /></IconButton>
              </Stack>
              <Button
                variant="outlined"
                size="small"
                startIcon={<Today />}
                onClick={handleTodayMonth}
                sx={{ borderRadius: 2 }}
              >
                Today
              </Button>
            </Box>

            {/* Days of week header */}
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', width: '100%', gap: { xs: 1, md: 1.5 }, mb: 1 }}>
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
                <Box key={day} sx={{ textAlign: 'center', py: 1.25, bgcolor: 'rgba(0,0,0,0.02)', borderRadius: 2 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', fontSize: '0.75rem' }}>
                    {day}
                  </Typography>
                </Box>
              ))}
            </Box>

            {/* Calendar Days Grid */}
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', width: '100%', gap: { xs: 1, md: 1.5 } }}>
              {days.map((day, idx) => {
                if (!day) {
                  return (
                    <Box
                      key={`blank-${idx}`}
                      sx={{
                        minHeight: { xs: 80, md: 105 },
                        bgcolor: 'rgba(0,0,0,0.015)',
                        border: '1px dashed rgba(0,0,0,0.06)',
                        borderRadius: 3,
                      }}
                    />
                  );
                }

                const dateStr = toDateKey(day);
                const isSelected = selectedDate === dateStr;
                const isToday = todayKey === dateStr;
                const record = getRecordForDate(day);
                const holiday = getHolidayForDate(day);
                const earlyRel = getEarlyReleaseForDate(day);
                const weekoff = evaluateClientDateWeekoff(dateStr, weekoffConfig);
                const effectiveRec = record ? { ...record, is_early_release: Boolean(record.is_early_release || (earlyRel && record.punch_in_time)) } : null;
                const statusCfg = getAttendanceStatusConfig(effectiveRec?.status, effectiveRec || {});

                let cellBg = '#ffffff';
                let cellBorder = 'rgba(0,0,0,0.08)';

                if (isSelected) {
                  cellBorder = '#4f46e5';
                  cellBg = 'rgba(79, 70, 229, 0.05)';
                } else if (holiday) {
                  cellBg = '#fefce8';
                  cellBorder = 'rgba(234,179,8,0.4)';
                } else if (effectiveRec) {
                  cellBg = statusCfg.bg;
                  if (statusCfg.isMissingPunch) {
                    cellBorder = '#ea580c';
                  }
                } else if (weekoff.isWeeklyOff) {
                  cellBg = '#f1f5f9';
                  cellBorder = 'rgba(148,163,184,0.45)';
                }

                return (
                  <Box
                    key={idx}
                    onClick={() => setSelectedDate(dateStr)}
                    sx={{
                      minHeight: { xs: 80, md: 105 },
                      p: { xs: 0.75, md: 1.25 },
                      borderRadius: 3,
                      cursor: 'pointer',
                      bgcolor: cellBg,
                      border: `2px solid ${cellBorder}`,
                      transition: 'all 0.15s ease',
                      display: 'flex',
                      flexDirection: 'column',
                      position: 'relative',
                      boxShadow: isSelected ? '0 0 0 2px #4f46e5' : 'none',
                      '&:hover': {
                        borderColor: isSelected ? '#3730a3' : '#a5b4fc',
                        transform: 'translateY(-2px)',
                        boxShadow: '0 4px 12px rgba(79, 70, 229, 0.15)',
                      },
                    }}
                  >
                    {/* Top Row: Date Number and Status Badge */}
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 0.5 }}>
                      <Typography
                        variant="subtitle2"
                        sx={{
                          fontWeight: isToday ? 800 : isSelected ? 700 : 600,
                          color: isToday ? '#ffffff' : 'text.primary',
                          width: 26,
                          height: 26,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: '50%',
                          bgcolor: isToday ? '#4f46e5' : isSelected ? 'rgba(79,70,229,0.1)' : 'transparent',
                          fontSize: '0.8rem',
                        }}
                      >
                        {day.getDate()}
                      </Typography>

                      {effectiveRec ? (
                        <Tooltip title={statusCfg.label}>
                          <Chip
                            size="small"
                            label={statusCfg.code}
                            sx={{
                              height: 20,
                              minWidth: 24,
                              bgcolor: statusCfg.chipBg,
                              color: statusCfg.textColor,
                              '& .MuiChip-label': { px: 0.75, fontSize: '0.65rem' },
                              fontWeight: 800,
                            }}
                          />
                        </Tooltip>
                      ) : holiday ? (
                        <Tooltip title={holiday.name}>
                          <BeachAccess sx={{ fontSize: 16, color: '#ca8a04' }} />
                        </Tooltip>
                      ) : weekoff.isWeeklyOff ? (
                        <Tooltip title={weekoff.label || 'Weekly Off'}>
                          <Chip
                            size="small"
                            label="WO"
                            sx={{
                              height: 20,
                              minWidth: 24,
                              bgcolor: '#64748b',
                              color: '#ffffff',
                              '& .MuiChip-label': { px: 0.75, fontSize: '0.65rem' },
                              fontWeight: 800,
                            }}
                          />
                        </Tooltip>
                      ) : null}
                    </Box>

                    {/* Missing Punch Ring/Alert Indicator (never on Early Release) */}
                    {statusCfg.isMissingPunch && (
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, bgcolor: '#ffedd5', p: 0.25, px: 0.75, borderRadius: 1.5, my: 'auto' }}>
                        <WarningAmber sx={{ fontSize: 12, color: '#c2410c' }} />
                        <Typography variant="caption" sx={{ fontSize: '0.65rem', fontWeight: 800, color: '#c2410c' }}>
                          Missed Punch Out
                        </Typography>
                      </Box>
                    )}

                    {/* Early Release Label */}
                    {(effectiveRec?.is_early_release || earlyRel) && (
                      <Typography variant="caption" sx={{ color: '#15803d', fontWeight: 700, fontSize: '0.65rem', mt: 0.25 }}>
                        Early Release • Full Day
                      </Typography>
                    )}

                    {/* Holiday Display */}
                    {holiday && (
                      <Box sx={{ mt: 'auto' }}>
                        <Typography variant="caption" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, color: '#92400e', fontWeight: 700, fontSize: '0.7rem' }}>
                          <BeachAccess sx={{ fontSize: 11 }} />{holiday.name}
                        </Typography>
                      </Box>
                    )}

                    {/* Weekly Off Display */}
                    {!holiday && !effectiveRec && weekoff.isWeeklyOff && (
                      <Box sx={{ mt: 'auto' }}>
                        <Typography variant="caption" sx={{ color: '#475569', fontWeight: 600, fontSize: '0.68rem' }}>
                          {weekoff.label || 'Weekly Off'}
                        </Typography>
                      </Box>
                    )}

                    {/* Punch Times & Duration */}
                    {!holiday && effectiveRec && effectiveRec.punch_in_time && (
                      <Box sx={{ mt: 'auto', display: { xs: 'none', md: 'block' } }}>
                        <Typography variant="caption" sx={{ display: 'flex', justifyContent: 'space-between', color: 'text.secondary', fontWeight: 500, fontSize: '0.68rem', mb: 0.25 }}>
                          <Box component="span" sx={{ color: 'success.main', fontWeight: 700 }}>In:</Box>
                          {formatDisplayTime(effectiveRec.punch_in_time)}
                        </Typography>
                        {effectiveRec.punch_out_time ? (
                          <Typography variant="caption" sx={{ display: 'flex', justifyContent: 'space-between', color: 'text.secondary', fontWeight: 500, fontSize: '0.68rem' }}>
                            <Box component="span" sx={{ color: 'error.main', fontWeight: 700 }}>Out:</Box>
                            {formatDisplayTime(effectiveRec.punch_out_time)}
                          </Typography>
                        ) : effectiveRec.is_early_release ? (
                          <Typography variant="caption" sx={{ color: '#15803d', fontWeight: 700, fontSize: '0.65rem' }}>
                            No Out Required
                          </Typography>
                        ) : null}
                        {effectiveRec.total_hours ? (
                          <Typography variant="caption" sx={{ display: 'block', textAlign: 'right', color: 'text.primary', fontWeight: 800, mt: 0.25, fontSize: '0.7rem' }}>
                            {formatDuration(effectiveRec.total_hours, { punchIn: effectiveRec.punch_in_time, punchOut: effectiveRec.punch_out_time })}
                          </Typography>
                        ) : null}
                      </Box>
                    )}
                  </Box>
                );
              })}
            </Box>
          </CardContent>
        </Card>

        {/* Selected Date Details Panel */}
        <Card sx={{ ...shellCardSx, bgcolor: '#f8fafc', width: '100%' }}>
          <CardContent sx={{ p: { xs: 2.5, md: 3 } }}>
            <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', sm: 'center' }, mb: 2, gap: 1.5 }}>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>
                {formatDateKey(selectedDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </Typography>
              <Stack direction="row" spacing={1}>
                {(!selectedRecord ||
                  (!selectedRecord.is_early_release &&
                    (selectedRecord.status === 'absent' || !selectedRecord.punch_out_time || selectedRecord.hl_applied))) &&
                  !( !selectedRecord && (selectedHoliday || selectedWeekoff?.isWeeklyOff) ) && (
                  <Button
                    variant="contained"
                    size="small"
                    startIcon={<Schedule />}
                    onClick={() => navigate(`/app/attendance-er?date=${selectedDate}`)}
                    sx={{ borderRadius: 2, bgcolor: '#4f46e5', '&:hover': { bgcolor: '#4338ca' } }}
                  >
                    Regularize This Date
                  </Button>
                )}
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<Work />}
                  onClick={() => navigate(`/app/attendance-er?tab=od&date=${selectedDate}`)}
                  sx={{ borderRadius: 2 }}
                >
                  Apply On Duty
                </Button>
              </Stack>
            </Box>

            {selectedHoliday && (
              <Alert icon={<BeachAccess />} severity="warning" sx={{ mb: 2, bgcolor: 'rgba(234,179,8,0.1)', color: '#854d0e', border: '1px solid rgba(234,179,8,0.3)', '& .MuiAlert-icon': { color: '#ca8a04' } }}>
                <strong>🎉 Holiday:</strong> {selectedHoliday.name}{selectedHoliday.description ? ` — ${selectedHoliday.description}` : ''}
              </Alert>
            )}

            {(selectedEarlyRelease || selectedRecord?.is_early_release) && (
              <Alert severity="success" sx={{ mb: 2 }}>
                <strong>Early Release Approved:</strong>{' '}
                {selectedEarlyRelease?.reason || selectedRecord?.early_release_reason || 'Early release granted by admin'} — Punch-out is{' '}
                <strong>not required</strong> and counts as <strong>Full Day Present</strong>.
              </Alert>
            )}

            {!selectedRecord ? (
              <Alert severity="info" sx={{ bgcolor: 'rgba(79,70,229,0.06)', border: '1px solid rgba(79,70,229,0.15)' }}>
                {selectedHoliday
                  ? 'No attendance logged — it is a company holiday.'
                  : selectedWeekoff?.isWeeklyOff
                    ? `${selectedWeekoff.label || 'Weekly Off'} — No attendance punch required.`
                    : 'No attendance record logged for this date. You can submit an attendance regularization or On Duty request.'}
              </Alert>
            ) : (
              <Grid container spacing={2} columns={{ xs: 1, sm: 2, md: 10 }} alignItems="stretch">
                <Grid item xs={1} sm={1} md={2}>
                  <Box sx={{ p: 2, bgcolor: '#ffffff', borderRadius: 2, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: '1px solid rgba(0,0,0,0.08)' }}>
                    <Typography color="text.secondary" variant="body2" sx={{ mb: 0.5 }}>Attendance Status</Typography>
                    <Box>
                      <Chip
                        label={
                          selectedRecord.is_early_release ? 'Early Release (Full Day)' :
                          selectedRecord.status === 'on_duty' ? 'On Duty' :
                          selectedRecord.hl_applied || selectedRecord.status === 'half_day' ? 'Half Day' :
                          selectedRecord.status === 'present' ? 'Present' :
                          selectedRecord.status === 'absent' ? 'Absent' :
                          selectedRecord.status === 'on_leave' ? 'On Leave' : selectedRecord.status
                        }
                        size="small"
                        color={
                          selectedRecord.is_early_release || selectedRecord.status === 'present' ? 'success' :
                          selectedRecord.status === 'absent' ? 'error' :
                          selectedRecord.status === 'on_duty' ? 'info' :
                          'warning'
                        }
                        sx={{ textTransform: 'capitalize', fontWeight: 800 }}
                      />
                      {!selectedRecord.is_early_release && selectedRecord.hl_applied && (
                        <Typography variant="caption" sx={{ color: '#ea580c', fontWeight: 600, mt: 0.5, display: 'block' }}>
                          HL Applied (Late / Deficit)
                        </Typography>
                      )}
                    </Box>
                  </Box>
                </Grid>

                <Grid item xs={1} sm={1} md={2}>
                  <Box sx={{ p: 2, bgcolor: '#ffffff', borderRadius: 2, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: '1px solid rgba(0,0,0,0.08)' }}>
                    <Typography color="text.secondary" variant="body2" sx={{ mb: 0.5 }}>Punch In</Typography>
                    <Typography sx={{ fontWeight: 700, fontSize: '1.05rem', color: selectedRecord.punch_in_time ? 'success.main' : 'text.disabled' }}>
                      {formatDisplayTime(selectedRecord.punch_in_time)}
                    </Typography>
                    {selectedRecord.late_minutes > 0 ? (
                      <Typography variant="caption" sx={{ color: '#ea580c', fontWeight: 700 }}>
                        {selectedRecord.late_minutes}m Late
                      </Typography>
                    ) : (
                      <Typography variant="caption" color="text.secondary">On time</Typography>
                    )}
                  </Box>
                </Grid>

                <Grid item xs={1} sm={1} md={2}>
                  <Box sx={{ p: 2, bgcolor: '#ffffff', borderRadius: 2, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: '1px solid rgba(0,0,0,0.08)' }}>
                    <Typography color="text.secondary" variant="body2" sx={{ mb: 0.5 }}>Punch Out</Typography>
                    <Typography
                      sx={{
                        fontWeight: 700,
                        fontSize: '1.05rem',
                        color: selectedRecord.punch_out_time
                          ? 'error.main'
                          : selectedRecord.is_early_release
                            ? 'success.main'
                            : 'warning.main',
                      }}
                    >
                      {selectedRecord.punch_out_time
                        ? formatDisplayTime(selectedRecord.punch_out_time)
                        : selectedRecord.is_early_release
                          ? 'Not Required'
                          : 'Missing'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {selectedRecord.punch_out_time
                        ? 'Logged'
                        : selectedRecord.is_early_release
                          ? 'Early Release (Full Day)'
                          : 'Action needed'}
                    </Typography>
                  </Box>
                </Grid>

                <Grid item xs={1} sm={1} md={2}>
                  <Box sx={{ p: 2, bgcolor: '#ffffff', borderRadius: 2, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: '1px solid rgba(0,0,0,0.08)' }}>
                    <Typography color="text.secondary" variant="body2" sx={{ mb: 0.5 }}>Total Duration</Typography>
                    <Typography sx={{ fontWeight: 800, fontSize: '1.05rem', color: '#1e293b' }}>
                      {formatDuration(selectedRecord.total_hours, { punchIn: selectedRecord.punch_in_time, punchOut: selectedRecord.punch_out_time })}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Expected: {formatDuration(expectedHours)}
                    </Typography>
                  </Box>
                </Grid>

                <Grid item xs={1} sm={1} md={2}>
                  <Box sx={{ p: 2, bgcolor: '#ffffff', borderRadius: 2, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: '1px solid rgba(0,0,0,0.08)' }}>
                    <Typography color="text.secondary" variant="body2" sx={{ mb: 0.5 }}>Variance (+/-)</Typography>
                    <Typography sx={{ fontWeight: 900, fontSize: '1.05rem', color: selectedRecord.total_hours && (Number(selectedRecord.total_hours) - expectedHours) < 0 ? 'error.main' : 'success.main' }}>
                      {formatHoursDiff(selectedRecord.total_hours, expectedHours)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      vs shift standard
                    </Typography>
                  </Box>
                </Grid>
                {selectedRecord.early_punch_out_reason && (
                  <Grid item xs={2} sm={4} md={8}>
                    <Alert severity="warning" sx={{ borderRadius: 2 }}>
                      <strong>Early Punch-Out Reason:</strong> {selectedRecord.early_punch_out_reason}
                    </Alert>
                  </Grid>
                )}
              </Grid>
            )}

            {selectedRecord?.notes && (
              <Box sx={{ mt: 2, p: 1.5, bgcolor: '#ffffff', borderRadius: 2, border: '1px solid rgba(0,0,0,0.06)' }}>
                <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', display: 'block', mb: 0.25 }}>Remarks / Approval Notes:</Typography>
                <Typography variant="body2" sx={{ color: 'text.primary' }}>{selectedRecord.notes}</Typography>
              </Box>
            )}
          </CardContent>
        </Card>

        {/* Monthly Attendance Sheet Table */}
        <Card sx={{ ...shellCardSx, width: '100%' }}>
          <CardContent sx={{ p: 0 }}>
            <Box sx={{ px: 3, pt: 3, pb: 2, borderBottom: '1px solid rgba(0,0,0,0.06)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>Attendance Sheet Log</Typography>
              <Typography variant="body2" color="text.secondary">Total Records: {records.length}</Typography>
            </Box>
            <TableContainer component={Paper} elevation={0} sx={{ width: '100%' }}>
              <Table sx={{ width: '100%' }}>
                <TableHead>
                  <TableRow sx={{ bgcolor: 'rgba(0,0,0,0.02)' }}>
                    <TableCell sx={{ fontWeight: 700 }}>Date</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Punch In</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Punch Out</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Total Duration</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>+/- Hrs</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Notes / Reason</TableCell>
                    <TableCell sx={{ fontWeight: 700 }} align="center">Action</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {records.length > 0 ? (
                    records.map((record) => {
                      const dateKey = toDateKey(record.work_date);
                      const isMinus = record.total_hours && (Number(record.total_hours) - expectedHours) < 0;
                      const statusCfg = getAttendanceStatusConfig(record.status, record);

                      return (
                        <TableRow
                          key={record.id}
                          hover
                          onClick={() => setSelectedDate(dateKey)}
                          sx={{
                            cursor: 'pointer',
                            bgcolor: selectedDate === dateKey ? 'rgba(79, 70, 229, 0.04)' : 'inherit',
                          }}
                        >
                          <TableCell sx={{ fontWeight: 600 }}>
                            {formatDateKey(dateKey, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
                          </TableCell>
                          <TableCell>
                            <Chip
                              label={statusCfg.label}
                              size="small"
                              sx={{
                                bgcolor: statusCfg.chipBg,
                                color: statusCfg.textColor,
                                fontWeight: 800,
                                fontSize: '0.72rem',
                                height: 24,
                              }}
                            />
                          </TableCell>
                          <TableCell>{formatDisplayTime(record.punch_in_time)}</TableCell>
                          <TableCell>
                            {record.punch_out_time
                              ? formatDisplayTime(record.punch_out_time)
                              : record.is_early_release
                                ? 'Not Required (Early Release)'
                                : '—'}
                          </TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>
                            {formatDuration(record.total_hours, { punchIn: record.punch_in_time, punchOut: record.punch_out_time })}
                          </TableCell>
                          <TableCell sx={{ fontWeight: 800, color: isMinus ? 'error.main' : 'success.main' }}>
                            {formatHoursDiff(record.total_hours, expectedHours)}
                          </TableCell>
                          <TableCell sx={{ maxWidth: 220, color: 'text.secondary', fontSize: '0.85rem' }}>
                            {record.early_punch_out_reason ? (
                              <Box>
                                <Typography variant="caption" color="warning.dark" fontWeight={700} display="block">
                                  Early reason: {record.early_punch_out_reason}
                                </Typography>
                                {record.notes && <Typography variant="caption" color="text.secondary">{record.notes}</Typography>}
                              </Box>
                            ) : (
                              record.notes || '—'
                            )}
                          </TableCell>
                          <TableCell align="center">
                            {!record.is_early_release && (!record.punch_out_time || record.status === 'absent' || record.hl_applied) && (
                              <Button
                                size="small"
                                variant="text"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(`/app/attendance-er?date=${dateKey}`);
                                }}
                                sx={{ textTransform: 'none', fontWeight: 700 }}
                              >
                                Regularize
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  ) : (
                    <TableRow>
                      <TableCell colSpan={8} align="center" sx={{ py: 6 }}>
                        <Typography color="text.secondary">No attendance records found for this month.</Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>
      </Stack>
    </Box>
  );
}
