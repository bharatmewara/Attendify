import { useEffect, useState } from 'react';
import {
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
  Divider,
  FormControlLabel,
  Grid,
  MenuItem,
  Paper,
  Snackbar,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Add, Delete, Edit, AccessTime, Gavel, Schedule } from '@mui/icons-material';
import { apiRequest } from '../../lib/api';

const workingDayOptions = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const defaultLateRule = {
  enabled: false,
  grace_minutes: 15,
  monthly_reset: true,
  permitted_late_count: 2,
  warning_threshold: 1,
  half_day_threshold: 3,
  leave_deduction_threshold: 4,
  salary_deduction_threshold: 5,
  deduction_mode: 'fixed',
  deduction_value: 250,
  scope: 'shift',
};

const defaultEarlyRule = {
  enabled: false,
  allowed_early_minutes: 15,
  early_exit_mark_threshold: 15,
  half_day_threshold_minutes: 60,
  salary_deduction_threshold: 0,
  calculation_mode: 'per_occurrence',
  deduction_mode: 'fixed',
  deduction_value: 0,
};

const defaultShift = {
  name: '',
  shift_type: 'fixed',
  start_time: '09:00',
  end_time: '18:00',
  working_days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
  weekly_off_days: ['Saturday', 'Sunday'],
  grace_period_minutes: 15,
  late_penalty_per_minute: 0,
  early_leave_penalty_per_minute: 0,
  min_hours_full_day: 8.0,
  min_hours_half_day: 4.0,
  min_hours_absent: 4.0,
  break_duration_minutes: 60,
  max_punch_in_time: '',
  late_threshold_for_hl_minutes: '',
  overtime_eligible: false,
  overtime_threshold_hours: 8.0,
  overtime_approval_required: true,
  late_rule_config: defaultLateRule,
  early_leave_rule_config: defaultEarlyRule,
  is_active: true,
};

