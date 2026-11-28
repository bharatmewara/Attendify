import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box,
  Button,
  Card,
  CardContent,
  Typography,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  Chip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Grid,
  Alert,
  Tabs,
  Tab,
  Snackbar,
  Stack,
  MenuItem,
  FormControlLabel,
  Switch,
  Divider,
} from '@mui/material';
import {
  Add,
  Check,
  Close,
  Schedule,
  Work,
  FilterList,
  Search,
  CheckCircle,
  Cancel,
  PendingActions,
  CompareArrows,
} from '@mui/icons-material';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { toDateKey, formatDateKey, formatDisplayTime } from '../../utils/dateUtils';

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

export default function AttendanceRegularization() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [tabValue, setTabValue] = useState(0); // 0=Pending, 1=Approved, 2=Rejected, 3=All
  const [requests, setRequests] = useState([]);
  const [openDialog, setOpenDialog] = useState(false);
  const [dialogType, setDialogType] = useState('ar'); // 'ar' or 'od'
  const [message, setMessage] = useState('');
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [existingRecord, setExistingRecord] = useState(null);

  // Approval / Rejection Action Dialog
  const [actionDialog, setActionDialog] = useState({
    open: false,
    requestId: null,
    action: 'approved', // 'approved' or 'rejected'
    remarks: '',
  });

  const [formData, setFormData] = useState({
    work_date: searchParams.get('date') || toDateKey(new Date()),
    punch_in_time: '',
    punch_out_time: '',
    reason: '',
    request_type: 'missing_punch_out',
    od_location: '',
    od_purpose: 'Client Visit',
    is_half_day: false,
  });

  const loadData = async () => {
    try {
      const data = await apiRequest('/attendance/regularization-requests');
      setRequests(Array.isArray(data) ? data : []);
    } catch (error) {
      setMessage(error.message);
    }
  };

  useEffect(() => {
    loadData();
    const queryDate = searchParams.get('date');
    const queryTab = searchParams.get('tab');
    if (queryDate) {
      setOpenDialog(true);
      if (queryTab === 'od') {
        setDialogType('od');
      }
      handleDateChange(queryDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDateChange = async (newDate) => {
    const dKey = toDateKey(newDate);
    setFormData((prev) => ({ ...prev, work_date: dKey }));

    if (user?.role === 'employee' && dKey) {
      setLoadingRecord(true);
      try {
        const records = await apiRequest(`/attendance/records?start_date=${dKey}&end_date=${dKey}`);
        const rec = Array.isArray(records) && records.length > 0 ? records[0] : null;
        setExistingRecord(rec);

        if (rec) {
          const hasIn = Boolean(rec.punch_in_time);
          const hasOut = Boolean(rec.punch_out_time);

          if (hasIn && !hasOut) {
            setFormData((prev) => ({
              ...prev,
              request_type: 'missing_punch_out',
              punch_in_time: rec.punch_in_time ? new Date(rec.punch_in_time).toTimeString().substring(0, 5) : '',
              punch_out_time: '18:30',
            }));
          } else if (!hasIn && hasOut) {
            setFormData((prev) => ({
              ...prev,
              request_type: 'missing_punch_in',
              punch_in_time: '09:30',
              punch_out_time: rec.punch_out_time ? new Date(rec.punch_out_time).toTimeString().substring(0, 5) : '',
            }));
          } else if (hasIn && hasOut) {
            setFormData((prev) => ({
              ...prev,
              request_type: 'incorrect_punch',
              punch_in_time: new Date(rec.punch_in_time).toTimeString().substring(0, 5),
              punch_out_time: new Date(rec.punch_out_time).toTimeString().substring(0, 5),
            }));
          } else {
            setFormData((prev) => ({
              ...prev,
              request_type: 'both_missing',
              punch_in_time: '09:30',
              punch_out_time: '18:30',
            }));
          }
        } else {
          setFormData((prev) => ({
            ...prev,
            request_type: 'both_missing',
            punch_in_time: '09:30',
            punch_out_time: '18:30',
          }));
        }
      } catch (err) {
        console.error('Error fetching record for date:', err);
      } finally {
        setLoadingRecord(false);
      }
    }
  };

  const handleOpenDialog = (type = 'ar') => {
    setDialogType(type);
    const today = toDateKey(new Date());
    setFormData({
      work_date: today,
      punch_in_time: '09:30',
      punch_out_time: '18:30',
      reason: '',
      request_type: type === 'od' ? 'on_duty' : 'missing_punch_out',
      od_location: '',
      od_purpose: 'Client Visit',
      is_half_day: false,
    });
    setOpenDialog(true);
    handleDateChange(today);
  };

  const handleSubmitRequest = async () => {
    const isOd = dialogType === 'od' || formData.request_type === 'on_duty';
    if (!formData.work_date) {
      setMessage('Please select a valid work date');
      return;
    }

    if (isOd && !formData.od_location) {
      setMessage('Please provide the location for On Duty work');
      return;
    }

    if (!formData.reason && !formData.od_purpose) {
      setMessage('Please enter a reason or purpose for this request');
      return;
    }

    try {
      const payload = {
        work_date: formData.work_date,
        punch_in_time: formData.punch_in_time || null,
        punch_out_time: formData.punch_out_time || null,
        reason: formData.reason || formData.od_purpose,
        request_type: isOd ? 'on_duty' : formData.request_type,
        od_location: isOd ? formData.od_location : null,
        od_purpose: isOd ? formData.od_purpose : null,
        is_half_day: isOd ? formData.is_half_day : false,
      };

      await apiRequest('/attendance/regularization-requests', {
        method: 'POST',
        body: payload,
      });

      setOpenDialog(false);
      setMessage(isOd ? 'On Duty (OD) request submitted successfully' : 'Attendance Regularization submitted successfully');
      loadData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  const handleConfirmAction = async () => {
    const { requestId, action, remarks } = actionDialog;
    if (action === 'rejected' && !remarks.trim()) {
      setMessage('Rejection remarks are required when rejecting a request');
      return;
    }

    try {
      await apiRequest(`/attendance/regularization-requests/${requestId}`, {
        method: 'PUT',
        body: {
          status: action,
          rejection_reason: remarks,
          admin_remarks: remarks,
        },
      });

      setMessage(`Request ${action} successfully`);
      setActionDialog({ open: false, requestId: null, action: 'approved', remarks: '' });
      if (action === 'approved') {
        window.dispatchEvent(new Event('attendance:updated'));
      }
      loadData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  const pendingRequests = useMemo(() => requests.filter((r) => r.status === 'pending'), [requests]);
  const approvedRequests = useMemo(() => requests.filter((r) => r.status === 'approved'), [requests]);
  const rejectedRequests = useMemo(() => requests.filter((r) => r.status === 'rejected'), [requests]);
  const odRequests = useMemo(() => requests.filter((r) => r.request_type === 'on_duty'), [requests]);

  const displayedRequests = useMemo(() => {
    if (tabValue === 0) return pendingRequests;
    if (tabValue === 1) return approvedRequests;
    if (tabValue === 2) return rejectedRequests;
    if (tabValue === 3) return odRequests;
    return requests;
  }, [tabValue, pendingRequests, approvedRequests, rejectedRequests, odRequests, requests]);

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, width: '100%', maxWidth: '100%' }}>
      {/* Top Header */}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, mb: 3, gap: 2 }}>
        <Box>
          <Typography variant="h4" sx={{ fontWeight: 800 }}>Attendance Regularization & On Duty</Typography>
          <Typography color="text.secondary">
            Manage missed punch-in/out corrections, outdoor On Duty requests, and approval workflows.
          </Typography>
        </Box>
        {user?.role === 'employee' && (
          <Stack direction="row" spacing={1.5}>
            <Button
              variant="outlined"
              startIcon={<Work />}
              onClick={() => handleOpenDialog('od')}
              sx={{ borderRadius: 2 }}
            >
              Apply On Duty (OD)
            </Button>
            <Button
              variant="contained"
              startIcon={<Add />}
              onClick={() => handleOpenDialog('ar')}
              sx={{ bgcolor: '#4f46e5', '&:hover': { bgcolor: '#4338ca' }, borderRadius: 2 }}
            >
              Regularize Attendance
            </Button>
          </Stack>
        )}
      </Box>

      {/* Snackbar Alert */}
      <Snackbar
        open={Boolean(message)}
        autoHideDuration={6000}
        onClose={() => setMessage('')}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        sx={{ zIndex: 9999 }}
      >
        <Alert severity={message.toLowerCase().includes('success') ? 'success' : 'error'} variant="filled" sx={{ width: '100%', borderRadius: 2, boxShadow: 3 }}>
          {message}
        </Alert>
      </Snackbar>

      {/* Top Summary Cards */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid size={{ xs: 6, sm: 3 }}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #ea580c' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#ea580c', textTransform: 'uppercase' }}>Pending Approvals</Typography>
            <Typography variant="h4" sx={{ fontWeight: 900, color: '#ea580c', my: 0.5 }}>{pendingRequests.length}</Typography>
            <Typography variant="caption" color="text.secondary">Awaiting action</Typography>
          </Paper>
        </Grid>
        <Grid size={{ xs: 6, sm: 3 }}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #16a34a' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#16a34a', textTransform: 'uppercase' }}>Approved</Typography>
            <Typography variant="h4" sx={{ fontWeight: 900, color: '#16a34a', my: 0.5 }}>{approvedRequests.length}</Typography>
            <Typography variant="caption" color="text.secondary">Attendance reconciled</Typography>
          </Paper>
        </Grid>
        <Grid size={{ xs: 6, sm: 3 }}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #dc2626' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#dc2626', textTransform: 'uppercase' }}>Rejected</Typography>
            <Typography variant="h4" sx={{ fontWeight: 900, color: '#dc2626', my: 0.5 }}>{rejectedRequests.length}</Typography>
            <Typography variant="caption" color="text.secondary">With remarks</Typography>
          </Paper>
        </Grid>
        <Grid size={{ xs: 6, sm: 3 }}>
          <Paper sx={{ ...kpiCardSx, borderLeft: '4px solid #2563eb' }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: '#2563eb', textTransform: 'uppercase' }}>On Duty (OD)</Typography>
            <Typography variant="h4" sx={{ fontWeight: 900, color: '#2563eb', my: 0.5 }}>{odRequests.length}</Typography>
            <Typography variant="caption" color="text.secondary">Client & field assignments</Typography>
          </Paper>
        </Grid>
      </Grid>

      {/* Main Table Card */}
      <Card sx={{ borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
        <CardContent sx={{ p: 0 }}>
          <Box sx={{ borderBottom: 1, borderColor: 'divider', px: 3, pt: 2 }}>
            <Tabs value={tabValue} onChange={(e, v) => setTabValue(v)}>
              <Tab label={`Pending (${pendingRequests.length})`} sx={{ fontWeight: 700 }} />
              <Tab label={`Approved (${approvedRequests.length})`} sx={{ fontWeight: 700 }} />
              <Tab label={`Rejected (${rejectedRequests.length})`} sx={{ fontWeight: 700 }} />
              <Tab label={`On Duty (${odRequests.length})`} sx={{ fontWeight: 700 }} />
              <Tab label={`All Requests (${requests.length})`} sx={{ fontWeight: 700 }} />
            </Tabs>
          </Box>

          <TableContainer component={Paper} elevation={0}>
            <Table>
              <TableHead>
                <TableRow sx={{ bgcolor: 'rgba(0,0,0,0.02)' }}>
                  {user?.role !== 'employee' && <TableCell sx={{ fontWeight: 700 }}>Employee</TableCell>}
                  <TableCell sx={{ fontWeight: 700 }}>Work Date</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Type</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Existing Punch</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Requested Punch</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Reason / OD Details</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Remarks</TableCell>
                  {user?.role !== 'employee' && tabValue === 0 && (
                    <TableCell sx={{ fontWeight: 700 }} align="center">Actions</TableCell>
                  )}
                </TableRow>
              </TableHead>
              <TableBody>
                {displayedRequests.length > 0 ? (
                  displayedRequests.map((request) => {
                    const isOd = request.request_type === 'on_duty';
                    const hasOriginalIn = Boolean(request.original_punch_in);
                    const hasOriginalOut = Boolean(request.original_punch_out);

                    return (
                      <TableRow key={request.id} hover sx={{ '&:hover': { bgcolor: 'rgba(0,0,0,0.015)' } }}>
                        {user?.role !== 'employee' && (
                          <TableCell>
                            <Typography variant="body2" sx={{ fontWeight: 700 }}>
                              {request.first_name} {request.last_name}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {request.employee_code}
                            </Typography>
                          </TableCell>
                        )}

                        <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {formatDateKey(request.work_date, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
                        </TableCell>

                        <TableCell>
                          {isOd ? (
                            <Chip
                              label={request.is_half_day ? 'OD (Half Day)' : 'On Duty (OD)'}
                              size="small"
                              sx={{ bgcolor: '#eff6ff', color: '#1d4ed8', fontWeight: 800, border: '1px solid #bfdbfe' }}
                            />
                          ) : (
                            <Chip
                              label={
                                request.request_type === 'missing_punch_out' ? 'Missing Out' :
                                request.request_type === 'missing_punch_in' ? 'Missing In' :
                                request.request_type === 'both_missing' ? 'Both Punches' : 'AR Correction'
                              }
                              size="small"
                              sx={{ bgcolor: '#fff7ed', color: '#c2410c', fontWeight: 800, border: '1px solid #fed7aa' }}
                            />
                          )}
                        </TableCell>

                        {/* Existing Punch Side-by-Side */}
                        <TableCell sx={{ fontSize: '0.82rem' }}>
                          {hasOriginalIn || hasOriginalOut ? (
                            <Box>
                              <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary' }}>
                                In: <strong>{formatDisplayTime(request.original_punch_in)}</strong>
                              </Typography>
                              <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary' }}>
                                Out: <strong>{formatDisplayTime(request.original_punch_out)}</strong>
                              </Typography>
                            </Box>
                          ) : (
                            <Typography variant="caption" color="text.disabled">No record</Typography>
                          )}
                        </TableCell>

                        {/* Requested Punch */}
                        <TableCell sx={{ fontSize: '0.82rem' }}>
                          <Box>
                            <Typography variant="caption" sx={{ display: 'block', color: 'success.main', fontWeight: 700 }}>
                              In: {formatDisplayTime(request.punch_in_time)}
                            </Typography>
                            <Typography variant="caption" sx={{ display: 'block', color: 'error.main', fontWeight: 700 }}>
                              Out: {formatDisplayTime(request.punch_out_time)}
                            </Typography>
                          </Box>
                        </TableCell>

                        {/* Reason / Details */}
                        <TableCell sx={{ maxWidth: 280 }}>
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {request.reason}
                          </Typography>
                          {isOd && request.od_location && (
                            <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 0.25 }}>
                              📍 {request.od_location} {request.od_purpose ? `• ${request.od_purpose}` : ''}
                            </Typography>
                          )}
                        </TableCell>

                        {/* Status */}
                        <TableCell>
                          <Chip
                            label={request.status}
                            size="small"
                            color={
                              request.status === 'approved' ? 'success' :
                              request.status === 'rejected' ? 'error' : 'warning'
                            }
                            sx={{ textTransform: 'capitalize', fontWeight: 800 }}
                          />
                        </TableCell>

                        {/* Admin Remarks */}
                        <TableCell sx={{ maxWidth: 180 }}>
                          <Typography variant="caption" sx={{ color: request.status === 'rejected' ? 'error.main' : 'text.secondary' }}>
                            {request.rejection_reason || request.admin_remarks || '—'}
                          </Typography>
                        </TableCell>

                        {/* Actions for Company Admin on Pending */}
                        {user?.role !== 'employee' && tabValue === 0 && (
                          <TableCell align="center">
                            <Stack direction="row" spacing={1} justifyContent="center">
                              <Button
                                size="small"
                                variant="contained"
                                color="success"
                                startIcon={<Check />}
                                onClick={() => setActionDialog({ open: true, requestId: request.id, action: 'approved', remarks: '' })}
                                sx={{ borderRadius: 1.5, py: 0.5, px: 1.5, textTransform: 'none', fontWeight: 700 }}
                              >
                                Approve
                              </Button>
                              <Button
                                size="small"
                                variant="outlined"
                                color="error"
                                startIcon={<Close />}
                                onClick={() => setActionDialog({ open: true, requestId: request.id, action: 'rejected', remarks: '' })}
                                sx={{ borderRadius: 1.5, py: 0.5, px: 1.5, textTransform: 'none', fontWeight: 700 }}
                              >
                                Reject
                              </Button>
                            </Stack>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell colSpan={user?.role !== 'employee' ? 9 : 8} align="center" sx={{ py: 6 }}>
                      <Typography color="text.secondary">No requests found in this view.</Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>

      {/* Raise Request Dialog (AR or OD) */}
      <Dialog open={openDialog} onClose={() => setOpenDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ pb: 1 }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            {dialogType === 'od' ? <Work sx={{ color: '#2563eb' }} /> : <Schedule sx={{ color: '#ea580c' }} />}
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              {dialogType === 'od' ? 'Submit On Duty (OD) Request' : 'Raise Attendance Regularization'}
            </Typography>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2.5}>
            <Grid size={{ xs: 12 }}>
              <Alert severity={dialogType === 'od' ? 'info' : 'warning'} sx={{ borderRadius: 2 }}>
                {dialogType === 'od'
                  ? 'On Duty (OD) allows you to log attendance when working offsite, attending client meetings, or field operations.'
                  : 'Attendance Regularization allows you to correct missing punch-in or punch-out times for past work days.'}
              </Alert>
            </Grid>

            {/* Date Selection */}
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Work Date"
                type="date"
                value={formData.work_date}
                onChange={(e) => handleDateChange(e.target.value)}
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: {
                    max: dialogType === 'od' ? undefined : toDateKey(new Date()),
                  },
                }}
                required
              />
            </Grid>

            {/* Type Specific Fields */}
            {dialogType === 'ar' ? (
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  fullWidth
                  select
                  label="Regularization Type"
                  value={formData.request_type}
                  onChange={(e) => setFormData({ ...formData, request_type: e.target.value })}
                >
                  <MenuItem value="missing_punch_out">Missing Punch Out</MenuItem>
                  <MenuItem value="missing_punch_in">Missing Punch In</MenuItem>
                  <MenuItem value="both_missing">Both Punches Missing</MenuItem>
                  <MenuItem value="incorrect_punch">Incorrect Punch Time</MenuItem>
                </TextField>
              </Grid>
            ) : (
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  fullWidth
                  select
                  label="Duty Purpose"
                  value={formData.od_purpose}
                  onChange={(e) => setFormData({ ...formData, od_purpose: e.target.value })}
                >
                  <MenuItem value="Client Visit">Client Visit</MenuItem>
                  <MenuItem value="Onsite Deployment">Onsite Deployment</MenuItem>
                  <MenuItem value="Field Investigation">Field Investigation</MenuItem>
                  <MenuItem value="Official Training / Seminar">Official Training / Seminar</MenuItem>
                  <MenuItem value="Other Business Duty">Other Business Duty</MenuItem>
                </TextField>
              </Grid>
            )}

            {/* Existing attendance record comparison alert */}
            {dialogType === 'ar' && existingRecord && (
              <Grid size={{ xs: 12 }}>
                <Paper variant="outlined" sx={{ p: 1.5, bgcolor: '#f8fafc', borderRadius: 2 }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', display: 'block', mb: 0.5 }}>
                    Existing Record Found for {formatDateKey(formData.work_date)}:
                  </Typography>
                  <Typography variant="body2" sx={{ color: 'text.primary' }}>
                    Status: <strong>{existingRecord.status}</strong> | Punch In:{' '}
                    <strong>{formatDisplayTime(existingRecord.punch_in_time)}</strong> | Punch Out:{' '}
                    <strong>{formatDisplayTime(existingRecord.punch_out_time)}</strong>
                  </Typography>
                </Paper>
              </Grid>
            )}

            {/* Punch Times */}
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Punch In / Start Time"
                type="time"
                value={formData.punch_in_time}
                onChange={(e) => setFormData({ ...formData, punch_in_time: e.target.value })}
                helperText="e.g. 09:30 AM"
                slotProps={{ inputLabel: { shrink: true } }}
                required
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Punch Out / End Time"
                type="time"
                value={formData.punch_out_time}
                onChange={(e) => setFormData({ ...formData, punch_out_time: e.target.value })}
                helperText="e.g. 06:30 PM"
                slotProps={{ inputLabel: { shrink: true } }}
                required
              />
            </Grid>

            {/* OD Specific: Location and Half-Day */}
            {dialogType === 'od' && (
              <>
                <Grid size={{ xs: 12 }}>
                  <TextField
                    fullWidth
                    label="Client Site / Work Location"
                    value={formData.od_location}
                    onChange={(e) => setFormData({ ...formData, od_location: e.target.value })}
                    placeholder="e.g. Acme Corp Headquarters, Bandra Kurla Complex"
                    required
                  />
                </Grid>
                <Grid size={{ xs: 12 }}>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={formData.is_half_day}
                        onChange={(e) => setFormData({ ...formData, is_half_day: e.target.checked })}
                        color="primary"
                      />
                    }
                    label="Half Day On Duty (e.g. First half client visit, second half leave/off)"
                  />
                </Grid>
              </>
            )}

            {/* Reason */}
            <Grid size={{ xs: 12 }}>
              <TextField
                fullWidth
                multiline
                rows={3}
                label={dialogType === 'od' ? 'Detailed Task Description' : 'Reason for Regularization'}
                value={formData.reason}
                onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                placeholder={
                  dialogType === 'od'
                    ? 'Explain the business purpose and deliverables for this outdoor assignment...'
                    : 'Explain why punch was missed or needs correction (e.g. client visit, device malfunction, forgot punch-out)...'
                }
                required
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ p: 2.5 }}>
          <Button onClick={() => setOpenDialog(false)} sx={{ borderRadius: 2 }}>Cancel</Button>
          <Button
            onClick={handleSubmitRequest}
            variant="contained"
            sx={{ bgcolor: '#4f46e5', '&:hover': { bgcolor: '#4338ca' }, borderRadius: 2, px: 3 }}
          >
            Submit Request
          </Button>
        </DialogActions>
      </Dialog>

      {/* Admin Approve / Reject Dialog */}
      <Dialog
        open={actionDialog.open}
        onClose={() => setActionDialog({ open: false, requestId: null, action: 'approved', remarks: '' })}
        maxWidth="xs"
        fullWidth
        PaperProps={{ sx: { borderRadius: 3 } }}
      >
        <DialogTitle sx={{ pb: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            {actionDialog.action === 'approved' ? <CheckCircle color="success" /> : <Cancel color="error" />}
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              {actionDialog.action === 'approved' ? 'Approve Attendance Request' : 'Reject Attendance Request'}
            </Typography>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" sx={{ mb: 2, color: 'text.secondary' }}>
            {actionDialog.action === 'approved'
              ? 'Approving this request will reconcile the employee attendance record in the database for the specified date.'
              : 'Please enter a clear reason for rejecting this attendance request.'}
          </Typography>
          <TextField
            fullWidth
            multiline
            rows={3}
            label={actionDialog.action === 'approved' ? 'Approval Remarks (Optional)' : 'Rejection Reason *'}
            value={actionDialog.remarks}
            onChange={(e) => setActionDialog({ ...actionDialog, remarks: e.target.value })}
            placeholder={actionDialog.action === 'approved' ? 'e.g. Approved as per client meeting proof' : 'e.g. Punch-out was not verified by team lead'}
            required={actionDialog.action === 'rejected'}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2.5 }}>
          <Button onClick={() => setActionDialog({ open: false, requestId: null, action: 'approved', remarks: '' })}>
            Cancel
          </Button>
          <Button
            onClick={handleConfirmAction}
            variant="contained"
            color={actionDialog.action === 'approved' ? 'success' : 'error'}
            sx={{ borderRadius: 2, px: 3 }}
          >
            Confirm {actionDialog.action === 'approved' ? 'Approval' : 'Rejection'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
