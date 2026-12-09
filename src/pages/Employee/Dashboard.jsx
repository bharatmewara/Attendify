import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  LinearProgress,
  Grid,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  Snackbar,
  TextField,
  MenuItem
} from '@mui/material';
import { ArrowForward, Bolt, EventAvailable, TrendingUp, AccessTime, Schedule, WarningAmber, Work } from '@mui/icons-material';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { formatDuration } from '../../utils/durationFormatter';
import { formatDateKey, formatDisplayTime } from '../../utils/dateUtils';

const shellCardSx = {
  borderRadius: 3,
  boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
};

const summaryCardSx = {
  p: 2,
  borderRadius: 3,
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
};

export default function EmployeeDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [todayAttendance, setTodayAttendance] = useState(null);
  const [recentAttendance, setRecentAttendance] = useState([]);
  const [leaveBalance, setLeaveBalance] = useState([]);
  const [upcomingHolidays, setUpcomingHolidays] = useState([]);
  const [nearHoliday, setNearHoliday] = useState(null);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [perfInfo, setPerfInfo] = useState(null);
  const [perfOfficeBlocked, setPerfOfficeBlocked] = useState(false);
  const [perfHistory, setPerfHistory] = useState(null);
  const [mySubmissions, setMySubmissions] = useState([]);
  const [incentiveRules, setIncentiveRules] = useState(null);
  const [salaryTiers, setSalaryTiers] = useState([]);
  const [selectedProductRules, setSelectedProductRules] = useState('');
  const [selectedProductSales, setSelectedProductSales] = useState('');
  const [earlyReasonDialogOpen, setEarlyReasonDialogOpen] = useState(false);
  const [earlyPunchOutReason, setEarlyPunchOutReason] = useState('');
  const [earlyPunchOutError, setEarlyPunchOutError] = useState('');
  const [earlyPunchOutMeta, setEarlyPunchOutMeta] = useState({ workedHours: null, minRequiredHours: null });
  const [punchOutSubmitting, setPunchOutSubmitting] = useState(false);
  
  const fetchTodayAttendance = async () => {
    try {
      return await apiRequest('/attendance/today');
    } catch (error) {
      if (String(error?.message || '').includes('404')) {
        return apiRequest('/attendance/today-status');
      }
      throw error;
    }
  };

  const loadPerformanceSection = useCallback(async () => {
    const nowDate = new Date();
    const month = nowDate.getMonth() + 1;
    const yearNum = nowDate.getFullYear();

    try {
      const [perf, history] = await Promise.all([
        apiRequest(`/incentives/performance?month=${month}&year=${yearNum}`),
        apiRequest('/incentives/performance/history?months_back=6'),
      ]);
      setPerfInfo(perf || null);
      setPerfHistory(history || null);
      setPerfOfficeBlocked(false);
    } catch (perfError) {
      const msg = String(perfError?.message || '');
      if (msg.toLowerCase().includes('office') || msg.includes('403')) {
        setPerfOfficeBlocked(true);
        setPerfInfo(null);
        setPerfHistory(null);
        setMySubmissions([]);
        return;
      }
      throw perfError;
    }

    try {
      const submissions = await apiRequest('/incentives/submissions');
      setMySubmissions(Array.isArray(submissions) ? submissions : []);
    } catch (subError) {
      const msg = String(subError?.message || '');
      if (msg.toLowerCase().includes('office') || msg.includes('403')) {
        setMySubmissions([]);
        return;
      }
      setMySubmissions([]);
    }
  }, []);

  useEffect(() => {
    if (user?.role !== 'employee') {
      return;
    }
    const loadData = async () => {
      try {
        const [attendanceData, balanceData, attendanceRecords] = await Promise.all([
          fetchTodayAttendance(),
          apiRequest('/leave/balance'),
          apiRequest('/attendance/records').catch(() => []),
        ]);
        setTodayAttendance(attendanceData);
        setLeaveBalance(balanceData);
        setRecentAttendance(Array.isArray(attendanceRecords) ? attendanceRecords.slice(0, 7) : []);
        const year = new Date().getFullYear();
        const holidays = await apiRequest(`/holidays?year=${year}`);
        const now = new Date();
        const upcoming = (holidays || [])
          .filter((h) => {
            const d = new Date(h.holiday_date);
            const diff = Math.ceil((d - now) / (1000 * 60 * 60 * 24));
            return diff >= 0 && diff <= 30;
          })
          .slice(0, 5);
        setUpcomingHolidays(upcoming);
        const nearest = (holidays || [])
          .map((h) => {
            const d = new Date(h.holiday_date);
            const diff = Math.ceil((d - now) / (1000 * 60 * 60 * 24));
            return { ...h, days_left: diff };
          })
          .filter((h) => h.days_left >= 0 && h.days_left <= 4)
          .sort((a, b) => a.days_left - b.days_left)[0] || null;
        setNearHoliday(nearest);

        await loadPerformanceSection();
        try {
          const [rulesRes, tiersRes] = await Promise.all([
            apiRequest('/incentives/rules'),
            apiRequest('/incentives/targets/tiers'),
          ]);
          setIncentiveRules(rulesRes?.config || null);
          setSalaryTiers(Array.isArray(tiersRes) ? tiersRes : []);
        } catch {
          // not critical
        }
      } catch (error) {
        setMessage({ type: 'error', text: error.message });
      }
    };
    loadData();
  }, [loadPerformanceSection, user]);

  useEffect(() => {
    if (user?.role !== 'employee') return;
    const handler = () => {
      loadPerformanceSection().catch((error) => {
        setMessage({ type: 'error', text: error?.message || 'Failed to refresh performance analytics.' });
      });
    };
    window.addEventListener('incentives:updated', handler);
    return () => window.removeEventListener('incentives:updated', handler);
  }, [loadPerformanceSection, user?.role]);

  const perfSummary = perfInfo?.summary || null;
  const perfTarget = perfInfo?.target_sales_amount ? Number(perfInfo.target_sales_amount) : null;
  const perfSales = Number(perfSummary?.sales_total || 0);
  const perfIncentives = Number(perfSummary?.incentives_total || 0);
  const perfClients = Number(perfSummary?.clients_total || 0);
  const perfSms = Number(perfSummary?.sms_total || 0);
  const perfDetails = Array.isArray(perfInfo?.details) ? perfInfo.details : [];
  const perfPct = perfTarget ? (perfSales / perfTarget) * 100 : null;
  const perfLeft = perfTarget ? Math.max(0, perfTarget - perfSales) : null;
  const perfAvgSale = perfClients > 0 ? perfSales / perfClients : null;
  const perfEstClientsLeft =
    perfLeft !== null && perfAvgSale && perfAvgSale > 0 ? Math.max(0, Math.ceil(perfLeft / perfAvgSale)) : null;

  const incApproved = perfSummary?.incentives_approved !== undefined ? Number(perfSummary.incentives_approved) : perfIncentives;
  const incPending = perfSummary?.incentives_pending !== undefined ? Number(perfSummary.incentives_pending) : 0;
  const incPaid = perfSummary?.incentives_paid !== undefined ? Number(perfSummary.incentives_paid) : 0;
  const incEarned = perfSummary?.incentives_earned !== undefined ? Number(perfSummary.incentives_earned) : (incApproved + incPaid);
  const incEstimated = perfSummary?.incentives_estimated !== undefined ? Number(perfSummary.incentives_estimated) : (incPending + incEarned);

  const nowMonth = useMemo(() => {
    const d = new Date();
    return { month: d.getMonth() + 1, year: d.getFullYear() };
  }, []);
  const pendingThisMonth = useMemo(() => {
    const rows = Array.isArray(mySubmissions) ? mySubmissions : [];
    return rows.filter((r) => {
      if (String(r.status || '').toLowerCase() !== 'pending') return false;
      const dt = r.submitted_at ? new Date(r.submitted_at) : null;
      if (!dt || Number.isNaN(dt.getTime())) return false;
      return (dt.getMonth() + 1) === nowMonth.month && dt.getFullYear() === nowMonth.year;
    });
  }, [mySubmissions, nowMonth.month, nowMonth.year]);
  const pendingIncentiveThisMonth = useMemo(
    () => pendingThisMonth.reduce((sum, r) => sum + Number(r.incentive_amount || 0), 0),
    [pendingThisMonth],
  );

  const salaryNow = perfInfo?.tier_applied?.target_total_salary !== null && perfInfo?.tier_applied?.target_total_salary !== undefined
    ? Number(perfInfo.tier_applied.target_total_salary)
    : null;
  const salaryAtTarget = perfInfo?.tier_at_target?.target_total_salary !== null && perfInfo?.tier_at_target?.target_total_salary !== undefined
    ? Number(perfInfo.tier_at_target.target_total_salary)
    : null;

  const historyGroups = Array.isArray(perfHistory?.groups) ? perfHistory.groups : [];
  const maxHistorySales = historyGroups.reduce((max, g) => Math.max(max, Number(g.summary?.sales_total || 0)), 0) || 0;
  const perfNudge =
    perfPct === null ? '' :
      perfPct >= 100 ? 'Target completed. Great work!' :
        perfPct >= 90 ? 'Just a little push more left - your reward is waiting.' :
          perfPct >= 75 ? 'Almost there. Keep it up, you can do it.' :
            perfPct >= 50 ? 'Good progress. Keep pushing towards your target.' :
              'Start strong - every client counts.';

  const handlePunchIn = async () => {
    try {
      await apiRequest('/attendance/punch-in', { method: 'POST', body: { location: 'Web Portal' } });
      setMessage({ type: 'success', text: 'Punch in recorded' });
      const data = await fetchTodayAttendance();
      setTodayAttendance(data);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const computeCurrentNetWorkedHours = () => {
    if (!todayAttendance?.punch_in_time) return null;
    const startMs = new Date(todayAttendance.punch_in_time).getTime();
    const nowMs = Date.now();
    if (!Number.isFinite(startMs)) return null;
    const elapsedMins = Math.max(0, (nowMs - startMs) / 60000);
    const breakMins = Math.min(
      elapsedMins,
      Math.max(0, Number(todayAttendance?.break_duration_minutes ?? todayAttendance?.shift?.break_duration_minutes ?? 0)),
    );
    return Math.round(((elapsedMins - breakMins) / 60) * 100) / 100;
  };

  const submitPunchOut = async (reasonText = '') => {
    try {
      setPunchOutSubmitting(true);
      await apiRequest('/attendance/punch-out', {
        method: 'POST',
        body: {
          location: 'Web Portal',
          ...(reasonText ? { early_punch_out_reason: reasonText } : {}),
        },
      });
      setEarlyReasonDialogOpen(false);
      setEarlyPunchOutReason('');
      setEarlyPunchOutError('');
      setMessage({ type: 'success', text: 'Punch out recorded' });
      const data = await fetchTodayAttendance();
      setTodayAttendance(data);
    } catch (error) {
      if (error?.code === 'EARLY_PUNCH_OUT_REASON_REQUIRED' || error?.data?.requires_reason) {
        setEarlyPunchOutMeta({
          workedHours: error?.data?.worked_hours ?? computeCurrentNetWorkedHours(),
          minRequiredHours: error?.data?.min_required_hours ?? Number(todayAttendance?.min_hours_full_day ?? todayAttendance?.shift?.min_hours_full_day ?? 8),
        });
        setEarlyPunchOutError('');
        setEarlyReasonDialogOpen(true);
      } else if (earlyReasonDialogOpen) {
        setEarlyPunchOutError(error.message);
      } else {
        setMessage({ type: 'error', text: error.message });
      }
    } finally {
      setPunchOutSubmitting(false);
    }
  };

  const handlePunchOut = async () => {
    const minRequiredHours = Number(todayAttendance?.min_hours_full_day ?? todayAttendance?.shift?.min_hours_full_day ?? 8);
    const workedHours = computeCurrentNetWorkedHours();
    const isEarlyReleaseDay = Boolean(todayAttendance?.is_early_release_day || todayAttendance?.is_early_release);

    if (!isEarlyReleaseDay && minRequiredHours > 0 && workedHours !== null && workedHours < minRequiredHours) {
      setEarlyPunchOutMeta({ workedHours, minRequiredHours });
      setEarlyPunchOutReason('');
      setEarlyPunchOutError('');
      setEarlyReasonDialogOpen(true);
      return;
    }

    await submitPunchOut('');
  };

  const handleConfirmEarlyPunchOut = async () => {
    const trimmed = earlyPunchOutReason.trim();
    if (trimmed.length < 3) {
      setEarlyPunchOutError('Please provide a reason (at least 3 characters) for punching out before shift minimum hours.');
      return;
    }
    await submitPunchOut(trimmed);
  };

  const totalRemaining = leaveBalance.reduce((sum, b) => sum + Number(b.remaining_days || 0), 0);

  if (user?.role !== 'employee') {
    return (
      <Box sx={{ p: 4, maxWidth: 1200, mx: 'auto' }}>
        <Typography variant="h4">Welcome, {user?.first_name || 'Admin'}.</Typography>
        <Typography>This is the employee dashboard. As an admin, you can manage employees from the "Employees" section.</Typography>
      </Box>
    )
  }

  return (
    <Box sx={{ p: 4, maxWidth: 1200, mx: 'auto' }}>
      <Snackbar 
        open={Boolean(message.text)} 
        autoHideDuration={6000} 
        onClose={() => setMessage({})}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        sx={{ zIndex: 9999 }}
      >
        <Alert severity={message.type || 'info'} variant="filled" sx={{ width: '100%', borderRadius: 2, boxShadow: 3 }}>
          {message.text}
        </Alert>
      </Snackbar>

      {/* Hero Punch Section */}
      <Card sx={{ ...shellCardSx, mb: 4, p: 4, textAlign: 'center', bgcolor: 'gradient1.main' || '#f0f9ff' }}>
        <Typography variant="h3" sx={{ mb: 1, fontWeight: 700, color: 'primary.main' }}>
          Good day!
        </Typography>
        <Typography sx={{ mb: 4, color: 'text.secondary' }}>
          Today's Status: {todayAttendance?.status || 'No record'}
        </Typography>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} justifyContent="center" sx={{ mb: 3 }}>
          <Paper sx={{ p: 3, minWidth: 200, borderRadius: 3, bgcolor: todayAttendance?.punch_in_time ? 'grey.100' : 'success.50' }}>
            <Typography variant="h6" sx={{ mb: 1 }}>Punch In</Typography>
            <Typography sx={{ mb: 2, fontWeight: 700 }}>{todayAttendance?.punch_in_time ? formatDisplayTime(todayAttendance.punch_in_time) : 'Pending'}</Typography>
            <Button fullWidth variant="contained" color="success" disabled={todayAttendance?.is_punch_allowed === false || Boolean(todayAttendance?.punch_in_time)} onClick={handlePunchIn}>
              Punch In Now
            </Button>
          </Paper>
          <Paper sx={{ p: 3, minWidth: 200, borderRadius: 3, bgcolor: todayAttendance?.punch_out_time ? 'grey.100' : 'error.50' }}>
            <Typography variant="h6" sx={{ mb: 1 }}>Punch Out</Typography>
            <Typography sx={{ mb: 2, fontWeight: 700 }}>{todayAttendance?.punch_out_time ? formatDisplayTime(todayAttendance.punch_out_time) : 'Pending'}</Typography>
            <Button
              fullWidth
              variant="contained"
              color="error"
              disabled={punchOutSubmitting || todayAttendance?.is_punch_allowed === false || !todayAttendance?.punch_in_time || Boolean(todayAttendance?.punch_out_time)}
              onClick={handlePunchOut}
            >
              Punch Out Now
            </Button>
            {todayAttendance?.early_punch_out_reason && (
              <Typography variant="caption" color="warning.dark" sx={{ display: 'block', mt: 1, fontWeight: 600 }}>
                Early reason: {todayAttendance.early_punch_out_reason}
              </Typography>
            )}
          </Paper>
          <Paper sx={{ p: 3, minWidth: 200, borderRadius: 3, bgcolor: 'info.50' }}>
            <Typography variant="h6" sx={{ mb: 1 }}>Hours Today</Typography>
            <Typography variant="body2" sx={{ mb: 0.5, color: 'text.secondary' }}>
              Expected: <strong>{formatDuration(todayAttendance?.expected_hours || 9)}</strong>
            </Typography>
            <Typography variant="body2" sx={{ mb: 2, color: 'text.secondary' }}>
              Logged: <strong>{formatDuration(todayAttendance?.total_hours, { punchIn: todayAttendance?.punch_in_time, punchOut: todayAttendance?.punch_out_time })}</strong>
            </Typography>
            <Box sx={{ height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Chip label={todayAttendance?.total_hours ? 'Completed' : 'In Progress'} color={todayAttendance?.total_hours ? 'success' : 'primary'} size="small" />
            </Box>
          </Paper>
        </Stack>
        {todayAttendance?.is_punch_allowed === false && (
          <Alert severity="warning" sx={{ mt: 1.5, textAlign: 'left', borderRadius: 2 }}>
            <strong>Punch Disabled:</strong> You can only punch in and out when connected to the office Wi-Fi network.
          </Alert>
        )}
        {upcomingHolidays.length > 0 ? (
          <Alert severity="info" sx={{ mt: 1.5, textAlign: 'left' }}>
            <strong>Upcoming Holidays:</strong>{' '}
            {upcomingHolidays.map((h, idx) => (
              <span key={h.id}>
                {idx > 0 ? ', ' : ''}
                {h.name} ({new Date(h.holiday_date).toLocaleDateString()})
              </span>
            ))}
          </Alert>
        ) : null}
      </Card>

      {/* Performance Analytics */}
      <Card sx={{ ...shellCardSx, mb: 4 }}>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ xs: 'stretch', md: 'center' }}>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>Performance Analytics</Typography>
              <Typography color="text.secondary">
                {new Date().toLocaleString('default', { month: 'long', year: 'numeric' })}
              </Typography>
            </Box>
            <Button variant="outlined" onClick={() => navigate('/app/performance')} startIcon={<TrendingUp />} sx={{ borderRadius: 2 }}>
              View Details
            </Button>
          </Stack>

          {perfOfficeBlocked ? (
            <Alert severity="warning" sx={{ mt: 2 }}>
              Sales, targets, and incentive details are available only from office-approved network.
            </Alert>
          ) : (
            <Stack spacing={2} sx={{ mt: 2 }}>
              {perfTarget ? (
                <Box>
                  <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.75 }}>
                    <Typography variant="body2" color="text.secondary">Target Progress</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 800 }}>
                      {Math.min(100, Math.round(perfPct || 0))}%
                    </Typography>
                  </Stack>
                  <LinearProgress
                    variant="determinate"
                    value={Math.min(100, Math.max(0, perfPct || 0))}
                    sx={{ height: 10, borderRadius: 999 }}
                    color={perfPct >= 100 ? 'success' : perfPct >= 75 ? 'info' : 'warning'}
                  />
                </Box>
              ) : (
                <Alert severity="info">
                  Ask your admin to set your monthly target to see progress % here.
                </Alert>
              )}

              <Grid container spacing={2} alignItems="stretch">
                <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                  <Paper variant="outlined" sx={{ ...summaryCardSx, borderLeft: '4px solid #6366F1' }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600} textTransform="uppercase">Monthly Target</Typography>
                    <Typography variant="h6" fontWeight={800} sx={{ lineHeight: 1.15, color: 'primary.main', my: 0.25 }}>
                      {perfTarget ? `₹${perfTarget.toLocaleString()}` : 'Not set'}
                    </Typography>
                    <Typography variant="caption" sx={{ fontWeight: 600, color: perfLeft && perfLeft > 0 ? 'warning.main' : 'success.main' }}>
                      {perfLeft !== null ? (perfLeft > 0 ? `Remaining: ₹${perfLeft.toLocaleString()}` : 'Target Achieved! 🎉') : (perfClients ? `${perfClients} clients logged` : 'No target set')}
                    </Typography>
                  </Paper>
                </Grid>
                <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                  <Paper variant="outlined" sx={{ ...summaryCardSx, borderLeft: '4px solid #10B981' }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600} textTransform="uppercase">Earned Incentives</Typography>
                    <Typography variant="h6" fontWeight={800} sx={{ lineHeight: 1.15, color: 'success.main', my: 0.25 }}>₹{incEarned.toFixed(2)}</Typography>
                    <Typography variant="caption" color="text.secondary">Approved + Disbursed</Typography>
                  </Paper>
                </Grid>
                <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                  <Paper variant="outlined" sx={{ ...summaryCardSx, borderLeft: '4px solid #F59E0B' }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600} textTransform="uppercase">Pending Review</Typography>
                    <Typography variant="h6" fontWeight={800} sx={{ lineHeight: 1.15, color: 'warning.main', my: 0.25 }}>₹{incPending.toFixed(2)}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {pendingThisMonth.length ? `${pendingThisMonth.length} pending review` : 'All reviewed'}
                    </Typography>
                  </Paper>
                </Grid>
                <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                  <Paper variant="outlined" sx={{ ...summaryCardSx, borderLeft: '4px solid #0EA5E9' }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600} textTransform="uppercase">Paid Incentives</Typography>
                    <Typography variant="h6" fontWeight={800} sx={{ lineHeight: 1.15, color: 'info.main', my: 0.25 }}>₹{incPaid.toFixed(2)}</Typography>
                    <Typography variant="caption" color="text.secondary">Processed in salary</Typography>
                  </Paper>
                </Grid>
              </Grid>

              <Grid container spacing={2}>
                <Grid item xs={12} md={4}>
                  <Paper variant="outlined" sx={{ borderRadius: 3, p: 2.25, height: '100%' }}>
                    <Stack direction="row" spacing={2} alignItems="center">
                      <Box sx={{ position: 'relative', display: 'inline-flex' }}>
                        <CircularProgress
                          variant="determinate"
                          value={perfTarget ? Math.min(100, Math.max(0, perfPct || 0)) : 0}
                          size={84}
                          thickness={4.5}
                          color={perfPct >= 100 ? 'success' : perfPct >= 75 ? 'info' : 'warning'}
                        />
                        <Box
                          sx={{
                            top: 0,
                            left: 0,
                            bottom: 0,
                            right: 0,
                            position: 'absolute',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Typography variant="subtitle1" fontWeight={900}>
                            {perfTarget ? `${Math.min(100, Math.round(perfPct || 0))}%` : '—'}
                          </Typography>
                        </Box>
                      </Box>
                      <Box sx={{ flex: 1 }}>
                        <Typography fontWeight={900}>This Month Goal</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {perfTarget ? `Sales left: ${perfLeft !== null ? perfLeft.toLocaleString() : '—'}` : 'Target not set'}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {perfEstClientsLeft !== null ? `Est. clients left: ${perfEstClientsLeft}` : ' '}
                        </Typography>
                      </Box>
                    </Stack>
                    <Divider sx={{ my: 1.5 }} />
                    <Stack spacing={0.75}>
                      <Stack direction="row" justifyContent="space-between">
                        <Typography variant="body2" color="text.secondary">Current tier salary</Typography>
                        <Typography variant="body2" fontWeight={800}>{salaryNow !== null ? salaryNow.toLocaleString() : '—'}</Typography>
                      </Stack>
                      <Stack direction="row" justifyContent="space-between">
                        <Typography variant="body2" color="text.secondary">Salary on target</Typography>
                        <Typography variant="body2" fontWeight={800}>{salaryAtTarget !== null ? salaryAtTarget.toLocaleString() : '—'}</Typography>
                      </Stack>
                    </Stack>
                  </Paper>
                </Grid>
                <Grid item xs={12} md={8}>
                  <Paper variant="outlined" sx={{ borderRadius: 3, p: 2.25, height: '100%' }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
                      <Box>
                        <Typography fontWeight={900}>Sales Trend</Typography>
                        <Typography variant="body2" color="text.secondary">Last 6 months (approved only)</Typography>
                      </Box>
                    </Stack>

                    {historyGroups.length ? (
                      <Stack spacing={1.25} sx={{ mt: 2 }}>
                        {historyGroups.slice(0, 6).map((g) => {
                          const label = `${String(g.month).padStart(2, '0')}/${g.year}`;
                          const value = Number(g.summary?.sales_total || 0);
                          const pct = maxHistorySales ? Math.round((value / maxHistorySales) * 100) : 0;
                          return (
                            <Box key={`${g.year}-${g.month}`}>
                              <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.25 }}>
                                <Typography variant="body2" fontWeight={700}>{label}</Typography>
                                <Typography variant="body2" color="text.secondary">
                                  {value.toLocaleString()} (Inc: {Number(g.summary?.incentives_total || 0).toFixed(2)})
                                </Typography>
                              </Stack>
                              <LinearProgress variant="determinate" value={pct} sx={{ height: 10, borderRadius: 999 }} />
                            </Box>
                          );
                        })}
                      </Stack>
                    ) : (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                        No history available yet.
                      </Typography>
                    )}
                  </Paper>
                </Grid>
              </Grid>

              <Paper variant="outlined" sx={{ borderRadius: 3 }}>
                <Box sx={{ p: 2 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                    <Typography fontWeight={800}>Approved Sales (This Month)</Typography>
                    <Chip size="small" label={`Incentives: ${perfIncentives.toFixed(2)}`} color="success" />
                  </Stack>
                  <TextField 
                    select 
                    label="Filter Product" 
                    value={selectedProductSales} 
                    onChange={(e) => setSelectedProductSales(e.target.value)}
                    size="small" 
                    sx={{ mt: 1, mb: 2, minWidth: 200 }}
                  >
                    <MenuItem value="">All Products</MenuItem>
                    {[...new Set(perfDetails.map(d => d.product_name).filter(Boolean))].map(p => (
                      <MenuItem key={p} value={p}>{p}</MenuItem>
                    ))}
                  </TextField>
                </Box>
                <Divider />
                <TableContainer sx={{ maxHeight: 320 }}>
                  <Table size="small" stickyHeader sx={{ minWidth: 1600 }}>
                    <TableHead>
                      <TableRow>
                        <TableCell>Client</TableCell>
                        <TableCell>Product</TableCell>
                        <TableCell align="right">SMS Qty</TableCell>
                        <TableCell align="right">Price</TableCell>
                        <TableCell align="right">Incentive</TableCell>
                        <TableCell>Mobile</TableCell>
                        <TableCell>Email</TableCell>
                        <TableCell>Panel User</TableCell>
                        <TableCell>Panel Pass</TableCell>
                        <TableCell>Date</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(perfDetails.filter(row => !selectedProductSales || row.product_name === selectedProductSales).slice(0, 8) || []).map((row) => (
                        <TableRow key={row.id}>
                          <TableCell sx={{ maxWidth: 240, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.client_name || '—'}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.product_name || '—'}</TableCell>
                          <TableCell align="right">{row.sms_quantity ?? '—'}</TableCell>
                          <TableCell align="right">{Number(row.price || 0).toLocaleString()}</TableCell>
                          <TableCell align="right">{Number(row.incentive_amount || 0).toFixed(2)}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            {row.client_mobile_1 || row.clientMobile1 || row.client_mobile1 || row.client_mobile_2 || row.clientMobile2 || row.client_mobile2
                              ? `${row.client_mobile_1 || row.clientMobile1 || row.client_mobile1 || ''}${(row.client_mobile_2 || row.clientMobile2 || row.client_mobile2) ? `, ${row.client_mobile_2 || row.clientMobile2 || row.client_mobile2}` : ''}`
                              : '—'}
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.client_email || row.clientEmail || '—'}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.client_panel_username || row.clientPanelUsername || '—'}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.client_panel_password || row.clientPanelPassword || '—'}</TableCell>
                          <TableCell>{row.approved_at ? new Date(row.approved_at).toLocaleDateString() : '—'}</TableCell>
                        </TableRow>
                      ))}
                      {perfDetails.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={10}>
                            <Typography variant="body2" color="text.secondary">No approved sales found for this month.</Typography>
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {perfNudge ? (
                <Alert severity={perfPct >= 100 ? 'success' : perfPct >= 75 ? 'info' : 'warning'}>
                  {perfNudge}
                </Alert>
              ) : null}
            </Stack>
          )}
        </CardContent>
      </Card>

      {/* Incentive Rules */}
      {(incentiveRules || salaryTiers.length > 0) && !perfOfficeBlocked ? (
        <Card sx={{ ...shellCardSx, mb: 4 }}>
          <CardContent sx={{ p: 3 }}>
            <Typography variant="h6" sx={{ fontWeight: 800, mb: 0.5 }}>Incentive Rules</Typography>
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              Per-sale incentive by product &amp; quantity. Reach a Min Sales Total to unlock the corresponding salary tier.
            </Typography>
            <TextField 
              select 
              label="Filter Product" 
              value={selectedProductRules} 
              onChange={(e) => setSelectedProductRules(e.target.value)}
              size="small" 
              sx={{ mb: 2, minWidth: 200 }}
            >
              <MenuItem value="">All Products</MenuItem>
              {incentiveRules?.products?.filter(p => p.active !== false).map(p => (
                <MenuItem key={p.name} value={p.name}>{p.name}</MenuItem>
              ))}
            </TextField>

            {/* Product incentive rules */}
            {incentiveRules && Array.isArray(incentiveRules.products) ? (
              <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, mb: salaryTiers.length > 0 ? 3 : 0 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: 'grey.50' }}>
                      <TableCell sx={{ fontWeight: 700 }}>Product Name</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Quantity</TableCell>
                      <TableCell sx={{ fontWeight: 700 }} align="right">Incentive / Sale</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {(incentiveRules?.products?.filter(p => p.active !== false).filter(p => !selectedProductRules || p.name === selectedProductRules) || []).flatMap((product) =>
                      (product.rules || []).map((rule, idx) => (
                        <TableRow key={`${product.name}-${idx}`} hover>
                          {idx === 0 ? (
                            <TableCell
                              rowSpan={product.rules.length}
                              sx={{ fontWeight: 700, verticalAlign: 'top', borderRight: '1px solid', borderColor: 'divider', whiteSpace: 'nowrap' }}
                            >
                              {product.name}
                            </TableCell>
                          ) : null}
                          <TableCell sx={{ color: 'text.secondary' }}>
                            {rule.min_qty != null || rule.max_qty != null
                              ? `${rule.min_qty != null ? Number(rule.min_qty).toLocaleString('en-IN') : '0'} – ${rule.max_qty != null ? Number(rule.max_qty).toLocaleString('en-IN') : '∞'}`
                              : rule.max_price != null
                              ? `Price ≤ ₹${Number(rule.max_price).toLocaleString('en-IN')}`
                              : 'Any'}
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700, color: 'success.main', whiteSpace: 'nowrap' }}>
                            {rule.flat != null && rule.percent_of_price != null
                              ? `₹${rule.flat} + ${(rule.percent_of_price * 100).toFixed(0)}% of price`
                              : rule.flat != null
                              ? `₹${rule.flat}`
                              : rule.percent_of_price != null
                              ? `${(rule.percent_of_price * 100).toFixed(0)}% of price`
                              : '—'}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : null}

            {/* Salary tier table */}
            {salaryTiers.length > 0 ? (
              <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: 'grey.50' }}>
                      <TableCell sx={{ fontWeight: 700 }}>#</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Min Sales Total (₹)</TableCell>
                      <TableCell sx={{ fontWeight: 700 }} align="right">Total Salary (₹)</TableCell>
                      <TableCell sx={{ fontWeight: 700 }} align="center">Status</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {salaryTiers.map((tier, idx) => {
                      const minSales = Number(tier.min_sales_amount);
                      const isCurrent = perfInfo?.tier_applied != null &&
                        Number(perfInfo.tier_applied.min_sales_amount) === minSales;
                      const achieved = perfSales >= minSales;
                      return (
                        <TableRow
                          key={idx}
                          sx={{ bgcolor: isCurrent ? 'success.50' : 'inherit' }}
                        >
                          <TableCell>{idx + 1}</TableCell>
                          <TableCell sx={{ fontWeight: 600 }}>₹{minSales.toLocaleString('en-IN')}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700, color: isCurrent ? 'success.main' : 'text.primary' }}>
                            ₹{Number(tier.target_total_salary).toLocaleString('en-IN')}
                          </TableCell>
                          <TableCell align="center">
                            {isCurrent ? (
                              <Chip size="small" label="Current Tier" color="success" />
                            ) : achieved ? (
                              <Chip size="small" label="Achieved" color="info" variant="outlined" />
                            ) : (
                              <Chip size="small" label={`₹${Math.max(0, minSales - perfSales).toLocaleString('en-IN')} away`} variant="outlined" />
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* Leave Balance */}
      <Grid container spacing={3} sx={{ mb: 4 }}>
        <Grid item xs={12} lg={8}>
          <Card sx={shellCardSx}>
            <CardContent sx={{ p: 4 }}>
              <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 3 }}>
                <Box sx={{ width: 56, height: 56, borderRadius: 3, bgcolor: 'success.100', display: 'grid', placeItems: 'center' }}>
                  <EventAvailable sx={{ fontSize: 28, color: 'success.main' }} />
                </Box>
                <Box>
                  <Typography variant="h4" sx={{ fontWeight: 700 }}>Leave Balance</Typography>
                  <Typography color="text.secondary">Total remaining days across all leave types</Typography>
                </Box>
              </Stack>
              <Grid container spacing={4} alignItems="center">
                <Grid item xs={12} md={5} lg={4}>
                  <Box sx={{ textAlign: 'center', p: 3, bgcolor: 'success.50', borderRadius: 3, border: '1px dashed', borderColor: 'success.200' }}>
                    <Typography variant="h1" sx={{ fontWeight: 800, color: 'success.main', lineHeight: 1, mb: 1 }}>{totalRemaining}</Typography>
                    <Typography color="text.secondary" sx={{ fontWeight: 500 }}>Remaining Days</Typography>
                    <Button variant="outlined" color="success" sx={{ mt: 3, borderRadius: 2 }} onClick={() => navigate('/app/leave')} endIcon={<ArrowForward />}>
                      View All Balances
                    </Button>
                  </Box>
                </Grid>
                <Grid item xs={12} md={7} lg={8}>
                  {leaveBalance.length > 0 ? (
                    <Stack spacing={2}>
                      <Typography variant="subtitle2" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 1 }}>Top Balances</Typography>
                      {leaveBalance.slice(0, 3).map((balance) => (
                        <Paper key={balance.id} variant="outlined" sx={{ p: 2, borderRadius: 3, display: 'flex', justifyContent: 'space-between', alignItems: 'center', bgcolor: '#fafafa' }}>
                          <Typography sx={{ fontWeight: 600, color: 'text.primary' }}>{balance.leave_type_name}</Typography>
                          <Chip label={`${balance.remaining_days} days`} color="success" size="small" sx={{ fontWeight: 700, borderRadius: 2 }} />
                        </Paper>
                      ))}
                    </Stack>
                  ) : (
                    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', bgcolor: 'rgba(0,0,0,0.02)', borderRadius: 3, p: 4 }}>
                      <Typography color="text.secondary" sx={{ fontWeight: 500 }}>No specific leave balances found.</Typography>
                    </Box>
                  )}
                </Grid>
              </Grid>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} lg={4}>
          <Stack spacing={3}>
            <Card sx={shellCardSx}>
              <CardContent sx={{ p: 3 }}>
                <Typography variant="h6" sx={{ mb: 2, fontWeight: 700 }}>Quick Actions</Typography>
                <Stack spacing={2}>
                  <Button fullWidth variant="contained" onClick={() => navigate('/app/attendance-er')} startIcon={<Bolt />}>
                    Raise ER Request
                  </Button>
                  <Button fullWidth variant="outlined" onClick={() => navigate('/app/attendance-er?tab=od')} startIcon={<Work />}>
                    Apply On Duty (OD)
                  </Button>
                  <Button fullWidth variant="outlined" onClick={() => navigate('/app/leave')} startIcon={<EventAvailable />}>
                    Apply for Leave
                  </Button>
                  <Button fullWidth variant="outlined" onClick={() => navigate('/app/performance')} startIcon={<TrendingUp />}>
                    My Performance
                  </Button>
                </Stack>
              </CardContent>
            </Card>
            <Card sx={shellCardSx}>
              <CardContent sx={{ p: 3 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                  <Typography variant="h6" sx={{ fontWeight: 700 }}>My Payslips</Typography>
                  <Button size="small" onClick={() => navigate('/app/payroll')} sx={{ textTransform: 'none' }}>
                    View All
                  </Button>
                </Stack>
                <Paper sx={{ p: 2, bgcolor: 'grey.50', borderRadius: 2 }}>
                  <Typography sx={{ fontWeight: 600, mb: 0.5, fontSize: '0.85rem' }}>Salary Slips</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    Access your printable salary slips, earnings breakdown, and deductions.
                  </Typography>
                  <Button
                    variant="outlined"
                    size="small"
                    sx={{ mt: 1.5, borderRadius: 1.5 }}
                    onClick={() => navigate('/app/payroll')}
                  >
                    Open Payslips
                  </Button>
                </Paper>
              </CardContent>
            </Card>
          </Stack>
        </Grid>
      </Grid>

      {/* Recent Attendance Activity & Half-Day Tracking */}
      <Card sx={shellCardSx}>
        <CardContent sx={{ p: 0 }}>
          <Box sx={{ px: 4, pt: 3, pb: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Box>
              <Typography variant="h5" sx={{ fontWeight: 800 }}>Recent Attendance Activity</Typography>
              <Typography color="text.secondary">Latest attendance logs, half-day applications, and working duration</Typography>
            </Box>
            <Button
              variant="outlined"
              size="small"
              onClick={() => navigate('/app/attendance')}
              endIcon={<ArrowForward />}
              sx={{ borderRadius: 2 }}
            >
              Full Calendar
            </Button>
          </Box>
          <Divider />
          <Box sx={{ p: 3 }}>
            {recentAttendance.length > 0 ? (
              <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                <Table size="small">
                  <TableHead sx={{ bgcolor: 'grey.50' }}>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Date</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Punch In</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Punch Out</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Duration</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Notes / Deductions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {recentAttendance.map((rec) => {
                      const isHalfDay = rec.hl_applied || rec.status === 'half_day';
                      const durationStr = formatDuration(rec.total_hours, { punchIn: rec.punch_in_time, punchOut: rec.punch_out_time });
                      return (
                        <TableRow key={rec.id} sx={{ bgcolor: isHalfDay ? 'rgba(234, 88, 12, 0.04)' : rec.status === 'on_duty' ? 'rgba(37, 99, 235, 0.04)' : 'inherit' }}>
                          <TableCell sx={{ fontWeight: 600 }}>
                            {formatDateKey(rec.work_date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                          </TableCell>
                          <TableCell>
                            {rec.status === 'on_duty' ? (
                              <Chip
                                icon={<Work sx={{ fontSize: 14, color: '#ffffff !important' }} />}
                                label="On Duty"
                                size="small"
                                sx={{
                                  bgcolor: '#2563eb',
                                  color: '#ffffff',
                                  fontWeight: 800,
                                  fontSize: '0.72rem',
                                  height: 24,
                                }}
                              />
                            ) : isHalfDay ? (
                              <Chip
                                icon={<Schedule sx={{ fontSize: 14, color: '#ffffff !important' }} />}
                                label="Half Day Applied"
                                size="small"
                                sx={{
                                  bgcolor: '#ea580c',
                                  color: '#ffffff',
                                  fontWeight: 800,
                                  fontSize: '0.72rem',
                                  height: 24,
                                }}
                              />
                            ) : (
                              <Chip
                                label={rec.status ? String(rec.status).toUpperCase() : 'UNKNOWN'}
                                size="small"
                                color={
                                  rec.status === 'present' ? 'success' :
                                  rec.status === 'absent' ? 'error' :
                                  rec.status === 'on_leave' ? 'secondary' : 'default'
                                }
                                sx={{ fontWeight: 700, fontSize: '0.72rem', height: 24 }}
                              />
                            )}
                          </TableCell>
                          <TableCell>
                            {formatDisplayTime(rec.punch_in_time)}
                          </TableCell>
                          <TableCell>
                            {formatDisplayTime(rec.punch_out_time)}
                          </TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>
                            {durationStr}
                          </TableCell>
                          <TableCell>
                            {isHalfDay ? (
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                <WarningAmber sx={{ fontSize: 16, color: '#ea580c' }} />
                                <Typography variant="caption" sx={{ color: '#ea580c', fontWeight: 700 }}>
                                  {Number(rec.late_minutes) > 0 ? `Late punch (${rec.late_minutes}m) past threshold • ` : ''}
                                  0.5 day wage deduction applied in payroll
                                  {rec.early_punch_out_reason ? ` • Early reason: ${rec.early_punch_out_reason}` : ''}
                                </Typography>
                              </Box>
                            ) : rec.early_punch_out_reason ? (
                              <Typography variant="caption" color="warning.dark" fontWeight={600}>
                                Early punch-out: {rec.early_punch_out_reason}
                              </Typography>
                            ) : rec.notes ? (
                              <Typography variant="caption" color="text.secondary">{rec.notes}</Typography>
                            ) : (
                              <Typography variant="caption" color="text.secondary">—</Typography>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderRadius: 2 }}>
                <Typography color="text.secondary">No recent attendance activity recorded.</Typography>
              </Paper>
            )}
          </Box>
        </CardContent>
      </Card>

      {/* Early Punch-Out Reason Dialog */}
      <Dialog
        open={earlyReasonDialogOpen}
        onClose={() => !punchOutSubmitting && setEarlyReasonDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 700 }}>Early Punch-Out Reason Required</DialogTitle>
        <DialogContent dividers>
          <Alert severity="warning" sx={{ mb: 2 }}>
            You have worked{' '}
            <strong>
              {earlyPunchOutMeta.workedHours !== null ? `${Number(earlyPunchOutMeta.workedHours).toFixed(2)} hrs` : 'less than minimum'}
            </strong>
            , which is below your shift minimum of{' '}
            <strong>
              {earlyPunchOutMeta.minRequiredHours !== null ? `${Number(earlyPunchOutMeta.minRequiredHours).toFixed(2)} hrs` : 'required hours'}
            </strong>
            . Please enter a reason before punching out.
          </Alert>
          <TextField
            autoFocus
            fullWidth
            required
            multiline
            rows={3}
            label="Reason for Early Punch-Out"
            placeholder="e.g. Medical appointment, personal emergency, client visit..."
            value={earlyPunchOutReason}
            onChange={(e) => {
              setEarlyPunchOutReason(e.target.value);
              if (earlyPunchOutError) setEarlyPunchOutError('');
            }}
            error={Boolean(earlyPunchOutError)}
            helperText={earlyPunchOutError || 'Minimum 3 characters required. This will be visible to HR / Company Admin.'}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setEarlyReasonDialogOpen(false)} disabled={punchOutSubmitting}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleConfirmEarlyPunchOut}
            disabled={punchOutSubmitting || earlyPunchOutReason.trim().length < 3}
          >
            {punchOutSubmitting ? 'Punching Out...' : 'Submit Reason & Punch Out'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