export default function ShiftManagement() {
  const [shifts, setShifts] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [openDialog, setOpenDialog] = useState(false);
  const [openAssignDialog, setOpenAssignDialog] = useState(false);
  const [editingShiftId, setEditingShiftId] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [formData, setFormData] = useState(defaultShift);
  const [assignData, setAssignData] = useState({
    employee_id: '',
    shift_id: '',
    effective_from: new Date().toISOString().split('T')[0],
  });

  const loadData = async () => {
    try {
      const [shiftsData, employeesData] = await Promise.all([
        apiRequest('/shifts'),
        apiRequest('/employees'),
      ]);
      setShifts(shiftsData);
      setEmployees(employeesData);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const getShiftValidationError = () => {
    const full = Number(formData.min_hours_full_day);
    const half = Number(formData.min_hours_half_day);
    const absent = Number(formData.min_hours_absent);
    const brk = Number(formData.break_duration_minutes || 0);
    if (!formData.name.trim()) return 'Shift name is required.';
    if (full < half) return 'Minimum Full Day Hours must be ≥ Minimum Half Day Hours.';
    if (half < 0 || absent < 0 || brk < 0) return 'Hours and break cannot be negative.';
    if (absent > half) return 'Absent Below Hours cannot exceed Minimum Half Day Hours.';
    if (formData.shift_type !== 'flexible' && formData.start_time && formData.end_time) {
      const [sh, sm] = formData.start_time.split(':').map(Number);
      const [eh, em] = formData.end_time.split(':').map(Number);
      let dur = (eh * 60 + em) - (sh * 60 + sm);
      if (dur <= 0) dur += 24 * 60;
      if (brk >= dur) return 'Break duration must be shorter than total shift duration.';
      const netMax = (dur - brk) / 60;
      if (full > netMax + 0.01) {
        return `Minimum Full Day Hours (${full}h) exceeds available net shift hours (${netMax.toFixed(2)}h after break).`;
      }
    }
    return null;
  };

  const handleSubmit = async () => {
    const valErr = getShiftValidationError();
    if (valErr) {
      setMessage({ type: 'error', text: valErr });
      return;
    }
    try {
      const payload = {
        ...formData,
        weekly_off_days: workingDayOptions.filter((d) => !(formData.working_days || []).includes(d)),
      };
      if (editingShiftId) {
        await apiRequest(`/shifts/${editingShiftId}`, { method: 'PUT', body: payload });
        setMessage({ type: 'success', text: 'Shift updated successfully.' });
      } else {
        await apiRequest('/shifts', { method: 'POST', body: payload });
        setMessage({ type: 'success', text: 'Shift created successfully.' });
      }
      setOpenDialog(false);
      setEditingShiftId(null);
      setFormData(defaultShift);
      loadData();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const handleAssign = async () => {
    try {
      await apiRequest('/shifts/assign', {
        method: 'POST',
        body: assignData,
      });
      setOpenAssignDialog(false);
      setAssignData({
        employee_id: '',
        shift_id: '',
        effective_from: new Date().toISOString().split('T')[0],
      });
      setMessage({ type: 'success', text: 'Shift assigned successfully.' });
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const openEditShift = (shift) => {
    setEditingShiftId(shift.id);
    const workDays = Array.isArray(shift.working_days) ? shift.working_days : JSON.parse(shift.working_days || '[]');
    const offDays = Array.isArray(shift.weekly_off_days)
      ? shift.weekly_off_days
      : workingDayOptions.filter((d) => !workDays.includes(d));

    setFormData({
      name: shift.name,
      shift_type: shift.shift_type || 'fixed',
      start_time: shift.start_time,
      end_time: shift.end_time,
      working_days: workDays,
      weekly_off_days: offDays,
      grace_period_minutes: Number(shift.grace_period_minutes || 0),
      late_penalty_per_minute: Number(shift.late_penalty_per_minute || 0),
      early_leave_penalty_per_minute: Number(shift.early_leave_penalty_per_minute || 0),
      min_hours_full_day: Number(shift.min_hours_full_day || 8.0),
      min_hours_half_day: Number(shift.min_hours_half_day || 4.0),
      min_hours_absent: Number(shift.min_hours_absent ?? shift.min_hours_half_day ?? 4),
      break_duration_minutes: Number(shift.break_duration_minutes ?? 0),
      max_punch_in_time: shift.max_punch_in_time || '',
      late_threshold_for_hl_minutes: shift.late_threshold_for_hl_minutes ?? '',
      overtime_eligible: Boolean(shift.overtime_eligible),
      overtime_threshold_hours: Number(shift.overtime_threshold_hours ?? shift.min_hours_full_day ?? 8),
      overtime_approval_required: shift.overtime_approval_required !== false,
      late_rule_config: { ...defaultLateRule, ...(shift.late_rule_config || {}) },
      early_leave_rule_config: { ...defaultEarlyRule, ...(shift.early_leave_rule_config || {}) },
      is_active: Boolean(shift.is_active),
    });
    setOpenDialog(true);
  };

  const handleDelete = async (id) => {
    try {
      await apiRequest(`/shifts/${id}`, { method: 'DELETE' });
      setMessage({ type: 'success', text: 'Shift deleted successfully.' });
      setDeleteConfirm(null);
      loadData();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const validationError = openDialog ? getShiftValidationError() : null;

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'end', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h4" fontWeight={800}>Shift Management</Typography>
          <Typography color="text.secondary">
            Configure shift timings, net working-hour thresholds (Present / Half-Day / Absent), breaks, overtime, late-coming & early-leaving rules.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1.25 }}>
          <Button variant="outlined" onClick={() => setOpenAssignDialog(true)}>Assign Shift</Button>
          <Button variant="contained" startIcon={<Add />} onClick={() => {
            setEditingShiftId(null);
            setFormData(defaultShift);
            setOpenDialog(true);
          }}>
            Create Shift
          </Button>
        </Box>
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

      <Card sx={{ borderRadius: 4 }}>
        <CardContent>
          <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 3 }}>
            <Table size="small">
              <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Shift & Type</TableCell>
                  <TableCell>Timings & Break</TableCell>
                  <TableCell>Working Days & Weekly Offs</TableCell>
                  <TableCell>Working-Hour Thresholds</TableCell>
                  <TableCell>Late / Early / OT Policy</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {shifts.map((shift) => {
                  const days = Array.isArray(shift.working_days) ? shift.working_days : JSON.parse(shift.working_days || '[]');
                  const offs = workingDayOptions.filter((d) => !days.includes(d));
                  return (
                    <TableRow key={shift.id} hover>
                      <TableCell>
                        <Typography fontWeight={700}>{shift.name}</Typography>
                        <Chip size="small" label={String(shift.shift_type || 'fixed').toUpperCase()} variant="outlined" sx={{ mt: 0.5, fontSize: '0.68rem' }} />
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>{shift.start_time} – {shift.end_time}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          Break: {shift.break_duration_minutes || 0}m · Grace: {shift.grace_period_minutes || 0}m
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="caption" display="block"><strong>Work:</strong> {days.map((d) => d.slice(0, 3)).join(', ') || 'None'}</Typography>
                        <Typography variant="caption" color="text.secondary"><strong>Off:</strong> {offs.map((d) => d.slice(0, 3)).join(', ') || 'None'}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="caption" display="block" color="success.main" fontWeight={700}>
                          Present: ≥ {Number(shift.min_hours_full_day || 8).toFixed(2)}h
                        </Typography>
                        <Typography variant="caption" display="block" color="info.main" fontWeight={600}>
                          Half Day: {Number(shift.min_hours_half_day || 4).toFixed(2)}h – {(Number(shift.min_hours_full_day || 8) - 0.01).toFixed(2)}h
                        </Typography>
                        <Typography variant="caption" display="block" color="error.main" fontWeight={600}>
                          Absent Below: {Number(shift.min_hours_absent ?? shift.min_hours_half_day ?? 4).toFixed(2)}h
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="caption" display="block">
                          Late: {shift.late_rule_config?.enabled ? `Ladder (perm: ${shift.late_rule_config.permitted_late_count || 0})` : `₹${shift.late_penalty_per_minute || 0}/min`}
                        </Typography>
                        <Typography variant="caption" display="block">
                          Early: {shift.early_leave_rule_config?.enabled ? `Rule (buf: ${shift.early_leave_rule_config.allowed_early_minutes || 0}m)` : `₹${shift.early_leave_penalty_per_minute || 0}/min`}
                        </Typography>
                        <Typography variant="caption" display="block" color="text.secondary">
                          OT: {shift.overtime_eligible ? `After ${shift.overtime_threshold_hours}h` : 'Disabled'}
                        </Typography>
                      </TableCell>
                      <TableCell><Chip size="small" label={shift.is_active ? 'Active' : 'Inactive'} color={shift.is_active ? 'success' : 'default'} /></TableCell>
                      <TableCell>
                        <Box sx={{ display: 'flex', gap: 0.5 }}>
                          <Button size="small" startIcon={<Edit />} onClick={() => openEditShift(shift)}>Edit</Button>
                          <Button size="small" color="error" startIcon={<Delete />} onClick={() => setDeleteConfirm(shift)}>Delete</Button>
                        </Box>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>

      <Dialog open={openDialog} onClose={() => setOpenDialog(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>{editingShiftId ? 'Edit Shift Configuration' : 'Create Shift Configuration'}</DialogTitle>
        <DialogContent dividers>
          {validationError && <Alert severity="error" sx={{ mb: 2 }}>{validationError}</Alert>}

          <Typography variant="subtitle2" fontWeight={700} sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <Schedule fontSize="small" color="primary" /> Basic Shift Timings & Schedule
          </Typography>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField fullWidth size="small" label="Shift Name" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField fullWidth size="small" select label="Shift Type" value={formData.shift_type} onChange={(e) => setFormData({ ...formData, shift_type: e.target.value })}>
                <MenuItem value="fixed">Fixed Shift</MenuItem>
                <MenuItem value="overnight">Overnight Shift</MenuItem>
                <MenuItem value="flexible">Flexible Shift (Hours-based)</MenuItem>
                <MenuItem value="rotational">Rotational Shift</MenuItem>
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="Start Time" type="time" value={formData.start_time} onChange={(e) => setFormData({ ...formData, start_time: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="End Time" type="time" value={formData.end_time} onChange={(e) => setFormData({ ...formData, end_time: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="Break Duration (minutes)" type="number" value={formData.break_duration_minutes} onChange={(e) => setFormData({ ...formData, break_duration_minutes: Number(e.target.value) })} helperText="Subtracted to get Net Working Hours" />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <TextField
                fullWidth size="small" select SelectProps={{ multiple: true }} label="Working Days (Remaining days are Weekly Offs)"
                value={formData.working_days}
                onChange={(e) => setFormData({ ...formData, working_days: e.target.value })}
              >
                {workingDayOptions.map((day) => (
                  <MenuItem key={day} value={day}>{day}</MenuItem>
                ))}
              </TextField>
            </Grid>
          </Grid>

          <Divider sx={{ my: 2.5 }} />

          <Typography variant="subtitle2" fontWeight={700} sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <AccessTime fontSize="small" color="success" /> Net Working-Hour Thresholds (Auto Present / Half-Day / Absent)
          </Typography>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="Min Hours for Present (Full Day)" type="number" inputProps={{ step: 0.25 }} value={formData.min_hours_full_day} onChange={(e) => setFormData({ ...formData, min_hours_full_day: Number(e.target.value) })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="Min Hours for Half Day" type="number" inputProps={{ step: 0.25 }} value={formData.min_hours_half_day} onChange={(e) => setFormData({ ...formData, min_hours_half_day: Number(e.target.value) })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="Absent Below Hours" type="number" inputProps={{ step: 0.25 }} value={formData.min_hours_absent} onChange={(e) => setFormData({ ...formData, min_hours_absent: Number(e.target.value) })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="Grace Period (minutes)" type="number" value={formData.grace_period_minutes} onChange={(e) => setFormData({ ...formData, grace_period_minutes: Number(e.target.value) })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="Latest Punch-in for Half-Day Cutoff" type="time" value={formData.max_punch_in_time} onChange={(e) => setFormData({ ...formData, max_punch_in_time: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="Late Threshold for HL (min)" type="number" value={formData.late_threshold_for_hl_minutes} onChange={(e) => setFormData({ ...formData, late_threshold_for_hl_minutes: e.target.value })} />
            </Grid>
          </Grid>

          <Paper variant="outlined" sx={{ p: 1.5, mt: 2, bgcolor: '#F8FAFC', borderRadius: 2 }}>
            <Typography variant="caption" fontWeight={700} color="text.secondary" display="block">
              LIVE THRESHOLD PREVIEW (after deducting {formData.break_duration_minutes || 0}m break):
            </Typography>
            <Typography variant="caption" display="block">
              • Net Hours ≥ <strong>{formData.min_hours_full_day}h</strong> → <strong>Present</strong> &nbsp;|&nbsp;
              • Net Hours ≥ <strong>{formData.min_hours_half_day}h</strong> &amp; &lt; <strong>{formData.min_hours_full_day}h</strong> → <strong>Half Day</strong> &nbsp;|&nbsp;
              • Net Hours &lt; <strong>{formData.min_hours_absent}h</strong> → <strong>Absent</strong>
            </Typography>
          </Paper>

          <Divider sx={{ my: 2.5 }} />

          <Typography variant="subtitle2" fontWeight={700} sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <Gavel fontSize="small" color="warning" /> Overtime, Late Coming & Early Leaving Rules
          </Typography>
          <Grid container spacing={2} alignItems="center">
            <Grid size={{ xs: 12, sm: 4 }}>
              <FormControlLabel control={<Switch checked={formData.overtime_eligible} onChange={(e) => setFormData({ ...formData, overtime_eligible: e.target.checked })} />} label="Overtime Eligible" />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" label="OT Threshold Hours" type="number" inputProps={{ step: 0.5 }} disabled={!formData.overtime_eligible} value={formData.overtime_threshold_hours} onChange={(e) => setFormData({ ...formData, overtime_threshold_hours: Number(e.target.value) })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <FormControlLabel control={<Switch checked={formData.overtime_approval_required} disabled={!formData.overtime_eligible} onChange={(e) => setFormData({ ...formData, overtime_approval_required: e.target.checked })} />} label="Require OT Approval" />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField fullWidth size="small" label="Legacy Late Penalty ₹ / min" type="number" value={formData.late_penalty_per_minute} onChange={(e) => setFormData({ ...formData, late_penalty_per_minute: Number(e.target.value) })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField fullWidth size="small" label="Legacy Early Leave Penalty ₹ / min" type="number" value={formData.early_leave_penalty_per_minute} onChange={(e) => setFormData({ ...formData, early_leave_penalty_per_minute: Number(e.target.value) })} />
            </Grid>
          </Grid>

          {/* Structured Late Rule Ladder */}
          <Paper variant="outlined" sx={{ p: 2, mt: 2, borderRadius: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Typography variant="body2" fontWeight={700}>Late Coming Rule Ladder (Per-Shift Override)</Typography>
              <Switch size="small" checked={Boolean(formData.late_rule_config?.enabled)} onChange={(e) => setFormData({ ...formData, late_rule_config: { ...formData.late_rule_config, enabled: e.target.checked } })} />
            </Box>
            {formData.late_rule_config?.enabled && (
              <Grid container spacing={1.5}>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Permitted Lates" value={formData.late_rule_config.permitted_late_count} onChange={(e) => setFormData({ ...formData, late_rule_config: { ...formData.late_rule_config, permitted_late_count: Number(e.target.value) } })} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Warning At #" value={formData.late_rule_config.warning_threshold} onChange={(e) => setFormData({ ...formData, late_rule_config: { ...formData.late_rule_config, warning_threshold: Number(e.target.value) } })} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Half Day At #" value={formData.late_rule_config.half_day_threshold} onChange={(e) => setFormData({ ...formData, late_rule_config: { ...formData.late_rule_config, half_day_threshold: Number(e.target.value) } })} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Salary Ded At #" value={formData.late_rule_config.salary_deduction_threshold} onChange={(e) => setFormData({ ...formData, late_rule_config: { ...formData.late_rule_config, salary_deduction_threshold: Number(e.target.value) } })} />
                </Grid>
                <Grid size={{ xs: 6, sm: 6 }}>
                  <TextField fullWidth size="small" select label="Deduction Mode" value={formData.late_rule_config.deduction_mode} onChange={(e) => setFormData({ ...formData, late_rule_config: { ...formData.late_rule_config, deduction_mode: e.target.value } })}>
                    <MenuItem value="fixed">Fixed ₹ per Late Occurrence</MenuItem>
                    <MenuItem value="percentage_daily">% of Daily Salary</MenuItem>
                    <MenuItem value="per_minute">Per Late Minute</MenuItem>
                  </TextField>
                </Grid>
                <Grid size={{ xs: 6, sm: 6 }}>
                  <TextField fullWidth size="small" type="number" label="Deduction Value" value={formData.late_rule_config.deduction_value} onChange={(e) => setFormData({ ...formData, late_rule_config: { ...formData.late_rule_config, deduction_value: Number(e.target.value) } })} />
                </Grid>
              </Grid>
            )}
          </Paper>

          {/* Structured Early Leaving Rule */}
          <Paper variant="outlined" sx={{ p: 2, mt: 1.5, borderRadius: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Typography variant="body2" fontWeight={700}>Early Leaving Rule (Per-Shift Override)</Typography>
              <Switch size="small" checked={Boolean(formData.early_leave_rule_config?.enabled)} onChange={(e) => setFormData({ ...formData, early_leave_rule_config: { ...formData.early_leave_rule_config, enabled: e.target.checked } })} />
            </Box>
            {formData.early_leave_rule_config?.enabled && (
              <Grid container spacing={1.5}>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Allowed Buffer (min)" value={formData.early_leave_rule_config.allowed_early_minutes} onChange={(e) => setFormData({ ...formData, early_leave_rule_config: { ...formData.early_leave_rule_config, allowed_early_minutes: Number(e.target.value) } })} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Early Exit Mark > min" value={formData.early_leave_rule_config.early_exit_mark_threshold} onChange={(e) => setFormData({ ...formData, early_leave_rule_config: { ...formData.early_leave_rule_config, early_exit_mark_threshold: Number(e.target.value) } })} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Half Day > min" value={formData.early_leave_rule_config.half_day_threshold_minutes} onChange={(e) => setFormData({ ...formData, early_leave_rule_config: { ...formData.early_leave_rule_config, half_day_threshold_minutes: Number(e.target.value) } })} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Penalty Value" value={formData.early_leave_rule_config.deduction_value} onChange={(e) => setFormData({ ...formData, early_leave_rule_config: { ...formData.early_leave_rule_config, deduction_value: Number(e.target.value) } })} />
                </Grid>
              </Grid>
            )}
          </Paper>

          <FormControlLabel control={<Switch checked={formData.is_active} onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })} />} label="Shift is active" sx={{ mt: 2 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenDialog(false)}>Cancel</Button>
          <Button onClick={handleSubmit} variant="contained" disabled={Boolean(validationError)}>
            {editingShiftId ? 'Update Shift' : 'Create Shift'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={openAssignDialog} onClose={() => setOpenAssignDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Assign Shift to Employee</DialogTitle>
        <DialogContent>
          <TextField fullWidth select label="Employee" value={assignData.employee_id} onChange={(e) => setAssignData({ ...assignData, employee_id: e.target.value })} margin="normal">
            {employees.map((employee) => (
              <MenuItem key={employee.id} value={employee.id}>
                {employee.first_name} {employee.last_name} ({employee.employee_code})
              </MenuItem>
            ))}
          </TextField>
          <TextField fullWidth select label="Shift" value={assignData.shift_id} onChange={(e) => setAssignData({ ...assignData, shift_id: e.target.value })} margin="normal">
            {shifts.map((shift) => (
              <MenuItem key={shift.id} value={shift.id}>{shift.name}</MenuItem>
            ))}
          </TextField>
          <TextField fullWidth label="Effective From" type="date" InputLabelProps={{ shrink: true }} value={assignData.effective_from} onChange={(e) => setAssignData({ ...assignData, effective_from: e.target.value })} margin="normal" />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenAssignDialog(false)}>Cancel</Button>
          <Button onClick={handleAssign} variant="contained">Assign</Button>
        </DialogActions>
      </Dialog>

      {/* Delete Confirm Dialog */}
      <Dialog open={Boolean(deleteConfirm)} onClose={() => setDeleteConfirm(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>Delete Shift</DialogTitle>
        <DialogContent>
          <Typography>Are you sure you want to delete <strong>{deleteConfirm?.name}</strong>? This cannot be undone.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteConfirm(null)}>Cancel</Button>
          <Button onClick={() => handleDelete(deleteConfirm?.id)} variant="contained" color="error">Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
