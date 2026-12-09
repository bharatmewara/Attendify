import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  Tab,
  TextField,
  Tooltip,
  Typography,
  Paper,
  Snackbar,
  Stack,
} from '@mui/material';
import { Add, Delete, Edit, CalendarMonth, PlaylistAdd, EventRepeat } from '@mui/icons-material';
import { apiRequest } from '../../lib/api';

const defaultForm = { name: '', holiday_date: '', description: '' };
const WEEKDAY_LIST = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const shellCardSx = {
  borderRadius: 3,
  boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function HolidayManagement() {
  const [holidays, setHolidays] = useState([]);
  const [openDialog, setOpenDialog] = useState(false);
  const [dialogTab, setDialogTab] = useState(0); // 0 = Single, 1 = Multiple
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(defaultForm);
  const [bulkHolidays, setBulkHolidays] = useState([
    { name: '', holiday_date: '', description: '' },
    { name: '', holiday_date: '', description: '' },
  ]);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [weekoffRule, setWeekoffRule] = useState({
    weekly_off_days: ['Sunday'],
    saturday_policy: 'all_working',
  });
  const [weekoffOverrides, setWeekoffOverrides] = useState([]);
  const [overrideForm, setOverrideForm] = useState({
    override_date: '',
    day_type: 'week_off',
    title: '',
  });
  const year = new Date().getFullYear();

  const loadHolidays = async () => {
    try {
      const [data, woCfg] = await Promise.all([
        apiRequest(`/holidays?year=${year}`),
        apiRequest('/holidays/weekoff-config').catch(() => null),
      ]);
      setHolidays(data || []);
      if (woCfg?.rule) {
        setWeekoffRule({
          weekly_off_days: Array.isArray(woCfg.rule.weekly_off_days) ? woCfg.rule.weekly_off_days : ['Sunday'],
          saturday_policy: woCfg.rule.saturday_policy || 'all_working',
        });
      }
      setWeekoffOverrides(Array.isArray(woCfg?.overrides) ? woCfg.overrides : []);
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  useEffect(() => { loadHolidays(); }, []);

  const handleToggleWeekoffDay = (day) => {
    setWeekoffRule((prev) => {
      const exists = prev.weekly_off_days.includes(day);
      return {
        ...prev,
        weekly_off_days: exists
          ? prev.weekly_off_days.filter((d) => d !== day)
          : [...prev.weekly_off_days, day],
      };
    });
  };

  const handleSaveWeekoffRule = async () => {
    try {
      const res = await apiRequest('/holidays/weekoff-rules', {
        method: 'PUT',
        body: weekoffRule,
      });
      setMessage({ type: 'success', text: res.message || 'Weekly off schedule saved.' });
      loadHolidays();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const handleAddWeekoffOverride = async () => {
    if (!overrideForm.override_date) {
      setMessage({ type: 'error', text: 'Please select a date for the week-off/working override.' });
      return;
    }
    try {
      const res = await apiRequest('/holidays/weekoff-overrides', {
        method: 'POST',
        body: overrideForm,
      });
      setMessage({ type: 'success', text: res.message || 'Date override declared.' });
      setOverrideForm({ override_date: '', day_type: 'week_off', title: '' });
      loadHolidays();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const handleDeclareCurrentMonthSundays = async () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const sundays = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(y, m, d);
      if (dt.getDay() === 0) {
        const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        sundays.push({
          override_date: key,
          day_type: 'week_off',
          title: 'Sunday (Declared Week Off)',
        });
      }
    }
    try {
      const res = await apiRequest('/holidays/weekoff-overrides', {
        method: 'POST',
        body: { overrides: sundays },
      });
      setMessage({ type: 'success', text: res.message || `${sundays.length} Sundays declared as Week Off.` });
      loadHolidays();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const handleDeleteOverride = async (id) => {
    try {
      await apiRequest(`/holidays/weekoff-overrides/${id}`, { method: 'DELETE' });
      setMessage({ type: 'success', text: 'Override removed.' });
      loadHolidays();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const openAdd = () => {
    setEditingId(null);
    setDialogTab(0);
    setForm(defaultForm);
    setOpenDialog(true);
  };

  const openAddMultiple = () => {
    setEditingId(null);
    setDialogTab(1);
    setBulkHolidays([
      { name: '', holiday_date: '', description: '' },
      { name: '', holiday_date: '', description: '' },
    ]);
    setOpenDialog(true);
  };

  const openEdit = (h) => {
    setEditingId(h.id);
    setDialogTab(0);
    setForm({ name: h.name, holiday_date: h.holiday_date.split('T')[0], description: h.description || '' });
    setOpenDialog(true);
  };

  const handleAddBulkRow = () => {
    setBulkHolidays((prev) => [...prev, { name: '', holiday_date: '', description: '' }]);
  };

  const handleRemoveBulkRow = (index) => {
    setBulkHolidays((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  };

  const handleBulkChange = (index, field, value) => {
    setBulkHolidays((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleSaveBulk = async () => {
    const valid = bulkHolidays.filter((h) => h.name.trim() && h.holiday_date);
    if (valid.length === 0) {
      setMessage({ type: 'error', text: 'Please fill in at least one holiday name and date.' });
      return;
    }
    try {
      const res = await apiRequest('/holidays', {
        method: 'POST',
        body: { holidays: valid },
      });
      setMessage({ type: 'success', text: `${res.count || valid.length} holiday(s) added successfully.` });
      setOpenDialog(false);
      loadHolidays();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const handleSave = async () => {
    if (dialogTab === 1 && !editingId) {
      return handleSaveBulk();
    }
    if (!form.name || !form.holiday_date) {
      setMessage({ type: 'error', text: 'Name and date are required.' });
      return;
    }
    try {
      if (editingId) {
        await apiRequest(`/holidays/${editingId}`, { method: 'PUT', body: form });
        setMessage({ type: 'success', text: 'Holiday updated.' });
      } else {
        await apiRequest('/holidays', { method: 'POST', body: form });
        setMessage({ type: 'success', text: 'Holiday added.' });
      }
      setOpenDialog(false);
      loadHolidays();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  const handleDelete = async (id) => {
    try {
      await apiRequest(`/holidays/${id}`, { method: 'DELETE' });
      setMessage({ type: 'success', text: 'Holiday deleted.' });
      setDeleteConfirm(null);
      loadHolidays();
    } catch (error) {
      setMessage({ type: 'error', text: error.message });
    }
  };

  // Group by month for visual display
  const grouped = {};
  holidays.forEach((h) => {
    const d = new Date(h.holiday_date);
    const m = d.getMonth();
    if (!grouped[m]) grouped[m] = [];
    grouped[m].push(h);
  });

  const upcoming = holidays.filter(h => new Date(h.holiday_date) >= new Date()).slice(0, 3);

  return (
    <Box sx={{ p: { xs: 2, md: 4 }, width: '100%' }}>
      {/* Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', mb: 4 }}>
        <Box>
          <Typography variant="h4" fontWeight={800}>Holiday Management</Typography>
          <Typography color="text.secondary">Manage company holidays for {year}. Employees will be notified automatically.</Typography>
        </Box>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Button
            variant="outlined"
            startIcon={<PlaylistAdd />}
            onClick={openAddMultiple}
            sx={{ borderColor: '#4f46e5', color: '#4f46e5' }}
          >
            Add Multiple Holidays
          </Button>
          <Button
            variant="contained"
            startIcon={<Add />}
            onClick={openAdd}
            sx={{ bgcolor: '#4f46e5', '&:hover': { bgcolor: '#4338ca' } }}
          >
            Add Holiday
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

      {/* Upcoming Holidays Banner */}
      {upcoming.length > 0 && (
        <Card sx={{ ...shellCardSx, mb: 4, background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)', color: '#fff' }}>
          <CardContent sx={{ p: 3 }}>
            <Typography variant="h6" fontWeight={700} sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
              <CalendarMonth /> Upcoming Holidays
            </Typography>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
              {upcoming.map((h) => {
                const d = new Date(h.holiday_date);
                const daysLeft = Math.ceil((d - new Date()) / (1000 * 60 * 60 * 24));
                return (
                  <Paper key={h.id} sx={{ p: 2, borderRadius: 2, minWidth: 160, bgcolor: 'rgba(255,255,255,0.15)', backdropFilter: 'blur(6px)', border: '1px solid rgba(255,255,255,0.2)' }}>
                    <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.7)', display: 'block' }}>
                      {d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
                    </Typography>
                    <Typography variant="subtitle1" fontWeight={700} sx={{ color: '#fff' }}>{h.name}</Typography>
                    <Chip size="small" label={daysLeft === 0 ? 'Today!' : `In ${daysLeft} days`} sx={{ mt: 0.5, bgcolor: 'rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.7rem' }} />
                  </Paper>
                );
              })}
            </Box>
          </CardContent>
        </Card>
      )}

      {/* Sundays & Week-Off Management */}
      <Card sx={{ ...shellCardSx, mb: 4 }}>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
            <Box>
              <Typography variant="h6" fontWeight={800} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <EventRepeat color="primary" /> Sundays & Weekly Off Management
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Configure company weekly offs, Saturday policy, or declare specific Sundays / dates as Week Off or Working Day.
              </Typography>
            </Box>
            <Button size="small" variant="outlined" onClick={handleDeclareCurrentMonthSundays} sx={{ borderRadius: 2, fontWeight: 700 }}>
              Declare This Month&apos;s Sundays as Week Off
            </Button>
          </Stack>

          <Grid container spacing={3}>
            <Grid item xs={12} md={6}>
              <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5, height: '100%' }}>
                <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1.5 }}>
                  Company Weekly Off Schedule
                </Typography>
                <Stack direction="row" flexWrap="wrap" gap={0.5} sx={{ mb: 2 }}>
                  {WEEKDAY_LIST.map((day) => (
                    <FormControlLabel
                      key={day}
                      control={
                        <Checkbox
                          size="small"
                          checked={weekoffRule.weekly_off_days.includes(day)}
                          onChange={() => handleToggleWeekoffDay(day)}
                        />
                      }
                      label={<Typography variant="body2">{day.slice(0, 3)}</Typography>}
                      sx={{ mr: 1.5 }}
                    />
                  ))}
                </Stack>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label="Saturday Off Policy"
                  value={weekoffRule.saturday_policy}
                  onChange={(e) => setWeekoffRule((prev) => ({ ...prev, saturday_policy: e.target.value }))}
                  sx={{ mb: 2 }}
                >
                  <MenuItem value="all_working">All Saturdays Working (unless checked above)</MenuItem>
                  <MenuItem value="all_off">All Saturdays Weekly Off</MenuItem>
                  <MenuItem value="2nd_and_4th_off">2nd &amp; 4th Saturdays Weekly Off</MenuItem>
                  <MenuItem value="1st_and_3rd_off">1st &amp; 3rd Saturdays Weekly Off</MenuItem>
                </TextField>
                <Button variant="contained" size="small" onClick={handleSaveWeekoffRule} sx={{ bgcolor: '#4f46e5', fontWeight: 700 }}>
                  Save Weekly Off Schedule
                </Button>
              </Paper>
            </Grid>

            <Grid item xs={12} md={6}>
              <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5, height: '100%' }}>
                <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1.5 }}>
                  Declare Specific Week Off or Working Sunday
                </Typography>
                <Grid container spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
                  <Grid item xs={12} sm={4}>
                    <TextField
                      fullWidth
                      size="small"
                      type="date"
                      label="Date"
                      value={overrideForm.override_date}
                      onChange={(e) => setOverrideForm((prev) => ({ ...prev, override_date: e.target.value }))}
                      slotProps={{ inputLabel: { shrink: true } }}
                    />
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField
                      select
                      fullWidth
                      size="small"
                      label="Type"
                      value={overrideForm.day_type}
                      onChange={(e) => setOverrideForm((prev) => ({ ...prev, day_type: e.target.value }))}
                    >
                      <MenuItem value="week_off">Declare Week Off</MenuItem>
                      <MenuItem value="working_day">Declare Working Day (Override Sunday/Off)</MenuItem>
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField
                      fullWidth
                      size="small"
                      label="Title / Note"
                      placeholder="e.g. Sunday Off"
                      value={overrideForm.title}
                      onChange={(e) => setOverrideForm((prev) => ({ ...prev, title: e.target.value }))}
                    />
                  </Grid>
                </Grid>
                <Button variant="outlined" size="small" onClick={handleAddWeekoffOverride} sx={{ fontWeight: 700, mb: 2 }}>
                  Declare Date Override
                </Button>

                {weekoffOverrides.length > 0 && (
                  <TableContainer sx={{ maxHeight: 165 }}>
                    <Table size="small" stickyHeader>
                      <TableHead>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 700 }}>Date</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Type</TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Title</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>Action</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {weekoffOverrides.map((ov) => (
                          <TableRow key={ov.id} hover>
                            <TableCell>{String(ov.override_date).split('T')[0]}</TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={ov.day_type === 'working_day' ? 'Working Day' : 'Week Off'}
                                color={ov.day_type === 'working_day' ? 'primary' : 'default'}
                                sx={{ fontWeight: 700, height: 22 }}
                              />
                            </TableCell>
                            <TableCell>{ov.title || '—'}</TableCell>
                            <TableCell align="right">
                              <IconButton size="small" color="error" onClick={() => handleDeleteOverride(ov.id)}>
                                <Delete fontSize="small" />
                              </IconButton>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Paper>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Holidays Table */}
      <Card sx={{ ...shellCardSx }}>
        <CardContent sx={{ p: 0 }}>
          <Box sx={{ px: 3, py: 2.5, borderBottom: '1px solid rgba(0,0,0,0.06)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="h6" fontWeight={700}>All Holidays — {year}</Typography>
            <Chip label={`${holidays.length} holidays`} color="primary" variant="outlined" />
          </Box>
          <TableContainer component={Paper} elevation={0}>
            <Table>
              <TableHead>
                <TableRow sx={{ bgcolor: 'rgba(0,0,0,0.02)' }}>
                  <TableCell sx={{ fontWeight: 700 }}>Date</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Day</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Holiday Name</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Description</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {holidays.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} align="center" sx={{ py: 6 }}>
                      <Typography color="text.secondary">No holidays added yet. Click "Add Holiday" to get started.</Typography>
                    </TableCell>
                  </TableRow>
                ) : holidays.map((h) => {
                  const d = new Date(h.holiday_date);
                  const isPast = d < new Date();
                  const isToday = d.toLocaleDateString('en-CA') === new Date().toLocaleDateString('en-CA');
                  return (
                    <TableRow key={h.id} hover sx={{ bgcolor: isToday ? 'rgba(79,70,229,0.04)' : undefined }}>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                          <Box sx={{ width: 40, height: 40, borderRadius: 2, bgcolor: isPast ? 'grey.100' : '#4f46e5', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                            <Typography variant="caption" sx={{ color: isPast ? 'text.secondary' : 'rgba(255,255,255,0.8)', fontSize: '0.6rem', lineHeight: 1 }}>{MONTH_NAMES[d.getMonth()]}</Typography>
                            <Typography variant="subtitle2" sx={{ color: isPast ? 'text.primary' : '#fff', fontWeight: 800, lineHeight: 1 }}>{d.getDate()}</Typography>
                          </Box>
                        </Box>
                      </TableCell>
                      <TableCell>{d.toLocaleDateString('en-GB', { weekday: 'long' })}</TableCell>
                      <TableCell sx={{ fontWeight: 600 }}>{h.name}</TableCell>
                      <TableCell sx={{ color: 'text.secondary' }}>{h.description || '—'}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={isToday ? 'Today' : isPast ? 'Past' : 'Upcoming'}
                          color={isToday ? 'primary' : isPast ? 'default' : 'success'}
                          variant={isPast ? 'outlined' : 'filled'}
                          sx={{ fontWeight: 600 }}
                        />
                      </TableCell>
                      <TableCell>
                        <Box sx={{ display: 'flex', gap: 0.5 }}>
                          <Tooltip title="Edit">
                            <IconButton size="small" onClick={() => openEdit(h)}>
                              <Edit fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Delete">
                            <IconButton size="small" color="error" onClick={() => setDeleteConfirm(h)}>
                              <Delete fontSize="small" />
                            </IconButton>
                          </Tooltip>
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

      {/* Add/Edit Dialog */}
      <Dialog
        open={openDialog}
        onClose={() => setOpenDialog(false)}
        maxWidth={dialogTab === 1 && !editingId ? 'md' : 'sm'}
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 700 }}>
          {editingId ? 'Edit Holiday' : dialogTab === 1 ? 'Add Multiple Holidays' : 'Add New Holiday'}
        </DialogTitle>
        <DialogContent>
          {!editingId && (
            <Tabs
              value={dialogTab}
              onChange={(_, v) => setDialogTab(v)}
              sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
            >
              <Tab label="Single Holiday" />
              <Tab label="Add Multiple Holidays" />
            </Tabs>
          )}

          {dialogTab === 0 || editingId ? (
            <Box sx={{ mt: 1 }}>
              <TextField
                fullWidth
                label="Holiday Name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                margin="normal"
                placeholder="e.g. Republic Day"
                required
              />
              <TextField
                fullWidth
                label="Date"
                type="date"
                InputLabelProps={{ shrink: true }}
                value={form.holiday_date}
                onChange={(e) => setForm({ ...form, holiday_date: e.target.value })}
                margin="normal"
                required
              />
              <TextField
                fullWidth
                label="Description (optional)"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                margin="normal"
                multiline
                rows={2}
                placeholder="Short description or note"
              />
            </Box>
          ) : (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary">
                Add multiple company holidays at once. Each valid holiday with a name and date will be recorded and notified to employees.
              </Typography>
              {bulkHolidays.map((row, idx) => (
                <Paper key={idx} variant="outlined" sx={{ p: 2, borderRadius: 2, bgcolor: '#FAFAFA' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                    <Typography variant="subtitle2" fontWeight={700} color="primary">
                      Holiday #{idx + 1}
                    </Typography>
                    {bulkHolidays.length > 1 && (
                      <Tooltip title="Remove this holiday">
                        <IconButton size="small" color="error" onClick={() => handleRemoveBulkRow(idx)}>
                          <Delete fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Stack>
                  <Grid container spacing={2}>
                    <Grid item xs={12} sm={6}>
                      <TextField
                        fullWidth
                        size="small"
                        label="Holiday Name"
                        placeholder="e.g. Diwali"
                        value={row.name}
                        onChange={(e) => handleBulkChange(idx, 'name', e.target.value)}
                        required
                      />
                    </Grid>
                    <Grid item xs={12} sm={6}>
                      <TextField
                        fullWidth
                        size="small"
                        label="Date"
                        type="date"
                        InputLabelProps={{ shrink: true }}
                        value={row.holiday_date}
                        onChange={(e) => handleBulkChange(idx, 'holiday_date', e.target.value)}
                        required
                      />
                    </Grid>
                    <Grid item xs={12}>
                      <TextField
                        fullWidth
                        size="small"
                        label="Description (optional)"
                        placeholder="Short note or description"
                        value={row.description}
                        onChange={(e) => handleBulkChange(idx, 'description', e.target.value)}
                      />
                    </Grid>
                  </Grid>
                </Paper>
              ))}
              <Button
                variant="outlined"
                startIcon={<Add />}
                onClick={handleAddBulkRow}
                sx={{ alignSelf: 'flex-start', mt: 1 }}
              >
                + Add Another Holiday Row
              </Button>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2, pt: 1 }}>
          <Button onClick={() => setOpenDialog(false)}>Cancel</Button>
          <Button
            onClick={handleSave}
            variant="contained"
            sx={{ bgcolor: '#4f46e5', '&:hover': { bgcolor: '#4338ca' } }}
          >
            {editingId ? 'Update Holiday' : dialogTab === 1 ? `Save All Holidays (${bulkHolidays.filter(h => h.name.trim() && h.holiday_date).length})` : 'Add Holiday'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete Confirm Dialog */}
      <Dialog open={Boolean(deleteConfirm)} onClose={() => setDeleteConfirm(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>Delete Holiday</DialogTitle>
        <DialogContent>
          <Typography>Are you sure you want to delete <strong>{deleteConfirm?.name}</strong>? This action cannot be undone.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteConfirm(null)}>Cancel</Button>
          <Button onClick={() => handleDelete(deleteConfirm?.id)} variant="contained" color="error">Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
