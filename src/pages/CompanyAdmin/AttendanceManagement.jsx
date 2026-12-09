import { useEffect, useMemo, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  Step,
  StepLabel,
  Stepper,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Download,
  ExpandMore,
  Search,
  Visibility,
  Today,
  DateRange,
  CheckCircle,
  Cancel,
  AccessTime,
  Schedule,
  AlarmOn,
  EventBusy,
  Work,
  WarningAmber,
} from '@mui/icons-material';
import { apiRequest } from '../../lib/api';
import { exportRowsToCsv } from '../../utils/fileExports';
import NetworkPolicyManager from '../app/NetworkPolicyManager';
import { useAuth } from '../../context/AuthContext';
import { formatDuration } from '../../utils/durationFormatter';
import { formatDateKey, formatDisplayTime, toDateKey } from '../../utils/dateUtils';

export default function AttendanceManagement() {
  const { user } = useAuth();
  const canManageNetworkPolicies = user?.role === 'company_admin' || user?.role === 'super_admin';

  const [activeTab, setActiveTab] = useState(0); // 0 = Day-wise Grouped, 1 = Flat Records
  const [groupedDays, setGroupedDays] = useState([]);
  const [groupedLoading, setGroupedLoading] = useState(false);
  const [records, setRecords] = useState([]);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [summary, setSummary] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [recordStep, setRecordStep] = useState(0);

  const [earlyReleaseOpen, setEarlyReleaseOpen] = useState(false);
  const [earlyReleasesList, setEarlyReleasesList] = useState([]);
  const [earlyReleaseForm, setEarlyReleaseForm] = useState({
    release_date: new Date().toISOString().split('T')[0],
    reason: '',
  });

  const [filters, setFilters] = useState({
    start_date: new Date(new Date().setDate(1)).toISOString().split('T')[0],
    end_date: new Date().toISOString().split('T')[0],
    employee_id: '',
    status: '',
    search: '',
    active_only: true,
  });
  const [message, setMessage] = useState({ type: '', text: '' });

  const loadData = async () => {
    try {
      const params = new URLSearchParams();
      if (filters.start_date) params.append('start_date', filters.start_date);
      if (filters.end_date) params.append('end_date', filters.end_date);
      if (filters.employee_id) params.append('employee_id', filters.employee_id);
      if (filters.status) params.append('status', filters.status);
      if (filters.search) params.append('search', filters.search);
      params.append('active_only', filters.active_only ? 'true' : 'false');

      setGroupedLoading(true);
      setRecordsLoading(true);

      const empUrl = filters.active_only ? '/employees?active_only=true' : '/employees';
      const [groupedData, recordsData, summaryData, employeesData] = await Promise.all([
        apiRequest(`/attendance/daily-grouped?${params.toString()}`).catch(() => ({ dates: [] })),
        apiRequest(`/attendance/records?${params.toString()}`).catch(() => []),
        apiRequest(`/attendance/summary?${params.toString()}`).catch(() => null),
        apiRequest(empUrl).catch(() => []),
      ]);

      const visibleEmployees = filters.active_only
        ? (employeesData || []).filter((e) => e.status === 'active' && e.is_active !== false)
        : (employeesData || []);

      if (filters.employee_id && !visibleEmployees.some((e) => String(e.id) === String(filters.employee_id))) {
        setFilters((prev) => ({ ...prev, employee_id: '' }));
      }

      setGroupedDays(groupedData?.dates || []);
      setRecords(recordsData || []);
      setSummary(summaryData);
      setEmployees(visibleEmployees);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    } finally {
      setGroupedLoading(false);
      setRecordsLoading(false);
    }
  };

  const loadEarlyReleases = async () => {
    try {
      const data = await apiRequest('/attendance/early-releases');
      setEarlyReleasesList(data || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadData();
    loadEarlyReleases();
  }, [filters.start_date, filters.end_date, filters.employee_id, filters.status, filters.active_only]);

  const handleDeclareEarlyRelease = async () => {
    if (!earlyReleaseForm.release_date) {
      setMessage({ type: 'error', text: 'Please select a date for early release.' });
      return;
    }
    try {
      const res = await apiRequest('/attendance/early-releases', {
        method: 'POST',
        body: earlyReleaseForm,
      });
      setMessage({ type: 'success', text: res.message || 'Early release approved successfully.' });
      setEarlyReleaseOpen(false);
      loadEarlyReleases();
      loadData();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const todayKey = toDateKey(new Date());
  const todayEarlyRelease = earlyReleasesList.find((er) => toDateKey(er.release_date) === todayKey);

  const handleRevokeEarlyRelease = async (date) => {
    try {
      const dateKey = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
        ? date.trim()
        : toDateKey(date);
      const res = await apiRequest(`/attendance/early-releases/${dateKey}`, {
        method: 'DELETE',
      });
      setMessage({ type: 'success', text: res.message || 'Early release revoked.' });
      loadEarlyReleases();
      loadData();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const handleToggleRecordEarlyRelease = async (record) => {
    try {
      const res = await apiRequest(`/attendance/records/${record.id}/early-release`, {
        method: 'PUT',
        body: { is_early_release: !record.is_early_release },
      });
      setMessage({ type: 'success', text: res.message || 'Record early release updated.' });
      loadData();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const applyQuickRange = (range) => {
    const today = new Date();
    const fmt = (d) => d.toISOString().split('T')[0];
    let start = '', end = fmt(today);

    if (range === 'today') {
      start = fmt(today);
    } else if (range === 'week') {
      const d = new Date(today);
      d.setDate(d.getDate() - 6);
      start = fmt(d);
    } else if (range === 'month') {
      start = fmt(new Date(today.getFullYear(), today.getMonth(), 1));
    } else if (range === 'last_month') {
      start = fmt(new Date(today.getFullYear(), today.getMonth() - 1, 1));
      end = fmt(new Date(today.getFullYear(), today.getMonth(), 0));
    }

    setFilters((prev) => ({ ...prev, start_date: start, end_date: end }));
  };

  const summaryCards = useMemo(
    () => [
      { label: 'Eligible', value: summary?.eligible_count || summary?.total_eligible || 0, color: '#0F172A' },
      { label: 'Present', value: summary?.present_count || 0, color: '#15803D' },
      { label: 'Absent', value: summary?.absent_count || 0, color: '#DC2626' },
      { label: 'Late', value: summary?.late_count || 0, color: '#C2410C' },
      { label: 'Half Day', value: summary?.half_day_count || 0, color: '#EA580C' },
      { label: 'Leave', value: summary?.leave_count || 0, color: '#D97706' },
      { label: 'On Duty', value: summary?.od_count || summary?.on_duty_count || 0, color: '#2563EB' },
      { label: 'Missing Punch', value: summary?.missing_punch_count || 0, color: '#7C3AED' },
      { label: 'Not Marked', value: summary?.not_marked_count || 0, color: '#64748B' },
      { label: 'Attendance Rate', value: `${summary?.attendance_percentage ?? 0}%`, color: '#4F46E5' },
    ],
    [summary],
  );

  const absentEmployeesList = useMemo(() => {
    const list = [];
    (groupedDays || []).forEach(day => {
      (day.employees || []).forEach(emp => {
        const s = String(emp.status || '').toLowerCase();
        if (s === 'absent' || s === 'not_marked') {
          list.push({ ...emp, day_date: day.date, day_name: day.day_name });
        }
      });
    });
    return list;
  }, [groupedDays]);

  const recordSteps = ['Attendance Snapshot', 'Punch Timeline', 'Work Summary'];

  const closeRecordDialog = () => {
    setSelectedRecord(null);
    setRecordStep(0);
  };

  const getStepContent = (step, record) => {
    if (!record) return null;
    if (step === 0) {
      return (
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Employee</Typography>
          <Typography fontWeight={600}>
            {record.first_name} {record.last_name} ({record.employee_code || record.employee_id})
          </Typography>
          <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>Date</Typography>
          <Typography>{formatDateKey(record.work_date, { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' })}</Typography>
          <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>Status</Typography>
          <Chip
            label={record.status === 'on_duty' ? 'ON DUTY' : record.hl_applied ? 'HALF DAY (HL APPLIED)' : String(record.status).toUpperCase()}
            size="small"
            color={
              record.status === 'on_duty' ? 'primary' :
              record.hl_applied ? 'warning' :
              record.status === 'present' ? 'success' :
              record.status === 'absent' ? 'error' :
              record.status === 'half_day' ? 'info' :
              record.status === 'on_leave' ? 'warning' : 'default'
            }
            sx={record.status === 'on_duty' ? { fontWeight: 700, bgcolor: '#2563eb', color: '#fff' } : {}}
          />
          {record.hl_applied && (
            <Typography variant="caption" sx={{ color: '#ea580c', fontWeight: 600, display: 'block', mt: 0.5 }}>
              HL applied due to late punch past threshold
            </Typography>
          )}
          {record.early_punch_out_reason && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              <strong>Early Punch-Out Reason:</strong> {record.early_punch_out_reason}
            </Alert>
          )}
        </Box>
      );
    }
    if (step === 1) {
      return (
        <Grid container spacing={2}>
          <Grid size={{ xs: 12, sm: 6 }}>
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle2" color="text.secondary">Punch In</Typography>
              <Typography fontWeight={600}>
                {formatDisplayTime(record.punch_in_time)}
              </Typography>
            </Paper>
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle2" color="text.secondary">Punch Out</Typography>
              <Typography fontWeight={600}>
                {formatDisplayTime(record.punch_out_time)}
              </Typography>
            </Paper>
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle2" color="text.secondary">Total Hours</Typography>
              <Typography fontWeight={600}>
                {formatDuration(record.total_hours, { punchIn: record.punch_in_time, punchOut: record.punch_out_time })}
              </Typography>
            </Paper>
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle2" color="text.secondary">Late Minutes</Typography>
              <Typography fontWeight={600} color={Number(record.late_minutes) > 0 ? 'error.main' : 'text.primary'}>
                {record.late_minutes || 0} min
              </Typography>
            </Paper>
          </Grid>
          {record.early_punch_out_reason && (
            <Grid size={{ xs: 12 }}>
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, bgcolor: '#fffbeb', borderColor: '#fde68a' }}>
                <Typography variant="subtitle2" color="warning.dark">Early Punch-Out Reason</Typography>
                <Typography fontWeight={500}>{record.early_punch_out_reason}</Typography>
              </Paper>
            </Grid>
          )}
        </Grid>
      );
    }
    return (
      <Box>
        <Typography variant="subtitle2">Compliance & Work Ratio</Typography>
        <Typography sx={{ mt: 1 }}>
          Logged Hours: {formatDuration(record.total_hours, { punchIn: record.punch_in_time, punchOut: record.punch_out_time })}
        </Typography>
        <Typography sx={{ mt: 1 }}>
          Punch Status: {record.punch_in_time && record.punch_out_time ? 'Complete' : record.punch_in_time ? 'Punched In (Active)' : 'Missing Punch'}
        </Typography>
        <Typography sx={{ mt: 1 }}>
          Workday Ratio (9 hrs base): {record.total_hours ? `${Math.min((record.total_hours / 9) * 100, 100).toFixed(0)}%` : '0%'}
        </Typography>
      </Box>
    );
  };

  const handleNext = () => setRecordStep((prev) => Math.min(prev + 1, recordSteps.length - 1));
  const handleBack = () => setRecordStep((prev) => Math.max(prev - 1, 0));

  const handleExport = () => {
    exportRowsToCsv(
      records,
      [
        { label: 'Employee Code', value: 'employee_code' },
        { label: 'Employee Name', value: (row) => `${row.first_name || ''} ${row.last_name || ''}`.trim() },
        { label: 'Date', value: (row) => new Date(row.work_date).toLocaleDateString('en-IN') },
        { label: 'Punch In', value: (row) => (row.punch_in_time ? new Date(row.punch_in_time).toLocaleTimeString('en-IN') : '—') },
        { label: 'Punch Out', value: (row) => (row.punch_out_time ? new Date(row.punch_out_time).toLocaleTimeString('en-IN') : '—') },
        { label: 'Hours', value: (row) => formatDuration(row.total_hours, { punchIn: row.punch_in_time, punchOut: row.punch_out_time }) },
        { label: 'Late Minutes', value: 'late_minutes' },
        { label: 'Status', value: 'status' },
        { label: 'Early Punch-Out Reason', value: 'early_punch_out_reason' },
      ],
      `attendance-report-${filters.start_date || 'all'}-${filters.end_date || 'all'}.csv`,
    );
    setMessage({ type: 'success', text: 'Attendance report exported successfully.' });
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      {/* Header */}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', lg: 'row' }, justifyContent: 'space-between', alignItems: { lg: 'center' }, gap: 2, mb: 3 }}>
        <Box sx={{ minWidth: 0, flex: '1 1 auto' }}>
          <Typography variant="h4" fontWeight={800}>Attendance Management</Typography>
          <Typography color="text.secondary">
            Daily reconciled attendance tracking with date-wise grouping and employee lifecycle audit.
          </Typography>
        </Box>
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          flexWrap={{ xs: 'wrap', md: 'nowrap' }}
          useFlexGap
          sx={{ flexShrink: 0, alignSelf: { xs: 'flex-start', lg: 'center' } }}
        >
          {todayEarlyRelease && (
            <Button
              size="small"
              variant="outlined"
              color="error"
              startIcon={<Cancel />}
              onClick={() => handleRevokeEarlyRelease(todayEarlyRelease.release_date)}
              sx={{ fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              Revoke Early Release
            </Button>
          )}
          <Button
            size="small"
            variant="outlined"
            color="warning"
            startIcon={<AlarmOn />}
            onClick={() => setEarlyReleaseOpen(true)}
            sx={{ fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            Early Release{earlyReleasesList.length > 0 ? ` (${earlyReleasesList.length})` : ''}
          </Button>
          <Button
            size="small"
            variant="contained"
            color="primary"
            startIcon={<Download />}
            onClick={handleExport}
            sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            Export Report
          </Button>
        </Stack>
      </Box>

      <Snackbar
        open={Boolean(message.text)}
        autoHideDuration={6000}
        onClose={() => setMessage({ type: '', text: '' })}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        sx={{ zIndex: 9999 }}
      >
        <Alert severity={message.type || 'info'} variant="filled" sx={{ width: '100%', borderRadius: 2, boxShadow: 3 }}>
          {message.text}
        </Alert>
      </Snackbar>

      {/* Summary KPI Cards */}
      <Grid container spacing={1.5} columns={{ xs: 2, sm: 4, md: 5, lg: 10 }} sx={{ mb: 3 }}>
        {summaryCards.map((card) => (
          <Grid item xs={1} key={card.label}>
            <Card sx={{ borderRadius: 3, border: '1px solid #E2E8F0', boxShadow: '0 2px 4px rgba(0,0,0,0.02)', height: '100%' }}>
              <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                  {card.label}
                </Typography>
                <Typography variant="h5" fontWeight={800} sx={{ color: card.color, mt: 0.5 }}>
                  {card.value}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      {/* Office Wi-Fi Punch Security (if allowed) */}
      {canManageNetworkPolicies && (
        <Card sx={{ mb: 3, borderRadius: 3, border: '1px solid #E2E8F0' }}>
          <CardContent>
            <Typography variant="h6" fontWeight={700} sx={{ mb: 0.5 }}>
              Office Wi-Fi Punch Security
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Employees can punch in only from office Wi-Fi networks configured here.
            </Typography>
            <NetworkPolicyManager />
          </CardContent>
        </Card>
      )}

      {/* Filters Bar */}
      <Card sx={{ mb: 3, borderRadius: 3, border: '1px solid #E2E8F0' }}>
        <CardContent sx={{ p: 2.5 }}>
          {/* Quick Date Presets & Active Employees Filter */}
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            justifyContent="space-between"
            alignItems={{ sm: 'center' }}
            sx={{ mb: 2 }}
          >
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip label="Today" size="small" variant="outlined" onClick={() => applyQuickRange('today')} sx={{ cursor: 'pointer' }} />
              <Chip label="This Week" size="small" variant="outlined" onClick={() => applyQuickRange('week')} sx={{ cursor: 'pointer' }} />
              <Chip label="This Month" size="small" variant="outlined" onClick={() => applyQuickRange('month')} sx={{ cursor: 'pointer' }} />
              <Chip label="Last Month" size="small" variant="outlined" onClick={() => applyQuickRange('last_month')} sx={{ cursor: 'pointer' }} />
            </Stack>

            <FormControlLabel
              control={
                <Switch
                  size="small"
                  color="success"
                  checked={filters.active_only}
                  onChange={(e) => setFilters((prev) => ({ ...prev, active_only: e.target.checked }))}
                />
              }
              label={
                <Typography variant="body2" fontWeight={600} color={filters.active_only ? 'success.dark' : 'text.secondary'}>
                  Active Employees Only
                </Typography>
              }
              sx={{ m: 0 }}
            />
          </Stack>

          <Grid container spacing={2} alignItems="center">
            <Grid size={{ xs: 12, sm: 6, md: 2.5 }}>
              <TextField
                fullWidth
                size="small"
                label="Start Date"
                type="date"
                value={filters.start_date}
                onChange={(e) => setFilters({ ...filters, start_date: e.target.value })}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2.5 }}>
              <TextField
                fullWidth
                size="small"
                label="End Date"
                type="date"
                value={filters.end_date}
                onChange={(e) => setFilters({ ...filters, end_date: e.target.value })}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <TextField
                fullWidth
                size="small"
                select
                label="Employee"
                value={filters.employee_id}
                onChange={(e) => setFilters({ ...filters, employee_id: e.target.value })}
              >
                <MenuItem value="">All Employees</MenuItem>
                {employees.map((employee) => (
                  <MenuItem key={employee.id} value={employee.id}>
                    {employee.first_name} {employee.last_name} ({employee.employee_code || `EMP-${employee.id}`})
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <TextField
                fullWidth
                size="small"
                select
                label="Status"
                value={filters.status}
                onChange={(e) => setFilters({ ...filters, status: e.target.value })}
              >
                <MenuItem value="">All Statuses</MenuItem>
                <MenuItem value="present">Present</MenuItem>
                <MenuItem value="absent">Absent</MenuItem>
                <MenuItem value="not_marked">Not Marked</MenuItem>
                <MenuItem value="half_day">Half Day</MenuItem>
                <MenuItem value="on_leave">On Leave</MenuItem>
                <MenuItem value="on_duty">On Duty</MenuItem>
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <TextField
                fullWidth
                size="small"
                label="Search"
                placeholder="Name or Code"
                value={filters.search}
                onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && loadData()}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton size="small" onClick={loadData}>
                        <Search fontSize="small" />
                      </IconButton>
                    </InputAdornment>
                  ),
                }}
              />
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* View Switcher Tabs */}
      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }}>
        <Tabs value={activeTab} onChange={(_e, val) => setActiveTab(val)}>
          <Tab label={`Date-wise Grouping (${groupedDays.length} days)`} />
          <Tab label={`All Flat Records (${records.length} entries)`} />
          <Tab label={`Absent & Unmarked (${absentEmployeesList.length} records)`} />
        </Tabs>
      </Box>

      {/* TAB 0: DAY-WISE GROUPED VIEW */}
      {activeTab === 0 && (
        <Box>
          {groupedLoading && (
            <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
              Loading date-wise attendance...
            </Typography>
          )}

          {!groupedLoading && groupedDays.length === 0 && (
            <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderRadius: 3 }}>
              <Typography color="text.secondary">No attendance records found for the selected period.</Typography>
            </Paper>
          )}

          {!groupedLoading && groupedDays.map((dayGroup, idx) => {
            const counts = dayGroup.counts || {};
            return (
              <Accordion
                key={dayGroup.date}
                defaultExpanded={idx === 0 || dayGroup.is_today}
                sx={{
                  mb: 1.5,
                  borderRadius: '12px !important',
                  border: '1px solid #E2E8F0',
                  boxShadow: 'none',
                  '&:before': { display: 'none' },
                  overflow: 'hidden',
                }}
              >
                <AccordionSummary
                  expandIcon={<ExpandMore />}
                  sx={{
                    bgcolor: dayGroup.is_today ? '#F0FDF4' : '#F8FAFC',
                    borderBottom: '1px solid #E2E8F0',
                    px: 2.5,
                    py: 1,
                  }}
                >
                  <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ width: '100%', pr: 1 }}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <Typography variant="subtitle1" fontWeight={700}>
                        {formatDateKey(dayGroup.date, {
                          weekday: 'short',
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                        })}
                      </Typography>
                      {dayGroup.is_today && (
                        <Chip label="Today" color="success" size="small" sx={{ fontWeight: 700, height: 22 }} />
                      )}
                      {earlyReleasesList.some((er) => toDateKey(er.release_date) === dayGroup.date) && (
                        <Tooltip title="Click × to revoke Early Release for this date">
                          <Chip
                            icon={<AlarmOn fontSize="small" />}
                            label="Early Release Day"
                            color="warning"
                            size="small"
                            onDelete={(e) => {
                              e.stopPropagation();
                              handleRevokeEarlyRelease(dayGroup.date);
                            }}
                            sx={{ fontWeight: 700, height: 22 }}
                          />
                        </Tooltip>
                      )}
                    </Stack>

                    {/* Summary Counts Bar for that Date */}
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
                      <Chip
                        icon={<CheckCircle fontSize="small" />}
                        label={`Present: ${counts.present || 0}`}
                        size="small"
                        color="success"
                        variant="outlined"
                        sx={{ fontWeight: 600 }}
                      />
                      <Chip
                        icon={<Cancel fontSize="small" />}
                        label={`Absent: ${counts.absent || 0}`}
                        size="small"
                        color="error"
                        variant="outlined"
                        sx={{ fontWeight: 600 }}
                      />
                      <Chip
                        icon={<AccessTime fontSize="small" />}
                        label={`Late: ${counts.late || 0}`}
                        size="small"
                        color="warning"
                        variant="outlined"
                        sx={{ fontWeight: 600 }}
                      />
                      {counts.half_day > 0 && (
                        <Chip
                          icon={<Schedule fontSize="small" />}
                          label={`Half Day: ${counts.half_day}`}
                          size="small"
                          color="info"
                          variant="outlined"
                          sx={{ fontWeight: 600 }}
                        />
                      )}
                      {counts.on_duty > 0 && (
                        <Chip
                          icon={<Work fontSize="small" />}
                          label={`On Duty: ${counts.on_duty}`}
                          size="small"
                          color="primary"
                          variant="outlined"
                          sx={{ fontWeight: 600 }}
                        />
                      )}
                      {counts.on_leave > 0 && (
                        <Chip
                          icon={<EventBusy fontSize="small" />}
                          label={`Leave: ${counts.on_leave}`}
                          size="small"
                          color="secondary"
                          variant="outlined"
                          sx={{ fontWeight: 600 }}
                        />
                      )}
                      {counts.missing_punch > 0 && (
                        <Chip
                          icon={<WarningAmber fontSize="small" />}
                          label={`Missing: ${counts.missing_punch}`}
                          size="small"
                          color="error"
                          variant="outlined"
                          sx={{ fontWeight: 600 }}
                        />
                      )}
                      <Chip
                        label={`Attendance: ${counts.attendance_percentage ?? 0}%`}
                        size="small"
                        color="primary"
                        sx={{ fontWeight: 700 }}
                      />
                      <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                        ({dayGroup.records?.length || 0} employees)
                      </Typography>
                    </Stack>
                  </Stack>
                </AccordionSummary>

                <AccordionDetails sx={{ p: 0 }}>
                  <TableContainer>
                    <Table size="small">
                      <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Employee</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Department / Role</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Punch In</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Punch Out</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Hours</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Late (min)</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Status</TableCell>
                          <TableCell align="center" sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Action</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {dayGroup.records?.map((record) => (
                          <TableRow key={record.id} hover>
                            <TableCell sx={{ fontWeight: 600 }}>
                              {record.first_name} {record.last_name}
                              <Typography variant="caption" display="block" color="text.secondary">
                                {record.employee_code || `EMP-${record.employee_id}`}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Typography variant="body2">{record.department_name || 'General'}</Typography>
                              <Typography variant="caption" color="text.secondary">{record.designation_name || 'Staff'}</Typography>
                            </TableCell>
                            <TableCell>{formatDisplayTime(record.punch_in_time)}</TableCell>
                            <TableCell>
                              {record.punch_out_time
                                ? formatDisplayTime(record.punch_out_time)
                                : record.is_early_release
                                  ? <Typography variant="caption" color="success.dark" fontWeight={700}>Not Required (ER)</Typography>
                                  : '—'}
                              {record.early_punch_out_reason && (
                                <Tooltip title={record.early_punch_out_reason}>
                                  <Typography
                                    variant="caption"
                                    display="block"
                                    color="warning.dark"
                                    sx={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}
                                  >
                                    Reason: {record.early_punch_out_reason}
                                  </Typography>
                                </Tooltip>
                              )}
                            </TableCell>
                            <TableCell>
                              {formatDuration(record.total_hours, { punchIn: record.punch_in_time, punchOut: record.punch_out_time })}
                            </TableCell>
                            <TableCell sx={{ color: Number(record.late_minutes) > 0 ? 'error.main' : 'inherit' }}>
                              {record.late_minutes || 0}
                            </TableCell>
                            <TableCell>
                              <Chip
                                label={
                                  record.status === 'on_duty' ? 'ON DUTY' :
                                  record.status === 'not_marked' ? 'NOT MARKED' :
                                  record.hl_applied ? 'HALF DAY (HL)' :
                                  (record.status ? String(record.status).toUpperCase() : 'UNKNOWN')
                                }
                                size="small"
                                color={
                                  record.status === 'on_duty' ? 'primary' :
                                  record.hl_applied ? 'warning' :
                                  record.status === 'present' ? 'success' :
                                  record.status === 'absent' ? 'error' :
                                  record.status === 'half_day' ? 'info' :
                                  record.status === 'on_leave' ? 'warning' : 'default'
                                }
                                sx={
                                  record.status === 'on_duty' ? { fontWeight: 700, bgcolor: '#2563eb', color: '#fff' } :
                                  record.status === 'not_marked' ? { fontWeight: 700, bgcolor: '#e2e8f0', color: '#475569' } :
                                  record.hl_applied ? { fontWeight: 700, bgcolor: '#ea580c', color: '#fff' } : {}
                                }
                              />
                              {record.is_early_release && (
                                <Chip
                                  icon={<AlarmOn sx={{ fontSize: '12px !important' }} />}
                                  label="EARLY RELEASE"
                                  size="small"
                                  color="warning"
                                  variant="outlined"
                                  sx={{ fontWeight: 700, fontSize: '0.65rem', height: 20, mt: 0.5, display: 'flex' }}
                                />
                              )}
                            </TableCell>
                            <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                              <Stack direction="row" spacing={0.5} justifyContent="center" alignItems="center" flexWrap="nowrap">
                                <Button
                                  size="small"
                                  startIcon={<Visibility />}
                                  onClick={() => { setSelectedRecord(record); setRecordStep(0); }}
                                >
                                  View
                                </Button>
                                <Tooltip title={record.is_early_release ? 'Revoke early release status' : 'Waive half-day / grant early release full day'}>
                                  <Button
                                    size="small"
                                    variant="outlined"
                                    color={record.is_early_release ? 'secondary' : 'warning'}
                                    onClick={() => handleToggleRecordEarlyRelease(record)}
                                    sx={{ minWidth: 0, px: 1, fontSize: '0.68rem', py: 0.25 }}
                                  >
                                    {record.is_early_release ? 'Revoke ER' : 'Grant ER'}
                                  </Button>
                                </Tooltip>
                              </Stack>
                            </TableCell>
                          </TableRow>
                        ))}
                        {(!dayGroup.records || dayGroup.records.length === 0) && (
                          <TableRow>
                            <TableCell colSpan={8} align="center" sx={{ py: 2 }}>
                              <Typography variant="caption" color="text.secondary">No records logged for this date.</Typography>
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </AccordionDetails>
              </Accordion>
            );
          })}
        </Box>
      )}

      {/* TAB 1: ALL FLAT RECORDS VIEW */}
      {activeTab === 1 && (
        <Card sx={{ borderRadius: 3, border: '1px solid #E2E8F0' }}>
          <CardContent sx={{ p: 0 }}>
            <TableContainer>
              <Table size="small">
                <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Employee</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Date</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Punch In</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Punch Out</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Hours</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Late (min)</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700 }}>Action</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {records.map((record) => (
                    <TableRow key={record.id} hover>
                      <TableCell sx={{ fontWeight: 600 }}>
                        {record.first_name} {record.last_name}
                        <Typography variant="caption" display="block" color="text.secondary">
                          {record.employee_code || `EMP-${record.employee_id}`}
                        </Typography>
                      </TableCell>
                      <TableCell>{formatDateKey(record.work_date, { day: '2-digit', month: 'short', year: 'numeric' })}</TableCell>
                      <TableCell>{formatDisplayTime(record.punch_in_time)}</TableCell>
                      <TableCell>
                        {record.punch_out_time
                          ? formatDisplayTime(record.punch_out_time)
                          : record.is_early_release
                            ? <Typography variant="caption" color="success.dark" fontWeight={700}>Not Required (ER)</Typography>
                            : '—'}
                        {record.early_punch_out_reason && (
                          <Tooltip title={record.early_punch_out_reason}>
                            <Typography
                              variant="caption"
                              display="block"
                              color="warning.dark"
                              sx={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}
                            >
                              Reason: {record.early_punch_out_reason}
                            </Typography>
                          </Tooltip>
                        )}
                      </TableCell>
                      <TableCell>
                        {formatDuration(record.total_hours, { punchIn: record.punch_in_time, punchOut: record.punch_out_time })}
                      </TableCell>
                      <TableCell sx={{ color: Number(record.late_minutes) > 0 ? 'error.main' : 'inherit' }}>
                        {record.late_minutes || 0}
                      </TableCell>
                      <TableCell>
                        <Chip
                          label={record.status === 'on_duty' ? 'ON DUTY' : record.hl_applied ? 'HALF DAY (HL)' : (record.status ? String(record.status).toUpperCase() : 'UNKNOWN')}
                          size="small"
                          color={
                            record.status === 'on_duty' ? 'primary' :
                            record.hl_applied ? 'warning' :
                            record.status === 'present' ? 'success' :
                            record.status === 'absent' ? 'error' :
                            record.status === 'half_day' ? 'info' :
                            record.status === 'on_leave' ? 'warning' : 'default'
                          }
                          sx={
                            record.status === 'on_duty' ? { fontWeight: 700, bgcolor: '#2563eb', color: '#fff' } :
                            record.hl_applied ? { fontWeight: 700, bgcolor: '#ea580c', color: '#fff' } : {}
                          }
                        />
                        {record.is_early_release && (
                          <Chip
                            icon={<AlarmOn sx={{ fontSize: '12px !important' }} />}
                            label="EARLY RELEASE"
                            size="small"
                            color="warning"
                            variant="outlined"
                            sx={{ fontWeight: 700, fontSize: '0.65rem', height: 20, mt: 0.5, display: 'flex' }}
                          />
                        )}
                      </TableCell>
                      <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                        <Stack direction="row" spacing={0.5} justifyContent="center" alignItems="center" flexWrap="nowrap">
                          <Button
                            size="small"
                            startIcon={<Visibility />}
                            onClick={() => { setSelectedRecord(record); setRecordStep(0); }}
                          >
                            View
                          </Button>
                          <Tooltip title={record.is_early_release ? 'Revoke early release status' : 'Waive half-day / grant early release full day'}>
                            <Button
                              size="small"
                              variant="outlined"
                              color={record.is_early_release ? 'secondary' : 'warning'}
                              onClick={() => handleToggleRecordEarlyRelease(record)}
                              sx={{ minWidth: 0, px: 1, fontSize: '0.68rem', py: 0.25 }}
                            >
                              {record.is_early_release ? 'Revoke ER' : 'Grant ER'}
                            </Button>
                          </Tooltip>
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ))}
                  {records.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={8} align="center" sx={{ py: 3 }}>
                        <Typography variant="body2" color="text.secondary">
                          {recordsLoading ? 'Loading records…' : 'No records found for current filters.'}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>
      )}

      {/* TAB 2: ABSENT & UNMARKED EMPLOYEES */}
      {activeTab === 2 && (
        <Card sx={{ borderRadius: 3, border: '1px solid #E2E8F0', overflow: 'hidden' }}>
          <Box sx={{ p: 2.5, bgcolor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
            <Box>
              <Typography variant="h6" fontWeight={700}>
                Absent & Unmarked Employees ({absentEmployeesList.length})
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Eligible employees who have not marked attendance or are recorded absent for the selected period
              </Typography>
            </Box>
          </Box>
          <CardContent sx={{ p: 0 }}>
            <TableContainer>
              <Table size="small">
                <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Date</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Employee</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Department & Role</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Shift</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Reason / Remarks</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {absentEmployeesList.map((emp, idx) => (
                    <TableRow key={emp.id || `${emp.employee_id}_${emp.day_date || emp.work_date}_${idx}`} hover>
                      <TableCell sx={{ fontWeight: 600 }}>
                        {formatDateKey(emp.day_date || emp.work_date, { weekday: 'short', month: 'short', day: 'numeric' })}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600 }}>
                        {emp.first_name} {emp.last_name}
                        <Typography variant="caption" display="block" color="text.secondary">
                          {emp.employee_code || `EMP-${emp.employee_id}`}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{emp.department_name || 'General'}</Typography>
                        <Typography variant="caption" color="text.secondary">{emp.designation_name || 'Staff'}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={500}>{emp.shift_name || 'General Shift'}</Typography>
                        {emp.shift_start && emp.shift_end && (
                          <Typography variant="caption" color="text.secondary">
                            {formatDisplayTime(emp.shift_start)} – {formatDisplayTime(emp.shift_end)}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <Chip
                          label={emp.status === 'not_marked' ? 'NOT MARKED' : 'ABSENT'}
                          size="small"
                          color={emp.status === 'not_marked' ? 'default' : 'error'}
                          sx={{
                            fontWeight: 700,
                            ...(emp.status === 'not_marked' ? { bgcolor: '#e2e8f0', color: '#475569' } : {})
                          }}
                        />
                      </TableCell>
                      <TableCell>
                        <Typography variant="caption" color="text.secondary">
                          {emp.notes || (emp.status === 'not_marked' ? 'Pending Punch / Not Marked' : 'Absent (No Punch)')}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                  {absentEmployeesList.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} align="center" sx={{ py: 4 }}>
                        <CheckCircle sx={{ color: '#15803d', fontSize: 36, mb: 1, display: 'block', mx: 'auto' }} />
                        <Typography variant="body2" fontWeight={600} color="text.secondary">
                          No absent or unmarked employees found for the selected period.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>
      )}

      {/* Stepper Detail Dialog */}
      <Dialog open={Boolean(selectedRecord)} onClose={closeRecordDialog} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>Attendance Record Details</DialogTitle>
        <DialogContent>
          <Stepper activeStep={recordStep} alternativeLabel sx={{ my: 2 }}>
            {recordSteps.map((label) => (
              <Step key={label}>
                <StepLabel>{label}</StepLabel>
              </Step>
            ))}
          </Stepper>
          {getStepContent(recordStep, selectedRecord)}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={closeRecordDialog}>Close</Button>
          <Box sx={{ flexGrow: 1 }} />
          <Button onClick={handleBack} disabled={recordStep === 0}>Back</Button>
          <Button onClick={handleNext} disabled={recordStep === recordSteps.length - 1}>Next</Button>
        </DialogActions>
      </Dialog>

      {/* Early Release Management Dialog */}
      <Dialog
        open={earlyReleaseOpen}
        onClose={() => setEarlyReleaseOpen(false)}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1 }}>
          <AlarmOn color="warning" />
          Company Early Release Management
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
            Declare company-wide early release for a specific date (e.g. festivals, severe weather, or company events).
            When early release is declared, employees punching out early will <strong>NOT</strong> be penalized with a half-day or absent status — they will be marked as full-day <strong>Present</strong> with an Early Release tag.
          </Typography>

          <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 2, bgcolor: '#FFFDF5', borderColor: '#FDE68A' }}>
            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1.5, color: '#92400E' }}>
              Declare Early Release for a Date
            </Typography>
            <Grid container spacing={2} alignItems="center">
              <Grid size={{ xs: 12, sm: 4 }}>
                <TextField
                  fullWidth
                  size="small"
                  label="Release Date"
                  type="date"
                  value={earlyReleaseForm.release_date}
                  onChange={(e) => setEarlyReleaseForm({ ...earlyReleaseForm, release_date: e.target.value })}
                  slotProps={{ inputLabel: { shrink: true } }}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 5 }}>
                <TextField
                  fullWidth
                  size="small"
                  label="Reason / Occasion"
                  placeholder="e.g. Festival Eve, Heavy Rain, Early Dismissal"
                  value={earlyReleaseForm.reason}
                  onChange={(e) => setEarlyReleaseForm({ ...earlyReleaseForm, reason: e.target.value })}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 3 }}>
                <Button
                  fullWidth
                  variant="contained"
                  color="warning"
                  onClick={handleDeclareEarlyRelease}
                  sx={{ height: 40, fontWeight: 700 }}
                >
                  Declare Release
                </Button>
              </Grid>
            </Grid>
          </Paper>

          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
            Configured Early Release Dates ({earlyReleasesList.length})
          </Typography>
          <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
            <Table size="small">
              <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Date</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Reason</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Declared At</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {earlyReleasesList.map((er) => (
                  <TableRow key={er.id || er.release_date} hover>
                    <TableCell sx={{ fontWeight: 700 }}>
                      {formatDateKey(er.release_date, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })}
                    </TableCell>
                    <TableCell>{er.reason || 'Early Release'}</TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontSize: '0.8rem' }}>
                      {er.created_at ? new Date(er.created_at).toLocaleDateString() : '—'}
                    </TableCell>
                    <TableCell align="right">
                      <Button
                        size="small"
                        color="error"
                        variant="outlined"
                        onClick={() => handleRevokeEarlyRelease(er.release_date)}
                      >
                        Revoke
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {earlyReleasesList.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                      No active early release dates configured.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setEarlyReleaseOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
