import { useEffect, useState, useCallback } from 'react';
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
  IconButton,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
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
  Add,
  Edit,
  History,
  Preview,
  Save,
  AccountBalance,
  Security,
  EventBusy,
  Gavel,
  PlayArrow,
  Pause,
  CheckCircle,
} from '@mui/icons-material';
import { apiRequest } from '../../../lib/api';

const CALC_METHODS = [
  { value: 'fixed', label: 'Fixed Amount (₹)' },
  { value: 'percentage_basic', label: 'Percentage of Basic Salary (%)' },
  { value: 'percentage_gross', label: 'Percentage of Gross Salary (%)' },
  { value: 'percentage_eligible', label: 'Percentage of Eligible Salary (%)' },
  { value: 'per_day', label: 'Per Day Deduction (₹/day or daily rate)' },
  { value: 'per_hour', label: 'Per Hour Deduction (₹/hr or hourly rate)' },
  { value: 'half_day', label: 'Half-Day Deduction (% of daily rate)' },
  { value: 'full_day', label: 'Full-Day Deduction (100% of daily rate)' },
  { value: 'per_occurrence', label: 'Per Occurrence Deduction (₹/event)' },
  { value: 'emi', label: 'EMI-Based Deduction (₹/month)' },
  { value: 'formula', label: 'Formula-Based (Safe AST Engine)' },
];

const BLANK_POLICY = {
  name: '',
  description: '',
  category: 'other',
  calculation_type: 'fixed',
  calculation_value: 0,
  formula_expression: '',
  effective_from: new Date().toISOString().slice(0, 10),
  effective_to: '',
  max_monthly_amount: '',
  frequency: 'monthly',
  automatic: true,
  approval_required: false,
  priority: 100,
  is_active: true,
  employee_ids: [],
  department_ids: [],
  designation_ids: [],
  employee_group: '',
};

