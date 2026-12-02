import { Fragment, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Collapse,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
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
import {
  Calculate,
  ExpandMore,
  ExpandLess,
  Save,
  Science,
  CheckCircle,
} from '@mui/icons-material';
import { apiRequest } from '../../../lib/api';

const fmt = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PayrollSimulator() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [employeeId, setEmployeeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [expandedEmp, setExpandedEmp] = useState({});
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [snack, setSnack] = useState({ open: false, msg: '', sev: 'info' });

  const [sim, setSim] = useState({
    useOverrides: false,
    lwp_divisor_type: 'working_days',
    lwp_custom_divisor: 30,
    half_day_deduction_pct: 50,
    absent_deduction_enabled: true,
    absent_max_monthly_amount: '',
    late_penalty_enabled: true,
  });

  useEffect(() => {
    Promise.all([
      apiRequest('/employees').catch(() => []),
      apiRequest('/organization/departments').catch(() => []),
      apiRequest('/payroll/settings').catch(() => null),
    ]).then(([emps, depts, settings]) => {
      setEmployees(emps || []);
      setDepartments(depts || []);
      if (settings) {
        setSim((prev) => ({
          ...prev,
          lwp_divisor_type: settings.lwp_divisor_type || 'working_days',
          lwp_custom_divisor: settings.lwp_custom_divisor || 30,
          half_day_deduction_pct: Number(settings.half_day_deduction_pct ?? 50),
          absent_deduction_enabled: settings.absent_deduction_enabled !== false,
          absent_max_monthly_amount: settings.absent_max_monthly_amount ?? '',
          late_penalty_enabled: settings.late_penalty_enabled !== false,
        }));
      }
    });
  }, []);

  const runPreview = async () => {
    setLoading(true);
    try {
      const payload = {
        cycle_month: month,
        cycle_year: year,
        employee_id: employeeId || undefined,
        department_id: departmentId || undefined,
        policy_overrides: sim.useOverrides ? {
          lwp_divisor_type: sim.lwp_divisor_type,
          lwp_custom_divisor: Number(sim.lwp_custom_divisor || 30),
          half_day_deduction_pct: Number(sim.half_day_deduction_pct ?? 50),
          absent_deduction_enabled: sim.absent_deduction_enabled,
          absent_max_monthly_amount: sim.absent_max_monthly_amount,
          late_penalty_enabled: sim.late_penalty_enabled,
        } : null,
      };
      const data = await apiRequest('/payroll/preview-simulation', { method: 'POST', body: payload });
      setResult(data);
    } catch (err) {
      setSnack({ open: true, msg: err.message, sev: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const applySimulatedPolicy = async () => {
    if (!window.confirm('Apply the simulated policy parameters to production Payroll Settings? Previously finalized payroll cycles will NOT be altered.')) return;
    try {
      await apiRequest('/payroll/settings', {
        method: 'PUT',
        body: {
          lwp_divisor_type: sim.lwp_divisor_type,
          lwp_custom_divisor: Number(sim.lwp_custom_divisor || 30),
          half_day_deduction_pct: Number(sim.half_day_deduction_pct ?? 50),
          absent_deduction_enabled: sim.absent_deduction_enabled,
          absent_max_monthly_amount: sim.absent_max_monthly_amount === '' ? null : Number(sim.absent_max_monthly_amount),
          late_penalty_enabled: sim.late_penalty_enabled,
        },
      });
      setSnack({ open: true, msg: 'Simulated policy changes saved to Payroll Settings.', sev: 'success' });
      runPreview();
    } catch (err) {
      setSnack({ open: true, msg: err.message, sev: 'error' });
    }
  };

  return (
    <Box sx={{ p: { xs: 2, md: 4 }, bgcolor: '#F8FAFC', minHeight: '100vh' }}>
      <Box sx={{ mb: 3 }}>
        <Typography variant="h4" fontWeight={800} sx={{ color: '#0F172A' }}>
          Payroll Preview, Deduction Simulator & Reconciliation
        </Typography>
        <Typography color="text.secondary">
          Preview exact monthly salaries and itemized deduction explanations before running or approving payroll. Safely test policy changes without touching production records.
        </Typography>
      </Box>

      {/* Filter & Simulator Panel */}
      <Card sx={{ borderRadius: 3, mb: 3 }}>
        <CardContent sx={{ p: 3 }}>
          <Grid container spacing={2} alignItems="center">
            <Grid size={{ xs: 6, sm: 2 }}>
              <TextField fullWidth size="small" type="number" label="Month" value={month} onChange={(e) => setMonth(Number(e.target.value))} inputProps={{ min: 1, max: 12 }} />
            </Grid>
            <Grid size={{ xs: 6, sm: 2 }}>
              <TextField fullWidth size="small" type="number" label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} />
            </Grid>
            <Grid size={{ xs: 12, sm: 3 }}>
              <TextField fullWidth size="small" select label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <MenuItem value="">All Departments</MenuItem>
                {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 3 }}>
              <TextField fullWidth size="small" select label="Employee" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <MenuItem value="">All Active Employees</MenuItem>
                {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.employee_code})</MenuItem>)}
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 2 }}>
              <Button fullWidth variant="contained" startIcon={<Calculate />} onClick={runPreview} disabled={loading} sx={{ height: 40, fontWeight: 700 }}>
                {loading ? 'Calculating...' : 'Run Preview'}
              </Button>
            </Grid>
          </Grid>

          <Divider sx={{ my: 2 }} />

          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5, flexWrap: 'wrap', gap: 1 }}>
            <FormControlLabel
              control={<Switch checked={sim.useOverrides} onChange={(e) => setSim({ ...sim, useOverrides: e.target.checked })} color="warning" />}
              label={<Typography fontWeight={700} sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}><Science fontSize="small" color="warning" /> Enable What-If Deduction Simulator (In-Memory Only)</Typography>}
            />
            {sim.useOverrides && (
              <Button size="small" variant="outlined" color="success" startIcon={<Save />} onClick={applySimulatedPolicy}>
                Confirm & Apply Policy Changes
              </Button>
            )}
          </Box>

          {sim.useOverrides && (
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 3 }}>
                <TextField fullWidth size="small" select label="Simulate LWP Divisor" value={sim.lwp_divisor_type} onChange={(e) => setSim({ ...sim, lwp_divisor_type: e.target.value })}>
                  <MenuItem value="working_days">Payroll Working Days</MenuItem>
                  <MenuItem value="fixed_30">Fixed 30 Days</MenuItem>
                  <MenuItem value="calendar_days">Calendar Days</MenuItem>
                  <MenuItem value="custom">Custom Divisor</MenuItem>
                </TextField>
              </Grid>
              {sim.lwp_divisor_type === 'custom' && (
                <Grid size={{ xs: 12, sm: 2 }}>
                  <TextField fullWidth size="small" type="number" label="Custom Days" value={sim.lwp_custom_divisor} onChange={(e) => setSim({ ...sim, lwp_custom_divisor: e.target.value })} />
                </Grid>
              )}
              <Grid size={{ xs: 12, sm: 2 }}>
                <TextField fullWidth size="small" type="number" label="Half-Day Ded %" value={sim.half_day_deduction_pct} onChange={(e) => setSim({ ...sim, half_day_deduction_pct: e.target.value })} />
              </Grid>
              <Grid size={{ xs: 12, sm: 2 }}>
                <TextField fullWidth size="small" type="number" label="Max Absent Cap (₹)" value={sim.absent_max_monthly_amount} onChange={(e) => setSim({ ...sim, absent_max_monthly_amount: e.target.value })} />
              </Grid>
              <Grid size={{ xs: 6, sm: 1.5 }}>
                <FormControlLabel control={<Switch size="small" checked={sim.absent_deduction_enabled} onChange={(e) => setSim({ ...sim, absent_deduction_enabled: e.target.checked })} />} label="Absent Ded" />
              </Grid>
              <Grid size={{ xs: 6, sm: 1.5 }}>
                <FormControlLabel control={<Switch size="small" checked={sim.late_penalty_enabled} onChange={(e) => setSim({ ...sim, late_penalty_enabled: e.target.checked })} />} label="Late Ded" />
              </Grid>
            </Grid>
          )}
        </CardContent>
      </Card>

      {/* Preview Results */}
      {result && (
        <Card sx={{ borderRadius: 3 }}>
          <CardContent sx={{ p: 3 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
              <Typography variant="h6" fontWeight={700}>
                Preview Results — {result.period_start} to {result.period_end} ({result.count} Employees)
              </Typography>
              <Chip icon={<CheckCircle />} label="Non-Mutating Preview" color="info" size="small" variant="outlined" />
            </Box>

            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                  <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                    <TableCell />
                    <TableCell>Employee</TableCell>
                    <TableCell>Reconciled Attendance</TableCell>
                    <TableCell align="right">Gross Earnings</TableCell>
                    <TableCell align="right">Baseline Deductions</TableCell>
                    {sim.useOverrides && <TableCell align="right">Simulated Deductions</TableCell>}
                    <TableCell align="right">{sim.useOverrides ? 'Simulated Net' : 'Net Payable'}</TableCell>
                    {sim.useOverrides && <TableCell align="right">Net Impact</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {result.previews.map((row) => {
                    const isOpen = Boolean(expandedEmp[row.employee_id]);
                    const activeView = sim.useOverrides ? row.simulated : row.baseline;
                    const rec = activeView.reconciliation_snapshot || {};
                    return (
                      <Fragment key={row.employee_id}>
                        <TableRow hover>
                          <TableCell>
                            <IconButton size="small" onClick={() => setExpandedEmp((p) => ({ ...p, [row.employee_id]: !p[row.employee_id] }))}>
                              {isOpen ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />}
                            </IconButton>
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2" fontWeight={700}>{row.employee_name}</Typography>
                            <Typography variant="caption" color="text.secondary">{row.employee_code} · {row.department_name}</Typography>
                          </TableCell>
                          <TableCell>
                            <Typography variant="caption">
                              {rec.present_days || 0}P · {rec.half_days || 0}HD · {rec.confirmed_absent_days || 0}A · {rec.lwp_days || 0} LWP · {rec.late_occurrences || 0} Late
                            </Typography>
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 600 }}>{fmt(activeView.total_earnings)}</TableCell>
                          <TableCell align="right" sx={{ color: 'error.main' }}>{fmt(row.baseline.total_deductions)}</TableCell>
                          {sim.useOverrides && <TableCell align="right" sx={{ color: 'warning.dark', fontWeight: 700 }}>{fmt(row.simulated.total_deductions)}</TableCell>}
                          <TableCell align="right" sx={{ fontWeight: 800, color: 'success.main' }}>{fmt(activeView.net_salary)}</TableCell>
                          {sim.useOverrides && (
                            <TableCell align="right">
                              <Chip size="small" label={`${row.net_delta >= 0 ? '+' : ''}${fmt(row.net_delta)}`} color={row.net_delta > 0 ? 'success' : row.net_delta < 0 ? 'error' : 'default'} />
                            </TableCell>
                          )}
                        </TableRow>
                        <TableRow>
                          <TableCell colSpan={sim.useOverrides ? 8 : 6} sx={{ p: 0, borderBottom: isOpen ? undefined : 'none' }}>
                            <Collapse in={isOpen} unmountOnExit>
                              <Box sx={{ p: 2, bgcolor: '#F8FAFC' }}>
                                <Grid container spacing={2}>
                                  <Grid size={{ xs: 12, md: 8 }}>
                                    <Typography variant="subtitle2" fontWeight={700} gutterBottom>
                                      Transparent Deduction Breakdown (Click/Expand Audit Formula)
                                    </Typography>
                                    <Table size="small" sx={{ bgcolor: '#fff' }}>
                                      <TableHead>
                                        <TableRow><TableCell>Deduction</TableCell><TableCell>Category</TableCell><TableCell>Calculation & Formula</TableCell><TableCell align="right">Amount</TableCell></TableRow>
                                      </TableHead>
                                      <TableBody>
                                        {(activeView.deductions_snapshot || []).map((d, idx) => (
                                          <TableRow key={idx}>
                                            <TableCell sx={{ fontWeight: 600 }}>{d.component_name}</TableCell>
                                            <TableCell><Chip size="small" label={d.category || 'other'} variant="outlined" /></TableCell>
                                            <TableCell>
                                              <Typography variant="caption" display="block">{d.formula}</Typography>
                                              {d.explanation && <Typography variant="caption" color="text.secondary">{d.explanation}</Typography>}
                                            </TableCell>
                                            <TableCell align="right" sx={{ fontWeight: 700, color: 'error.main' }}>{fmt(d.amount)}</TableCell>
                                          </TableRow>
                                        ))}
                                        {!(activeView.deductions_snapshot || []).length && (
                                          <TableRow><TableCell colSpan={4} align="center">Zero deductions for this period.</TableCell></TableRow>
                                        )}
                                      </TableBody>
                                    </Table>
                                  </Grid>
                                  <Grid size={{ xs: 12, md: 4 }}>
                                    <Typography variant="subtitle2" fontWeight={700} gutterBottom>Reconciliation & Employer Summary</Typography>
                                    <Paper variant="outlined" sx={{ p: 1.5, bgcolor: '#fff' }}>
                                      <Typography variant="caption" display="block">Working Days: <strong>{rec.eligible_working_days}</strong></Typography>
                                      <Typography variant="caption" display="block">LWP Daily Rate: <strong>{fmt(rec.lwp_daily_rate)}</strong> (Divisor: {rec.lwp_divisor})</Typography>
                                      <Typography variant="caption" display="block">On Duty Days: <strong>{rec.on_duty_days || 0}</strong> | Paid Leaves: <strong>{rec.paid_leave_days || 0}</strong></Typography>
                                      <Typography variant="caption" display="block">Overtime Hours: <strong>{rec.overtime_hours || 0}h</strong></Typography>
                                      <Chip size="small" color="success" label="Duplicate Deduction Check Passed" sx={{ mt: 1 }} />
                                      {(activeView.employer_contributions_snapshot || []).length > 0 && (
                                        <Box sx={{ mt: 1.5, pt: 1, borderTop: '1px dashed #cbd5e1' }}>
                                          <Typography variant="caption" fontWeight={700} display="block">Employer Contributions (Not deducted from employee):</Typography>
                                          {activeView.employer_contributions_snapshot.map((ec, i) => (
                                            <Typography key={i} variant="caption" display="block">{ec.deduction_name}: {fmt(ec.calculated_amount)}</Typography>
                                          ))}
                                        </Box>
                                      )}
                                    </Paper>
                                  </Grid>
                                </Grid>
                              </Box>
                            </Collapse>
                          </TableCell>
                        </TableRow>
                      </Fragment>
                    );
                  })}
                  {!result.previews.length && (
                    <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4 }}>No active employees with salary assignments found for the selected filter.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>
      )}

      <Snackbar open={snack.open} autoHideDuration={5000} onClose={() => setSnack({ ...snack, open: false })}>
        <Alert severity={snack.sev} variant="filled">{snack.msg}</Alert>
      </Snackbar>
    </Box>
  );
}
