import { useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Button, Grid, TextField,
  MenuItem, FormControlLabel, Switch, Alert, Snackbar, Divider,
  InputAdornment, CircularProgress, Skeleton,
} from '@mui/material';
import { Save, Settings, Info, Verified, Draw, CloudUpload, Delete } from '@mui/icons-material';
import { apiRequest } from '../../../lib/api';

const SALARY_CYCLES = [
  { value: 'monthly',   label: 'Monthly (most common)' },
  { value: 'biweekly',  label: 'Bi-weekly (every 2 weeks)' },
  { value: 'weekly',    label: 'Weekly' },
];

const DAY_OPTIONS = Array.from({ length: 31 }, (_, i) => i + 1);

export default function PayrollSettings() {
  const [settings, setSettings] = useState({
    salary_cycle: 'monthly',
    payroll_start_day: 1,
    payroll_end_day: 31,
    salary_payout_day: 5,
    working_days_rule: 26,
    overtime_rate: 1.5,
    late_penalty_enabled: true,
    company_seal_url: '',
    authorized_signature_url: '',
  });
  const [loading, setLoading]   = useState(true);
  const [saving,  setSaving]    = useState(false);
  const [snack,   setSnack]     = useState({ open: false, msg: '', sev: 'success' });

  useEffect(() => {
    apiRequest('/payroll/settings')
      .then(data => setSettings(prev => ({ ...prev, ...data })))
      .catch(e => setSnack({ open: true, msg: e.message, sev: 'error' }))
      .finally(() => setLoading(false));
  }, []);

  const handleChange = (key, value) => setSettings(prev => ({ ...prev, [key]: value }));

  const handleSealUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('company_seal', file);
      const res = await apiRequest('/organization/companies', { method: 'PATCH', body: formData });
      if (res.company_seal_url) {
        handleChange('company_seal_url', res.company_seal_url);
        setSnack({ open: true, msg: 'Company seal uploaded successfully!', sev: 'success' });
      }
    } catch (err) {
      setSnack({ open: true, msg: err.message, sev: 'error' });
    }
  };

  const handleSignatureUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('authorized_signature', file);
      const res = await apiRequest('/organization/companies', { method: 'PATCH', body: formData });
      if (res.authorized_signature_url) {
        handleChange('authorized_signature_url', res.authorized_signature_url);
        setSnack({ open: true, msg: 'Authorized signature uploaded successfully!', sev: 'success' });
      }
    } catch (err) {
      setSnack({ open: true, msg: err.message, sev: 'error' });
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const data = await apiRequest('/payroll/settings', { method: 'PUT', body: settings });
      setSettings(prev => ({ ...prev, ...data }));
      setSnack({ open: true, msg: 'Payroll settings saved successfully!', sev: 'success' });
    } catch (e) {
      setSnack({ open: true, msg: e.message, sev: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const Field = ({ label, children, hint }) => (
    <Box>
      <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>{label}</Typography>
      {children}
      {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
    </Box>
  );

  if (loading) {
    return (
      <Box sx={{ p: 4 }}>
        {[1,2,3,4].map(i => <Skeleton key={i} height={60} sx={{ mb: 2 }} />)}
      </Box>
    );
  }

  return (
    <Box sx={{ p: { xs: 2, md: 4 }, bgcolor: '#F8FAFC', minHeight: '100vh' }}>
      <Box sx={{ mb: 4 }}>
        <Typography variant="h4" fontWeight={800} sx={{ color: '#0F172A', mb: 0.5 }}>
          Payroll Settings
        </Typography>
        <Typography color="text.secondary">
          Configure salary cycle, payout dates, and working day rules for your company
        </Typography>
      </Box>

      <Grid container spacing={3}>
        {/* Salary Cycle */}
        <Grid size={{ xs: 12, md: 8 }}>
          <Card sx={{ borderRadius: 3, mb: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 3 }}>
                <Settings sx={{ color: '#6366F1' }} />
                <Typography variant="h6" fontWeight={700}>Salary Cycle</Typography>
              </Box>
              <Divider sx={{ mb: 3 }} />

              <Grid container spacing={3}>
                <Grid size={{ xs: 12 }}>
                  <Field label="Salary Cycle Type" hint="How often employees are paid">
                    <TextField
                      select fullWidth size="small" value={settings.salary_cycle}
                      onChange={e => handleChange('salary_cycle', e.target.value)}
                    >
                      {SALARY_CYCLES.map(o => (
                        <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>
                      ))}
                    </TextField>
                  </Field>
                </Grid>

                <Grid size={{ xs: 12, sm: 4 }}>
                  <Field label="Payroll Period Start Day" hint="Day of month period starts">
                    <TextField
                      select fullWidth size="small" value={settings.payroll_start_day}
                      onChange={e => handleChange('payroll_start_day', Number(e.target.value))}
                    >
                      {DAY_OPTIONS.map(d => <MenuItem key={d} value={d}>{d}</MenuItem>)}
                    </TextField>
                  </Field>
                </Grid>

                <Grid size={{ xs: 12, sm: 4 }}>
                  <Field label="Payroll Period End Day" hint="Day of month period ends">
                    <TextField
                      select fullWidth size="small" value={settings.payroll_end_day}
                      onChange={e => handleChange('payroll_end_day', Number(e.target.value))}
                    >
                      {DAY_OPTIONS.map(d => <MenuItem key={d} value={d}>{d}</MenuItem>)}
                    </TextField>
                  </Field>
                </Grid>

                <Grid size={{ xs: 12, sm: 4 }}>
                  <Field label="Salary Payout Day" hint="Day salaries are disbursed">
                    <TextField
                      select fullWidth size="small" value={settings.salary_payout_day}
                      onChange={e => handleChange('salary_payout_day', Number(e.target.value))}
                    >
                      {DAY_OPTIONS.map(d => <MenuItem key={d} value={d}>{d}</MenuItem>)}
                    </TextField>
                  </Field>
                </Grid>
              </Grid>
            </CardContent>
          </Card>

          {/* Calculation Rules */}
          <Card sx={{ borderRadius: 3, mb: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 3 }}>
                <Info sx={{ color: '#0D9488' }} />
                <Typography variant="h6" fontWeight={700}>Calculation Rules</Typography>
              </Box>
              <Divider sx={{ mb: 3 }} />

              <Grid container spacing={3}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Field label="Working Days Per Month" hint="Used to calculate per-day salary rate">
                    <TextField
                      fullWidth size="small" type="number"
                      value={settings.working_days_rule}
                      onChange={e => handleChange('working_days_rule', Number(e.target.value))}
                      InputProps={{ inputProps: { min: 20, max: 31 } }}
                    />
                  </Field>
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <Field label="Overtime Rate Multiplier" hint="e.g. 1.5 = 1.5× daily rate per hour">
                    <TextField
                      fullWidth size="small" type="number"
                      value={settings.overtime_rate}
                      onChange={e => handleChange('overtime_rate', Number(e.target.value))}
                      InputProps={{
                        startAdornment: <InputAdornment position="start">×</InputAdornment>,
                        inputProps: { min: 1, max: 3, step: 0.5 },
                      }}
                    />
                  </Field>
                </Grid>

                <Grid size={{ xs: 12 }}>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={settings.late_penalty_enabled}
                        onChange={e => handleChange('late_penalty_enabled', e.target.checked)}
                        color="primary"
                      />
                    }
                    label={
                      <Box>
                        <Typography variant="body2" fontWeight={600}>Enable Late Penalty Deductions</Typography>
                        <Typography variant="caption" color="text.secondary">
                          Deduct based on late_penalty_per_minute from shift configuration
                        </Typography>
                      </Box>
                    }
                  />
                </Grid>
              </Grid>
            </CardContent>
          </Card>

          {/* Payslip Branding: Seal & Authorized Signature */}
          <Card sx={{ borderRadius: 3, mb: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 3 }}>
                <Verified sx={{ color: '#0A2540' }} />
                <Typography variant="h6" fontWeight={700}>Salary Slip Seal & Authorized Signature</Typography>
              </Box>
              <Divider sx={{ mb: 3 }} />

              <Grid container spacing={3}>
                {/* Company Seal */}
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>Company Official Seal</Typography>
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                    PNG/SVG with transparent background recommended. Rendered on the bottom-left of the salary slip.
                  </Typography>

                  <Box sx={{
                    border: '2px dashed #cbd5e1',
                    borderRadius: 2,
                    p: 2,
                    textAlign: 'center',
                    bgcolor: '#f8fafc',
                    minHeight: 130,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                    {settings.company_seal_url ? (
                      <>
                        <img
                          src={settings.company_seal_url}
                          alt="Company Seal"
                          style={{ maxHeight: 75, maxWidth: '100%', objectFit: 'contain', marginBottom: 8 }}
                        />
                        <Button
                          size="small"
                          color="error"
                          startIcon={<Delete />}
                          onClick={() => handleChange('company_seal_url', '')}
                        >
                          Remove Seal
                        </Button>
                      </>
                    ) : (
                      <Button
                        component="label"
                        variant="outlined"
                        size="small"
                        startIcon={<CloudUpload />}
                        sx={{ borderRadius: 2 }}
                      >
                        Upload Seal Image
                        <input
                          type="file"
                          hidden
                          accept="image/*"
                          onChange={handleSealUpload}
                        />
                      </Button>
                    )}
                  </Box>
                </Grid>

                {/* Authorized Signature */}
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>Authorized Signature</Typography>
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                    PNG with transparent background. Rendered above "Authorized Signatory" on the bottom-right.
                  </Typography>

                  <Box sx={{
                    border: '2px dashed #cbd5e1',
                    borderRadius: 2,
                    p: 2,
                    textAlign: 'center',
                    bgcolor: '#f8fafc',
                    minHeight: 130,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                    {settings.authorized_signature_url ? (
                      <>
                        <img
                          src={settings.authorized_signature_url}
                          alt="Authorized Signature"
                          style={{ maxHeight: 60, maxWidth: '100%', objectFit: 'contain', marginBottom: 8 }}
                        />
                        <Button
                          size="small"
                          color="error"
                          startIcon={<Delete />}
                          onClick={() => handleChange('authorized_signature_url', '')}
                        >
                          Remove Signature
                        </Button>
                      </>
                    ) : (
                      <Button
                        component="label"
                        variant="outlined"
                        size="small"
                        startIcon={<Draw />}
                        sx={{ borderRadius: 2 }}
                      >
                        Upload Signature Image
                        <input
                          type="file"
                          hidden
                          accept="image/*"
                          onChange={handleSignatureUpload}
                        />
                      </Button>
                    )}
                  </Box>
                </Grid>
              </Grid>
            </CardContent>
          </Card>

          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              variant="contained" size="large"
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <Save />}
              onClick={handleSave} disabled={saving}
              sx={{ borderRadius: 2, px: 4, fontWeight: 700 }}
            >
              {saving ? 'Saving…' : 'Save Settings'}
            </Button>
          </Box>
        </Grid>

        {/* Info & Deduction Control Shortcuts Panel */}
        <Grid size={{ xs: 12, md: 4 }}>
          <Card sx={{ borderRadius: 3, mb: 3, border: '1px solid #C7D2FE', bgcolor: '#EEF2FF' }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} sx={{ mb: 1, color: '#3730A3' }}>
                Deduction Management & Simulator
              </Typography>
              <Typography variant="body2" color="text.secondary" paragraph>
                Manage LWP formula divisors, Half-Day %, Late/Early ladders, Loans, Salary Advances, and Indian Statutory (PF, ESI, PT, TDS) rules.
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                <Button variant="contained" href="/app/payroll/deductions" sx={{ fontWeight: 700 }}>
                  Open Deduction Management
                </Button>
                <Button variant="outlined" href="/app/payroll/simulator" sx={{ fontWeight: 700 }}>
                  Open Preview & What-If Simulator
                </Button>
              </Box>
            </CardContent>
          </Card>

          <Card sx={{ borderRadius: 3, bgcolor: '#F0FDF4', border: '1px solid #BBF7D0' }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} sx={{ mb: 2, color: '#065F46' }}>
                Centralized Deduction Rules
              </Typography>
              <Typography variant="body2" color="text.secondary" paragraph>
                <strong>LWP &amp; Attendance Rate</strong> = Selected Salary Basis ÷ Selected Divisor (Calendar / 30 / Working Days / Custom)
              </Typography>
              <Typography variant="body2" color="text.secondary" paragraph>
                <strong>Zero Double Deductions:</strong> Each attendance/LWP date is reconciled once so Half-Day, Absent, and LWP never stack on the same event.
              </Typography>
              <Alert severity="info" sx={{ mt: 2, borderRadius: 2 }}>
                Policy edits apply only to future or draft cycles. Approved payroll snapshots remain locked.
              </Alert>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Snackbar
        open={snack.open} autoHideDuration={5000}
        onClose={() => setSnack(p => ({ ...p, open: false }))}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Alert severity={snack.sev} variant="filled" sx={{ borderRadius: 2 }}>
          {snack.msg}
        </Alert>
      </Snackbar>
    </Box>
  );
}