const fmtMoney = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function DeductionManagement() {
  const [activeTab, setActiveTab] = useState(0);
  const [snack, setSnack] = useState({ open: false, msg: '', sev: 'info' });
  const notify = (msg, sev = 'success') => setSnack({ open: true, msg, sev });

  // Reference metadata
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);

  // Tab 0: Deduction Rules
  const [policies, setPolicies] = useState([]);
  const [policyForm, setPolicyForm] = useState(BLANK_POLICY);
  const [editingId, setEditingId] = useState(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [previewResult, setPreviewResult] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [auditModal, setAuditModal] = useState({ open: false, policy: null, data: { audit: [], generated: [] } });

  // Tab 1: Attendance, Leave & LWP Policy Settings
  const [settings, setSettings] = useState(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Tab 2: Loans & Advances
  const [loans, setLoans] = useState([]);
  const [advances, setAdvances] = useState([]);
  const [loanDialog, setLoanDialog] = useState(false);
  const [loanForm, setLoanForm] = useState({
    employee_id: '', loan_type: 'personal', principal_amount: '', interest_rate: 0,
    emi_count: 12, loan_start_date: new Date().toISOString().slice(0, 10),
    recovery_start_month: new Date().getMonth() + 1, recovery_start_year: new Date().getFullYear(), notes: '',
  });
  const [advDialog, setAdvDialog] = useState(false);
  const [advForm, setAdvForm] = useState({
    employee_id: '', advance_amount: '', approval_date: new Date().toISOString().slice(0, 10),
    recovery_schedule: 'single', installment_amount: '',
    recovery_start_month: new Date().getMonth() + 1, recovery_start_year: new Date().getFullYear(), notes: '',
  });
  const [repaymentModal, setRepaymentModal] = useState({ open: false, loan: null, rows: [] });

  // Tab 3: Statutory & Tax Declarations
  const [statutory, setStatutory] = useState(null);
  const [statePresets, setStatePresets] = useState({});
  const [taxDecls, setTaxDecls] = useState([]);
  const [taxDialog, setTaxDialog] = useState(false);
  const [taxForm, setTaxForm] = useState({
    employee_id: '', financial_year: '2026-27', tax_regime: 'new',
    section_80c: 0, section_80d: 0, hra_exemption: 0, other_exemptions: 0, is_verified: true,
  });

  const loadAll = useCallback(async () => {
    try {
      const [pols, emps, depts, desigs, pSettings, loanRows, advRows, statRes, taxRows] = await Promise.all([
        apiRequest('/payroll/deduction-policies').catch(() => []),
        apiRequest('/employees').catch(() => []),
        apiRequest('/organization/departments').catch(() => []),
        apiRequest('/organization/designations').catch(() => []),
        apiRequest('/payroll/settings').catch(() => null),
        apiRequest('/payroll/loans').catch(() => []),
        apiRequest('/payroll/advances').catch(() => []),
        apiRequest('/payroll/statutory-settings').catch(() => null),
        apiRequest('/payroll/tax-declarations').catch(() => []),
      ]);
      setPolicies(pols || []);
      setEmployees(emps || []);
      setDepartments(depts || []);
      setDesignations(desigs || []);
      if (pSettings) {
        setSettings({
          ...pSettings,
          late_policy_config: { enabled: false, permitted_late_count: 2, warning_threshold: 1, half_day_threshold: 3, leave_deduction_threshold: 4, salary_deduction_threshold: 5, deduction_mode: 'fixed', deduction_value: 250, ...(pSettings.late_policy_config || {}) },
          early_leave_policy_config: { enabled: false, allowed_early_minutes: 15, early_exit_mark_threshold: 15, half_day_threshold_minutes: 60, salary_deduction_threshold: 0, deduction_mode: 'fixed', deduction_value: 0, ...(pSettings.early_leave_policy_config || {}) },
          unauthorized_absence_policy: { enabled: false, consume_leave_first: true, apply_lwp: true, additional_penalty_amount: 0, max_monthly_deduction: '', ...(pSettings.unauthorized_absence_policy || {}) },
        });
      }
      setLoans(loanRows || []);
      setAdvances(advRows || []);
      if (statRes) {
        setStatePresets(statRes.state_presets || {});
        setStatutory(statRes);
      }
      setTaxDecls(taxRows || []);
    } catch (err) {
      notify(err.message, 'error');
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const counts = {
    total: policies.length,
    active: policies.filter((r) => r.is_active).length,
    inactive: policies.filter((r) => !r.is_active).length,
    attendance: policies.filter((r) => r.category === 'attendance').length,
    statutory: policies.filter((r) => r.category === 'statutory').length,
    custom: policies.filter((r) => !['attendance', 'statutory'].includes(r.category)).length,
  };

  // Rule CRUD Handlers
  const savePolicy = async () => {
    try {
      await apiRequest(`/payroll/deduction-policies${editingId ? `/${editingId}` : ''}`, {
        method: editingId ? 'PUT' : 'POST',
        body: {
          ...policyForm,
          calculation_value: Number(policyForm.calculation_value || 0),
          max_monthly_amount: policyForm.max_monthly_amount === '' ? null : Number(policyForm.max_monthly_amount),
          effective_to: policyForm.effective_to || null,
          employee_group: policyForm.employee_group || null,
        },
      });
      setPolicyOpen(false);
      notify('Deduction policy saved and audited.');
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const previewRuleImpact = async (targetForm = policyForm) => {
    try {
      const res = await apiRequest('/payroll/deduction-policies/preview', {
        method: 'POST',
        body: {
          ...targetForm,
          calculation_value: Number(targetForm.calculation_value || 0),
          max_monthly_amount: targetForm.max_monthly_amount === '' ? null : Number(targetForm.max_monthly_amount),
          effective_to: targetForm.effective_to || null,
        },
      });
      setPreviewResult(res);
      setPreviewOpen(true);
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const viewPolicyAudit = async (row) => {
    try {
      const data = await apiRequest(`/payroll/deduction-policies/${row.id}/audit`);
      setAuditModal({ open: true, policy: row, data });
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const formatScopeLabel = (row) => {
    const parts = [];
    if (row.employee_ids?.length > 0) parts.push(`${row.employee_ids.length} Employee(s)`);
    if (row.department_ids?.length > 0) parts.push(`${row.department_ids.length} Dept(s)`);
    if (row.designation_ids?.length > 0) parts.push(`${row.designation_ids.length} Desig(s)`);
    if (row.employee_group) parts.push(row.employee_group.replace('_', ' '));
    return parts.length ? parts.join(' · ') : 'All Active Employees';
  };

  // Attendance & Leave Settings Handler
  const savePolicySettings = async () => {
    setSavingSettings(true);
    try {
      const saved = await apiRequest('/payroll/settings', { method: 'PUT', body: settings });
      setSettings((prev) => ({ ...prev, ...saved }));
      notify('Attendance & LWP deduction rules saved.');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  // Loan & Advance Handlers
  const createLoan = async () => {
    try {
      await apiRequest('/payroll/loans', { method: 'POST', body: loanForm });
      setLoanDialog(false);
      notify('Employee loan created.');
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const updateLoanAction = async (id, action, extra = {}) => {
    try {
      await apiRequest(`/payroll/loans/${id}`, { method: 'PUT', body: { action, ...extra } });
      notify(`Loan ${action.replace('_', ' ')} completed.`);
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const createAdvance = async () => {
    try {
      await apiRequest('/payroll/advances', { method: 'POST', body: advForm });
      setAdvDialog(false);
      notify('Salary advance recorded.');
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const updateAdvanceAction = async (id, action) => {
    try {
      await apiRequest(`/payroll/advances/${id}`, { method: 'PUT', body: { action } });
      notify(`Advance updated (${action}).`);
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // Statutory & Tax Handlers
  const saveStatutory = async () => {
    try {
      const saved = await apiRequest('/payroll/statutory-settings', { method: 'PUT', body: statutory });
      setStatutory(saved);
      notify('Statutory settings updated.');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const saveTaxDecl = async () => {
    try {
      await apiRequest('/payroll/tax-declarations', { method: 'POST', body: taxForm });
      setTaxDialog(false);
      notify('Employee tax declaration saved.');
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  return (
    <Box sx={{ p: { xs: 2, md: 4 }, bgcolor: '#F8FAFC', minHeight: '100vh' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h4" fontWeight={800} sx={{ color: '#0F172A' }}>
            Deduction Policy & Payroll Control Center
          </Typography>
          <Typography color="text.secondary">
            Centralized, transparent, effective-dated control over attendance deductions, LWP, late/early rules, loans, advances, and Indian statutory deductions (PF, ESI, PT, TDS).
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<Add />}
          onClick={() => { setEditingId(null); setPolicyForm(BLANK_POLICY); setPolicyOpen(true); }}
          sx={{ borderRadius: 2, fontWeight: 700 }}
        >
          New Deduction Rule
        </Button>
      </Box>

      {/* Summary KPI Cards */}
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 1.5, mb: 3 }}>
        {[
          { label: 'Total Rules', val: counts.total, color: '#0F172A' },
          { label: 'Active Rules', val: counts.active, color: '#059669' },
          { label: 'Inactive Rules', val: counts.inactive, color: '#64748B' },
          { label: 'Attendance Rules', val: counts.attendance, color: '#2563EB' },
          { label: 'Statutory Rules', val: counts.statutory, color: '#7C3AED' },
          { label: 'Custom / Other Rules', val: counts.custom, color: '#D97706' },
        ].map((c) => (
          <Card key={c.label} sx={{ borderRadius: 3, border: '1px solid #E2E8F0' }}>
            <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
              <Typography variant="caption" color="text.secondary" fontWeight={600}>{c.label}</Typography>
              <Typography variant="h5" fontWeight={800} sx={{ color: c.color, mt: 0.5 }}>{c.val}</Typography>
            </CardContent>
          </Card>
        ))}
      </Box>

      <Paper variant="outlined" sx={{ borderRadius: 3, mb: 3, bgcolor: '#fff' }}>
        <Tabs value={activeTab} onChange={(_e, v) => setActiveTab(v)} variant="scrollable" scrollButtons="auto">
          <Tab icon={<Gavel fontSize="small" />} iconPosition="start" label="Deduction Rules" />
          <Tab icon={<EventBusy fontSize="small" />} iconPosition="start" label="Attendance, Leave & LWP" />
          <Tab icon={<AccountBalance fontSize="small" />} iconPosition="start" label="Loans & Advances" />
          <Tab icon={<Security fontSize="small" />} iconPosition="start" label="Statutory (PF / ESI / PT / TDS)" />
        </Tabs>
      </Paper>

      {/* TAB 0: DEDUCTION RULES CATALOGUE */}
      {activeTab === 0 && (
        <Card sx={{ borderRadius: 3 }}>
          <CardContent sx={{ p: 0 }}>
            <TableContainer>
              <Table size="small">
                <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                  <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                    <TableCell>Deduction Name</TableCell>
                    <TableCell>Category</TableCell>
                    <TableCell>Calculation Method</TableCell>
                    <TableCell>Value / Formula</TableCell>
                    <TableCell>Applicable To</TableCell>
                    <TableCell>Effective Period</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {policies.map((row) => (
                    <TableRow key={row.id} hover>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>{row.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{row.description}</Typography>
                      </TableCell>
                      <TableCell>
                        <Chip size="small" label={row.category} variant="outlined" sx={{ textTransform: 'capitalize' }} />
                      </TableCell>
                      <TableCell>{row.calculation_type.replaceAll('_', ' ')}</TableCell>
                      <TableCell sx={{ fontFamily: 'monospace' }}>
                        {row.calculation_type === 'formula' ? row.formula_expression : row.calculation_value}
                        {row.max_monthly_amount != null && (
                          <Typography variant="caption" display="block" color="text.secondary">
                            Cap: {fmtMoney(row.max_monthly_amount)}/mo
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>{formatScopeLabel(row)}</TableCell>
                      <TableCell>
                        <Typography variant="caption" display="block">{String(row.effective_from).slice(0, 10)}</Typography>
                        {row.effective_to && <Typography variant="caption" color="text.secondary">to {String(row.effective_to).slice(0, 10)}</Typography>}
                      </TableCell>
                      <TableCell>
                        <Chip size="small" label={row.is_active ? 'Active' : 'Inactive'} color={row.is_active ? 'success' : 'default'} />
                      </TableCell>
                      <TableCell align="right">
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                          <Tooltip title="Preview monthly impact">
                            <IconButton size="small" color="info" onClick={() => previewRuleImpact(row)}>
                              <Preview fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="View audit & history">
                            <IconButton size="small" onClick={() => viewPolicyAudit(row)}>
                              <History fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Button size="small" startIcon={<Edit />} onClick={() => {
                            setEditingId(row.id);
                            setPolicyForm({
                              ...BLANK_POLICY,
                              ...row,
                              effective_from: String(row.effective_from).slice(0, 10),
                              effective_to: row.effective_to ? String(row.effective_to).slice(0, 10) : '',
                              max_monthly_amount: row.max_monthly_amount ?? '',
                              employee_group: row.employee_group || '',
                            });
                            setPolicyOpen(true);
                          }}>Edit</Button>
                          <Button size="small" color={row.is_active ? 'warning' : 'success'} onClick={async () => {
                            await apiRequest(`/payroll/deduction-policies/${row.id}`, {
                              method: 'PUT',
                              body: { ...row, is_active: !row.is_active },
                            });
                            notify(`Rule ${row.is_active ? 'disabled' : 'activated'}.`);
                            loadAll();
                          }}>
                            {row.is_active ? 'Disable' : 'Enable'}
                          </Button>
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ))}
                  {!policies.length && (
                    <TableRow>
                      <TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                        No custom deduction rules configured yet. Built-in Attendance, LWP, Loans, and Statutory rules are controlled in the tabs above or via "New Deduction Rule".
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>
      )}

      {/* TAB 1: ATTENDANCE, LEAVE & LWP POLICIES */}
      {activeTab === 1 && settings && (
        <Stack spacing={3}>
          {/* LWP Policy */}
          <Card sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>LWP (Leave Without Pay) Deduction Formula</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Choose the salary basis and divisor used to calculate per-day LWP deductions. Shown transparently on payroll preview & employee payslips.
              </Typography>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField fullWidth size="small" select label="Salary Basis" value={settings.lwp_salary_basis || 'gross'} onChange={(e) => setSettings({ ...settings, lwp_salary_basis: e.target.value })}>
                    <MenuItem value="gross">Monthly Gross Salary</MenuItem>
                    <MenuItem value="basic">Basic Salary</MenuItem>
                    <MenuItem value="eligible_components">Eligible Salary Components</MenuItem>
                    <MenuItem value="fixed">Fixed Per-Day Amount</MenuItem>
                  </TextField>
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField fullWidth size="small" select label="Divisor Method" value={settings.lwp_divisor_type || 'working_days'} onChange={(e) => setSettings({ ...settings, lwp_divisor_type: e.target.value })}>
                    <MenuItem value="calendar_days">Calendar Days in Month (28–31)</MenuItem>
                    <MenuItem value="fixed_30">Fixed 30 Days</MenuItem>
                    <MenuItem value="working_days">Payroll Working Days ({settings.working_days_rule || 26})</MenuItem>
                    <MenuItem value="custom">Custom Divisor</MenuItem>
                  </TextField>
                </Grid>
                {settings.lwp_divisor_type === 'custom' && (
                  <Grid size={{ xs: 12, sm: 3 }}>
                    <TextField fullWidth size="small" type="number" label="Custom Divisor (days)" value={settings.lwp_custom_divisor || 30} onChange={(e) => setSettings({ ...settings, lwp_custom_divisor: Number(e.target.value) })} />
                  </Grid>
                )}
                {settings.lwp_salary_basis === 'fixed' && (
                  <Grid size={{ xs: 12, sm: 3 }}>
                    <TextField fullWidth size="small" type="number" label="Fixed Daily LWP (₹)" value={settings.lwp_fixed_daily_amount || 0} onChange={(e) => setSettings({ ...settings, lwp_fixed_daily_amount: Number(e.target.value) })} />
                  </Grid>
                )}
                <Grid size={{ xs: 12, sm: 3 }}>
                  <FormControlLabel control={<Switch checked={Boolean(settings.sandwich_policy_enabled)} onChange={(e) => setSettings({ ...settings, sandwich_policy_enabled: e.target.checked })} />} label="Enable Sandwich Leave Policy" />
                </Grid>
              </Grid>
              <Alert severity="info" sx={{ mt: 2 }}>
                Example: With Gross = ₹30,000 & Divisor = {settings.lwp_divisor_type === 'fixed_30' ? 30 : settings.lwp_divisor_type === 'custom' ? settings.lwp_custom_divisor : (settings.working_days_rule || 26)}, 2 LWP days ={' '}
                <strong>{fmtMoney((30000 / (settings.lwp_divisor_type === 'fixed_30' ? 30 : settings.lwp_divisor_type === 'custom' ? (settings.lwp_custom_divisor || 30) : (settings.working_days_rule || 26))) * 2)}</strong>.
              </Alert>
            </CardContent>
          </Card>

          {/* Absent & Half-Day Policies */}
          <Card sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>Full-Day Absence & Half-Day Deduction Rules</Typography>
              <Grid container spacing={2} alignItems="center">
                <Grid size={{ xs: 12, sm: 3 }}>
                  <FormControlLabel control={<Switch checked={settings.absent_deduction_enabled !== false} onChange={(e) => setSettings({ ...settings, absent_deduction_enabled: e.target.checked })} />} label="Deduct Confirmed Absence" />
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField fullWidth size="small" select label="Absent Basis" value={settings.absent_deduction_basis || 'gross'} onChange={(e) => setSettings({ ...settings, absent_deduction_basis: e.target.value })}>
                    <MenuItem value="gross">Gross Salary</MenuItem>
                    <MenuItem value="basic">Basic Salary</MenuItem>
                    <MenuItem value="eligible_components">Eligible Components</MenuItem>
                  </TextField>
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Max Monthly Absent Cap (₹)" value={settings.absent_max_monthly_amount ?? ''} onChange={(e) => setSettings({ ...settings, absent_max_monthly_amount: e.target.value })} />
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <FormControlLabel control={<Switch checked={Boolean(settings.absent_requires_approval)} onChange={(e) => setSettings({ ...settings, absent_requires_approval: e.target.checked })} />} label="Require Approval" />
                </Grid>

                <Grid size={{ xs: 12 }}><Divider sx={{ my: 1 }} /></Grid>

                <Grid size={{ xs: 12, sm: 3 }}>
                  <FormControlLabel control={<Switch checked={settings.half_day_auto_apply !== false} onChange={(e) => setSettings({ ...settings, half_day_auto_apply: e.target.checked })} />} label="Auto-Apply Half Day Deduction" />
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Half-Day Deduction (%)" value={settings.half_day_deduction_pct ?? 50} onChange={(e) => setSettings({ ...settings, half_day_deduction_pct: Number(e.target.value) })} />
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField fullWidth size="small" select label="Half-Day Basis" value={settings.half_day_deduction_basis || 'gross'} onChange={(e) => setSettings({ ...settings, half_day_deduction_basis: e.target.value })}>
                    <MenuItem value="gross">Gross Salary</MenuItem>
                    <MenuItem value="basic">Basic Salary</MenuItem>
                    <MenuItem value="eligible_components">Eligible Components</MenuItem>
                  </TextField>
                </Grid>
                <Grid size={{ xs: 12, sm: 3 }}>
                  <TextField fullWidth size="small" type="number" label="Max Half Days / Month" value={settings.half_day_max_monthly_count ?? ''} onChange={(e) => setSettings({ ...settings, half_day_max_monthly_count: e.target.value })} />
                </Grid>
              </Grid>
            </CardContent>
          </Card>

          {/* Company-Wide Late, Early & Unauthorized Absence Rules */}
          <Card sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>Company-Wide Late Coming, Early Leaving & Unauthorized Absence Policies</Typography>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1.5 }}>
                      <Typography fontWeight={700}>Late Coming Escalation Policy</Typography>
                      <Switch size="small" checked={Boolean(settings.late_policy_config?.enabled)} onChange={(e) => setSettings({ ...settings, late_policy_config: { ...settings.late_policy_config, enabled: e.target.checked } })} />
                    </Box>
                    <Grid container spacing={1.5}>
                      <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Permitted Late Count" value={settings.late_policy_config?.permitted_late_count ?? 2} onChange={(e) => setSettings({ ...settings, late_policy_config: { ...settings.late_policy_config, permitted_late_count: Number(e.target.value) } })} /></Grid>
                      <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Half Day At Count #" value={settings.late_policy_config?.half_day_threshold ?? 3} onChange={(e) => setSettings({ ...settings, late_policy_config: { ...settings.late_policy_config, half_day_threshold: Number(e.target.value) } })} /></Grid>
                      <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Salary Deduction At #" value={settings.late_policy_config?.salary_deduction_threshold ?? 5} onChange={(e) => setSettings({ ...settings, late_policy_config: { ...settings.late_policy_config, salary_deduction_threshold: Number(e.target.value) } })} /></Grid>
                      <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Penalty Value (₹ or %)" value={settings.late_policy_config?.deduction_value ?? 250} onChange={(e) => setSettings({ ...settings, late_policy_config: { ...settings.late_policy_config, deduction_value: Number(e.target.value) } })} /></Grid>
                    </Grid>
                  </Paper>
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1.5 }}>
                      <Typography fontWeight={700}>Unauthorized Absence Additional Penalty</Typography>
                      <Switch size="small" checked={Boolean(settings.unauthorized_absence_policy?.enabled)} onChange={(e) => setSettings({ ...settings, unauthorized_absence_policy: { ...settings.unauthorized_absence_policy, enabled: e.target.checked } })} />
                    </Box>
                    <Grid container spacing={1.5}>
                      <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Extra Penalty / Day (₹)" value={settings.unauthorized_absence_policy?.additional_penalty_amount ?? 0} onChange={(e) => setSettings({ ...settings, unauthorized_absence_policy: { ...settings.unauthorized_absence_policy, additional_penalty_amount: Number(e.target.value) } })} /></Grid>
                      <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Max Monthly Cap (₹)" value={settings.unauthorized_absence_policy?.max_monthly_deduction ?? ''} onChange={(e) => setSettings({ ...settings, unauthorized_absence_policy: { ...settings.unauthorized_absence_policy, max_monthly_deduction: e.target.value } })} /></Grid>
                    </Grid>
                  </Paper>
                </Grid>
              </Grid>
              <Box sx={{ mt: 2.5, display: 'flex', justifyContent: 'flex-end' }}>
                <Button variant="contained" startIcon={<Save />} onClick={savePolicySettings} disabled={savingSettings}>
                  {savingSettings ? 'Saving...' : 'Save Attendance & LWP Deduction Policies'}
                </Button>
              </Box>
            </CardContent>
          </Card>
        </Stack>
      )}

      {/* TAB 2: LOANS & SALARY ADVANCES */}
      {activeTab === 2 && (
        <Stack spacing={3}>
          <Card sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                <Box>
                  <Typography variant="h6" fontWeight={700}>Employee Loans & EMI Recovery</Typography>
                  <Typography variant="caption" color="text.secondary">Automatically recovered via payroll without exceeding outstanding balance or double-charging.</Typography>
                </Box>
                <Button variant="contained" size="small" startIcon={<Add />} onClick={() => setLoanDialog(true)}>New Loan</Button>
              </Box>
              <TableContainer component={Paper} variant="outlined">
                <Table size="small">
                  <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                    <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                      <TableCell>Employee / Ref</TableCell>
                      <TableCell align="right">Principal / Total</TableCell>
                      <TableCell align="right">EMI Amount</TableCell>
                      <TableCell align="right">Outstanding</TableCell>
                      <TableCell>Schedule</TableCell>
                      <TableCell>Status</TableCell>
                      <TableCell align="right">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {loans.map((l) => (
                      <TableRow key={l.id} hover>
                        <TableCell>
                          <Typography variant="body2" fontWeight={700}>{l.first_name} {l.last_name}</Typography>
                          <Typography variant="caption" color="text.secondary">{l.loan_reference} · {l.loan_type}</Typography>
                        </TableCell>
                        <TableCell align="right">{fmtMoney(l.principal_amount)}<Typography variant="caption" display="block" color="text.secondary">Total: {fmtMoney(l.total_repayable)} ({l.interest_rate}%)</Typography></TableCell>
                        <TableCell align="right">{fmtMoney(l.emi_amount)}<Typography variant="caption" display="block" color="text.secondary">{l.paid_emis}/{l.emi_count} EMIs</Typography></TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>{fmtMoney(l.outstanding_balance)}</TableCell>
                        <TableCell>From {l.recovery_start_month}/{l.recovery_start_year}</TableCell>
                        <TableCell><Chip size="small" label={l.status} color={l.status === 'active' ? 'success' : l.status === 'paused' ? 'warning' : 'default'} /></TableCell>
                        <TableCell align="right">
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                            <Button size="small" onClick={async () => {
                              const r = await apiRequest(`/payroll/loans/${l.id}/repayments`);
                              setRepaymentModal({ open: true, loan: l, rows: r || [] });
                            }}>Ledger</Button>
                            {l.status === 'active' && <Button size="small" startIcon={<Pause />} onClick={() => updateLoanAction(l.id, 'pause')}>Pause</Button>}
                            {l.status === 'paused' && <Button size="small" startIcon={<PlayArrow />} onClick={() => updateLoanAction(l.id, 'resume')}>Resume</Button>}
                            {['active', 'paused'].includes(l.status) && <Button size="small" color="success" startIcon={<CheckCircle />} onClick={() => updateLoanAction(l.id, 'early_closure')}>Close Early</Button>}
                          </Stack>
                        </TableCell>
                      </TableRow>
                    ))}
                    {!loans.length && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 3, color: 'text.secondary' }}>No employee loans recorded.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>

          <Card sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                <Box>
                  <Typography variant="h6" fontWeight={700}>Salary Advances</Typography>
                  <Typography variant="caption" color="text.secondary">Recovered cleanly on single-payout or installment schedule.</Typography>
                </Box>
                <Button variant="contained" size="small" startIcon={<Add />} onClick={() => setAdvDialog(true)}>New Advance</Button>
              </Box>
              <TableContainer component={Paper} variant="outlined">
                <Table size="small">
                  <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                    <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                      <TableCell>Employee / Ref</TableCell>
                      <TableCell align="right">Advance Amount</TableCell>
                      <TableCell align="right">Installment</TableCell>
                      <TableCell align="right">Outstanding</TableCell>
                      <TableCell>Start Month</TableCell>
                      <TableCell>Status</TableCell>
                      <TableCell align="right">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {advances.map((a) => (
                      <TableRow key={a.id} hover>
                        <TableCell>
                          <Typography variant="body2" fontWeight={700}>{a.first_name} {a.last_name}</Typography>
                          <Typography variant="caption" color="text.secondary">{a.advance_reference} · {a.recovery_schedule}</Typography>
                        </TableCell>
                        <TableCell align="right">{fmtMoney(a.advance_amount)}</TableCell>
                        <TableCell align="right">{fmtMoney(a.installment_amount)}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>{fmtMoney(a.outstanding_amount)}</TableCell>
                        <TableCell>{a.recovery_start_month}/{a.recovery_start_year}</TableCell>
                        <TableCell><Chip size="small" label={a.status} color={a.status === 'active' ? 'success' : 'default'} /></TableCell>
                        <TableCell align="right">
                          {a.status === 'active' && <Button size="small" onClick={() => updateAdvanceAction(a.id, 'pause')}>Pause</Button>}
                          {a.status === 'paused' && <Button size="small" onClick={() => updateAdvanceAction(a.id, 'resume')}>Resume</Button>}
                          {['active', 'paused'].includes(a.status) && <Button size="small" color="success" onClick={() => updateAdvanceAction(a.id, 'mark_recovered')}>Settle</Button>}
                        </TableCell>
                      </TableRow>
                    ))}
                    {!advances.length && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 3, color: 'text.secondary' }}>No salary advances recorded.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>
        </Stack>
      )}

      {/* TAB 3: STATUTORY DEDUCTIONS (PF, ESI, PT, TDS) */}
      {activeTab === 3 && statutory && (
        <Stack spacing={3}>
          <Grid container spacing={3}>
            <Grid size={{ xs: 12, md: 6 }}>
              <Card sx={{ borderRadius: 3, height: '100%' }}>
                <CardContent sx={{ p: 3 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                    <Typography variant="h6" fontWeight={700}>Provident Fund (EPF)</Typography>
                    <Switch checked={Boolean(statutory.pf_enabled)} onChange={(e) => setStatutory({ ...statutory, pf_enabled: e.target.checked })} />
                  </Box>
                  <Grid container spacing={2}>
                    <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Employee Rate (%)" value={statutory.pf_employee_rate} onChange={(e) => setStatutory({ ...statutory, pf_employee_rate: Number(e.target.value) })} /></Grid>
                    <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Employer Rate (%)" value={statutory.pf_employer_rate} onChange={(e) => setStatutory({ ...statutory, pf_employer_rate: Number(e.target.value) })} /></Grid>
                    <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Wage Ceiling (₹)" value={statutory.pf_wage_ceiling} onChange={(e) => setStatutory({ ...statutory, pf_wage_ceiling: Number(e.target.value) })} /></Grid>
                    <Grid size={{ xs: 6 }}><FormControlLabel control={<Switch checked={Boolean(statutory.pf_cap_at_ceiling)} onChange={(e) => setStatutory({ ...statutory, pf_cap_at_ceiling: e.target.checked })} />} label="Cap at ₹15k Ceiling" /></Grid>
                  </Grid>
                </CardContent>
              </Card>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <Card sx={{ borderRadius: 3, height: '100%' }}>
                <CardContent sx={{ p: 3 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                    <Typography variant="h6" fontWeight={700}>Employee State Insurance (ESI)</Typography>
                    <Switch checked={Boolean(statutory.esi_enabled)} onChange={(e) => setStatutory({ ...statutory, esi_enabled: e.target.checked })} />
                  </Box>
                  <Grid container spacing={2}>
                    <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" inputProps={{ step: 0.05 }} label="Employee (%)" value={statutory.esi_employee_rate} onChange={(e) => setStatutory({ ...statutory, esi_employee_rate: Number(e.target.value) })} /></Grid>
                    <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" inputProps={{ step: 0.05 }} label="Employer (%)" value={statutory.esi_employer_rate} onChange={(e) => setStatutory({ ...statutory, esi_employer_rate: Number(e.target.value) })} /></Grid>
                    <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" label="Gross Threshold (₹)" value={statutory.esi_wage_threshold} onChange={(e) => setStatutory({ ...statutory, esi_wage_threshold: Number(e.target.value) })} /></Grid>
                  </Grid>
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1.5, display: 'block' }}>
                    Employer contributions are tracked separately and NEVER deducted from employee Net Pay.
                  </Typography>
                </CardContent>
              </Card>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <Card sx={{ borderRadius: 3, height: '100%' }}>
                <CardContent sx={{ p: 3 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                    <Typography variant="h6" fontWeight={700}>Professional Tax (State Slabs)</Typography>
                    <Switch checked={Boolean(statutory.pt_enabled)} onChange={(e) => setStatutory({ ...statutory, pt_enabled: e.target.checked })} />
                  </Box>
                  <TextField fullWidth size="small" select label="Select State Preset" value={statutory.pt_state || 'Maharashtra'} onChange={(e) => {
                    const st = e.target.value;
                    setStatutory({ ...statutory, pt_state: st, pt_slabs: statePresets[st] || [] });
                  }} sx={{ mb: 1.5 }}>
                    {Object.keys(statePresets).map((st) => <MenuItem key={st} value={st}>{st}</MenuItem>)}
                  </TextField>
                  <Paper variant="outlined" sx={{ p: 1.5, bgcolor: '#F8FAFC' }}>
                    {(statutory.pt_slabs || []).map((sl, idx) => (
                      <Typography key={idx} variant="caption" display="block">
                        • ₹{Number(sl.min).toLocaleString()} – {sl.max ? `₹${Number(sl.max).toLocaleString()}` : 'Above'} → <strong>₹{sl.tax}/mo</strong>{sl.feb_tax ? ` (Feb: ₹${sl.feb_tax})` : ''}
                      </Typography>
                    ))}
                  </Paper>
                </CardContent>
              </Card>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <Card sx={{ borderRadius: 3, height: '100%' }}>
                <CardContent sx={{ p: 3 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                    <Typography variant="h6" fontWeight={700}>Income Tax (TDS)</Typography>
                    <Switch checked={Boolean(statutory.tds_enabled)} onChange={(e) => setStatutory({ ...statutory, tds_enabled: e.target.checked })} />
                  </Box>
                  <Grid container spacing={2}>
                    <Grid size={{ xs: 6 }}>
                      <TextField fullWidth size="small" select label="Default Tax Regime" value={statutory.tds_default_regime || 'new'} onChange={(e) => setStatutory({ ...statutory, tds_default_regime: e.target.value })}>
                        <MenuItem value="new">New Regime (Std Ded ₹75k)</MenuItem>
                        <MenuItem value="old">Old Regime (Std Ded ₹50k + 80C/D)</MenuItem>
                      </TextField>
                    </Grid>
                    <Grid size={{ xs: 6 }}>
                      <TextField fullWidth size="small" type="number" label="Health & Edu Cess (%)" value={statutory.tds_cess_rate ?? 4} onChange={(e) => setStatutory({ ...statutory, tds_cess_rate: Number(e.target.value) })} />
                    </Grid>
                  </Grid>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button variant="contained" startIcon={<Save />} onClick={saveStatutory}>Save Statutory Settings</Button>
          </Box>

          <Card sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                <Typography variant="h6" fontWeight={700}>Employee Tax Regime & Investment Declarations</Typography>
                <Button size="small" variant="outlined" startIcon={<Add />} onClick={() => setTaxDialog(true)}>Add / Update Declaration</Button>
              </Box>
              <TableContainer component={Paper} variant="outlined">
                <Table size="small">
                  <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                    <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                      <TableCell>Employee</TableCell>
                      <TableCell>FY</TableCell>
                      <TableCell>Regime</TableCell>
                      <TableCell align="right">Sec 80C</TableCell>
                      <TableCell align="right">Sec 80D</TableCell>
                      <TableCell align="right">HRA Exemption</TableCell>
                      <TableCell>Verified</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {taxDecls.map((td) => (
                      <TableRow key={td.id}>
                        <TableCell>{td.first_name} {td.last_name} ({td.employee_code})</TableCell>
                        <TableCell>{td.financial_year}</TableCell>
                        <TableCell><Chip size="small" label={td.tax_regime.toUpperCase()} /></TableCell>
                        <TableCell align="right">{fmtMoney(td.section_80c)}</TableCell>
                        <TableCell align="right">{fmtMoney(td.section_80d)}</TableCell>
                        <TableCell align="right">{fmtMoney(td.hra_exemption)}</TableCell>
                        <TableCell>{td.is_verified ? 'Yes' : 'Pending'}</TableCell>
                      </TableRow>
                    ))}
                    {!taxDecls.length && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 2, color: 'text.secondary' }}>No employee tax declarations yet (default company regime applies).</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>
        </Stack>
      )}

      {/* CREATE / EDIT DEDUCTION RULE DIALOG */}
      <Dialog open={policyOpen} onClose={() => setPolicyOpen(false)} fullWidth maxWidth="md">
        <DialogTitle sx={{ fontWeight: 800 }}>{editingId ? 'Edit Deduction Policy' : 'Create Deduction Policy'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField fullWidth size="small" label="Deduction Name" value={policyForm.name} onChange={(e) => setPolicyForm({ ...policyForm, name: e.target.value })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField fullWidth size="small" select label="Category" value={policyForm.category} onChange={(e) => setPolicyForm({ ...policyForm, category: e.target.value })}>
                {['attendance', 'leave', 'statutory', 'loan', 'advance', 'other'].map((x) => <MenuItem key={x} value={x}>{x.toUpperCase()}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid size={{ xs: 12 }}>
              <TextField fullWidth size="small" label="Policy Description & Explanation" value={policyForm.description || ''} onChange={(e) => setPolicyForm({ ...policyForm, description: e.target.value })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField fullWidth size="small" select label="Calculation Method" value={policyForm.calculation_type} onChange={(e) => setPolicyForm({ ...policyForm, calculation_type: e.target.value })}>
                {CALC_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
              </TextField>
            </Grid>
            {policyForm.calculation_type === 'formula' ? (
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField fullWidth size="small" label="Safe Formula Expression" placeholder="e.g. basic * 0.02 + 100" value={policyForm.formula_expression || ''} onChange={(e) => setPolicyForm({ ...policyForm, formula_expression: e.target.value })} helperText="Vars: basic, gross, eligible, daily_rate, present_days, absent_days, half_days, lwp_days, late_minutes" />
              </Grid>
            ) : (
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField fullWidth size="small" type="number" label="Calculation Value" value={policyForm.calculation_value} onChange={(e) => setPolicyForm({ ...policyForm, calculation_value: e.target.value })} />
              </Grid>
            )}

            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" type="date" label="Effective From" slotProps={{ inputLabel: { shrink: true } }} value={policyForm.effective_from} onChange={(e) => setPolicyForm({ ...policyForm, effective_from: e.target.value })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" type="date" label="Effective To (optional)" slotProps={{ inputLabel: { shrink: true } }} value={policyForm.effective_to || ''} onChange={(e) => setPolicyForm({ ...policyForm, effective_to: e.target.value })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" type="number" label="Max Monthly Deduction (₹)" value={policyForm.max_monthly_amount ?? ''} onChange={(e) => setPolicyForm({ ...policyForm, max_monthly_amount: e.target.value })} />
            </Grid>

            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" select label="Frequency" value={policyForm.frequency} onChange={(e) => setPolicyForm({ ...policyForm, frequency: e.target.value })}>
                <MenuItem value="monthly">Monthly Recurring</MenuItem>
                <MenuItem value="per_event">Per Event</MenuItem>
                <MenuItem value="one_time">One-Time</MenuItem>
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" select label="Application Mode" value={String(policyForm.automatic)} onChange={(e) => setPolicyForm({ ...policyForm, automatic: e.target.value === 'true' })}>
                <MenuItem value="true">Automatic in Payroll</MenuItem>
                <MenuItem value="false">Manual Application</MenuItem>
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" select label="Approval Required" value={String(policyForm.approval_required)} onChange={(e) => setPolicyForm({ ...policyForm, approval_required: e.target.value === 'true' })}>
                <MenuItem value="false">No</MenuItem>
                <MenuItem value="true">Yes</MenuItem>
              </TextField>
            </Grid>

            <Grid size={{ xs: 12 }}><Divider><Typography variant="caption">Targeting (Leave Empty for All Employees)</Typography></Divider></Grid>

            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" select SelectProps={{ multiple: true }} label="Departments" value={policyForm.department_ids || []} onChange={(e) => setPolicyForm({ ...policyForm, department_ids: e.target.value })}>
                {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" select SelectProps={{ multiple: true }} label="Designations" value={policyForm.designation_ids || []} onChange={(e) => setPolicyForm({ ...policyForm, designation_ids: e.target.value })}>
                {designations.map((d) => <MenuItem key={d.id} value={d.id}>{d.title}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField fullWidth size="small" select label="Employee Group" value={policyForm.employee_group || ''} onChange={(e) => setPolicyForm({ ...policyForm, employee_group: e.target.value })}>
                <MenuItem value="">All Groups</MenuItem>
                <MenuItem value="full_time">Full Time</MenuItem>
                <MenuItem value="part_time">Part Time</MenuItem>
                <MenuItem value="contract">Contract</MenuItem>
                <MenuItem value="intern">Intern</MenuItem>
              </TextField>
            </Grid>
            <Grid size={{ xs: 12 }}>
              <TextField fullWidth size="small" select SelectProps={{ multiple: true }} label="Specific Employees" value={policyForm.employee_ids || []} onChange={(e) => setPolicyForm({ ...policyForm, employee_ids: e.target.value })}>
                {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.employee_code})</MenuItem>)}
              </TextField>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button color="info" startIcon={<Preview />} onClick={() => previewRuleImpact(policyForm)}>Preview Monthly Impact</Button>
          <Box sx={{ flex: 1 }} />
          <Button onClick={() => setPolicyOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={savePolicy}>Save Policy</Button>
        </DialogActions>
      </Dialog>

      {/* RULE IMPACT PREVIEW MODAL */}
      <Dialog open={previewOpen} onClose={() => setPreviewOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Rule Impact Preview (Simulated — Not Saved)</DialogTitle>
        <DialogContent dividers>
          {previewResult && (
            <>
              <Alert severity="info" sx={{ mb: 2 }}>
                Affected Active Employees: <strong>{previewResult.affected_count}</strong> &nbsp;|&nbsp; Estimated Monthly Impact: <strong>{fmtMoney(previewResult.total_monthly_impact)}</strong>
              </Alert>
              <Table size="small">
                <TableHead>
                  <TableRow><TableCell>Employee</TableCell><TableCell>Department</TableCell><TableCell>Formula</TableCell><TableCell align="right">Est. Deduction</TableCell></TableRow>
                </TableHead>
                <TableBody>
                  {previewResult.affected_employees.map((emp) => (
                    <TableRow key={emp.employee_id}>
                      <TableCell>{emp.employee_name} ({emp.employee_code})</TableCell>
                      <TableCell>{emp.department_name}</TableCell>
                      <TableCell>{emp.formula_text}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700, color: 'error.main' }}>{fmtMoney(emp.calculated_amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setPreviewOpen(false)}>Close</Button></DialogActions>
      </Dialog>

      {/* POLICY AUDIT & GENERATED HISTORY MODAL */}
      <Dialog open={auditModal.open} onClose={() => setAuditModal({ ...auditModal, open: false })} maxWidth="md" fullWidth>
        <DialogTitle fontWeight={700}>Policy Audit & Deduction History — {auditModal.policy?.name}</DialogTitle>
        <DialogContent dividers>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Change Audit Trail</Typography>
          <Table size="small" sx={{ mb: 3 }}>
            <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Action</TableCell><TableCell>Actor</TableCell></TableRow></TableHead>
            <TableBody>
              {(auditModal.data?.audit || []).map((a) => (
                <TableRow key={a.id}><TableCell>{new Date(a.created_at).toLocaleString()}</TableCell><TableCell>{a.action}</TableCell><TableCell>{a.actor_email || a.actor_id}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Deductions Generated by Rule</Typography>
          <Table size="small">
            <TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Period</TableCell><TableCell>Formula</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
            <TableBody>
              {(auditModal.data?.generated || []).map((g) => (
                <TableRow key={g.id}><TableCell>{g.first_name} {g.last_name}</TableCell><TableCell>{g.payroll_month}/{g.payroll_year}</TableCell><TableCell>{g.formula_text}</TableCell><TableCell align="right">{fmtMoney(g.calculated_amount)}</TableCell></TableRow>
              ))}
              {!auditModal.data?.generated?.length && <TableRow><TableCell colSpan={4} align="center">No payroll deductions generated by this rule yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </DialogContent>
        <DialogActions><Button onClick={() => setAuditModal({ ...auditModal, open: false })}>Close</Button></DialogActions>
      </Dialog>

      {/* CREATE LOAN DIALOG */}
      <Dialog open={loanDialog} onClose={() => setLoanDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Create Employee Loan</DialogTitle>
        <DialogContent>
          <TextField fullWidth size="small" select margin="dense" label="Employee" value={loanForm.employee_id} onChange={(e) => setLoanForm({ ...loanForm, employee_id: e.target.value })}>
            {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.employee_code})</MenuItem>)}
          </TextField>
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Principal (₹)" value={loanForm.principal_amount} onChange={(e) => setLoanForm({ ...loanForm, principal_amount: e.target.value })} /></Grid>
            <Grid size={{ xs: 3 }}><TextField fullWidth size="small" type="number" label="Interest (%)" value={loanForm.interest_rate} onChange={(e) => setLoanForm({ ...loanForm, interest_rate: e.target.value })} /></Grid>
            <Grid size={{ xs: 3 }}><TextField fullWidth size="small" type="number" label="EMI Count" value={loanForm.emi_count} onChange={(e) => setLoanForm({ ...loanForm, emi_count: e.target.value })} /></Grid>
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="date" label="Start Date" slotProps={{ inputLabel: { shrink: true } }} value={loanForm.loan_start_date} onChange={(e) => setLoanForm({ ...loanForm, loan_start_date: e.target.value })} /></Grid>
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" label="Recovery Month" value={loanForm.recovery_start_month} onChange={(e) => setLoanForm({ ...loanForm, recovery_start_month: e.target.value })} /></Grid>
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" label="Recovery Year" value={loanForm.recovery_start_year} onChange={(e) => setLoanForm({ ...loanForm, recovery_start_year: e.target.value })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setLoanDialog(false)}>Cancel</Button><Button variant="contained" onClick={createLoan}>Save Loan</Button></DialogActions>
      </Dialog>

      {/* LOAN REPAYMENT LEDGER */}
      <Dialog open={repaymentModal.open} onClose={() => setRepaymentModal({ open: false, loan: null, rows: [] })} maxWidth="sm" fullWidth>
        <DialogTitle>Repayment Ledger — {repaymentModal.loan?.loan_reference}</DialogTitle>
        <DialogContent>
          <Table size="small">
            <TableHead><TableRow><TableCell>Period</TableCell><TableCell>Type</TableCell><TableCell>Status</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
            <TableBody>
              {repaymentModal.rows.map((r) => (
                <TableRow key={r.id}><TableCell>{r.cycle_month ? `${r.cycle_month}/${r.cycle_year}` : new Date(r.created_at).toLocaleDateString()}</TableCell><TableCell>{r.repayment_type}</TableCell><TableCell>{r.status}</TableCell><TableCell align="right">{fmtMoney(r.amount)}</TableCell></TableRow>
              ))}
              {!repaymentModal.rows.length && <TableRow><TableCell colSpan={4} align="center">No repayments posted yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </DialogContent>
        <DialogActions><Button onClick={() => setRepaymentModal({ open: false, loan: null, rows: [] })}>Close</Button></DialogActions>
      </Dialog>

      {/* CREATE ADVANCE DIALOG */}
      <Dialog open={advDialog} onClose={() => setAdvDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Record Salary Advance</DialogTitle>
        <DialogContent>
          <TextField fullWidth size="small" select margin="dense" label="Employee" value={advForm.employee_id} onChange={(e) => setAdvForm({ ...advForm, employee_id: e.target.value })}>
            {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.employee_code})</MenuItem>)}
          </TextField>
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid size={{ xs: 6 }}><TextField fullWidth size="small" type="number" label="Advance Amount (₹)" value={advForm.advance_amount} onChange={(e) => setAdvForm({ ...advForm, advance_amount: e.target.value })} /></Grid>
            <Grid size={{ xs: 6 }}>
              <TextField fullWidth size="small" select label="Recovery Schedule" value={advForm.recovery_schedule} onChange={(e) => setAdvForm({ ...advForm, recovery_schedule: e.target.value })}>
                <MenuItem value="single">Single Payroll Recovery</MenuItem>
                <MenuItem value="installments">Monthly Installments</MenuItem>
              </TextField>
            </Grid>
            {advForm.recovery_schedule === 'installments' && (
              <Grid size={{ xs: 12 }}><TextField fullWidth size="small" type="number" label="Installment Amount (₹/month)" value={advForm.installment_amount} onChange={(e) => setAdvForm({ ...advForm, installment_amount: e.target.value })} /></Grid>
            )}
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="date" label="Approval Date" slotProps={{ inputLabel: { shrink: true } }} value={advForm.approval_date} onChange={(e) => setAdvForm({ ...advForm, approval_date: e.target.value })} /></Grid>
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" label="Recovery Month" value={advForm.recovery_start_month} onChange={(e) => setAdvForm({ ...advForm, recovery_start_month: e.target.value })} /></Grid>
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" label="Recovery Year" value={advForm.recovery_start_year} onChange={(e) => setAdvForm({ ...advForm, recovery_start_year: e.target.value })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setAdvDialog(false)}>Cancel</Button><Button variant="contained" onClick={createAdvance}>Save Advance</Button></DialogActions>
      </Dialog>

      {/* TAX DECLARATION DIALOG */}
      <Dialog open={taxDialog} onClose={() => setTaxDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Employee Tax Declaration</DialogTitle>
        <DialogContent>
          <TextField fullWidth size="small" select margin="dense" label="Employee" value={taxForm.employee_id} onChange={(e) => setTaxForm({ ...taxForm, employee_id: e.target.value })}>
            {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.employee_code})</MenuItem>)}
          </TextField>
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid size={{ xs: 6 }}><TextField fullWidth size="small" label="Financial Year" value={taxForm.financial_year} onChange={(e) => setTaxForm({ ...taxForm, financial_year: e.target.value })} /></Grid>
            <Grid size={{ xs: 6 }}>
              <TextField fullWidth size="small" select label="Tax Regime" value={taxForm.tax_regime} onChange={(e) => setTaxForm({ ...taxForm, tax_regime: e.target.value })}>
                <MenuItem value="new">New Regime</MenuItem>
                <MenuItem value="old">Old Regime</MenuItem>
              </TextField>
            </Grid>
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" label="Section 80C" value={taxForm.section_80c} onChange={(e) => setTaxForm({ ...taxForm, section_80c: Number(e.target.value) })} /></Grid>
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" label="Section 80D" value={taxForm.section_80d} onChange={(e) => setTaxForm({ ...taxForm, section_80d: Number(e.target.value) })} /></Grid>
            <Grid size={{ xs: 4 }}><TextField fullWidth size="small" type="number" label="HRA Exemption" value={taxForm.hra_exemption} onChange={(e) => setTaxForm({ ...taxForm, hra_exemption: Number(e.target.value) })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setTaxDialog(false)}>Cancel</Button><Button variant="contained" onClick={saveTaxDecl}>Save Declaration</Button></DialogActions>
      </Dialog>

      <Snackbar open={snack.open} autoHideDuration={5000} onClose={() => setSnack({ ...snack, open: false })} anchorOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <Alert severity={snack.sev} variant="filled">{snack.msg}</Alert>
      </Snackbar>
    </Box>
  );
}
