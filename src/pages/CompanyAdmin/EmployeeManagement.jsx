import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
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
  Menu,
  MenuItem,
  Grid,
  Alert,
  IconButton,
  Tooltip,
  Divider,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  ListItemSecondaryAction,
  Tabs,
  Tab,
  Stack,
  Badge,
  Switch,
  CircularProgress,
} from '@mui/material';
import { 
  Add, 
  Edit, 
  Visibility, 
  Delete, 
  Upload, 
  AttachFile, 
  Close,
  Person,
  AccountBalance,
  Description,
  EventAvailable,
  Assessment,
  Assignment,
  Download,
  LockOpen,
  MailOutline,
  MoreVert,
} from '@mui/icons-material';
import { apiRequest } from '../../lib/api';

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsDataURL(file);
  });

function EmployeeRowActions({
  emp,
  onPerformance,
  onView,
  onEdit,
  onOnboardingEmail,
  onUpdateEmail,
  onSalaryCreditEmail,
  onLoginAsEmployee,
  onDelete,
}) {
  const [anchorEl, setAnchorEl] = useState(null);
  const open = Boolean(anchorEl);
  const close = () => setAnchorEl(null);

  return (
    <>
      <Tooltip title="Actions">
        <IconButton size="small" onClick={(e) => setAnchorEl(e.currentTarget)}>
          <MoreVert fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={anchorEl}
        open={open}
        onClose={close}
        transformOrigin={{ horizontal: 'right', vertical: 'top' }}
        anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
      >
        <MenuItem onClick={() => { close(); onPerformance(emp); }}>
          <ListItemIcon><Visibility fontSize="small" color="primary" /></ListItemIcon>
          <ListItemText>Performance Dashboard</ListItemText>
        </MenuItem>
        <MenuItem onClick={() => { close(); onView(emp); }}>
          <ListItemIcon><Person fontSize="small" color="info" /></ListItemIcon>
          <ListItemText>View Profile</ListItemText>
        </MenuItem>
        <MenuItem onClick={() => { close(); onEdit(emp); }}>
          <ListItemIcon><Edit fontSize="small" color="primary" /></ListItemIcon>
          <ListItemText>Edit Employee</ListItemText>
        </MenuItem>
        <Divider />
        <MenuItem onClick={() => { close(); onOnboardingEmail(emp); }}>
          <ListItemIcon><Description fontSize="small" color="info" /></ListItemIcon>
          <ListItemText>Onboarding Email</ListItemText>
        </MenuItem>
        <MenuItem onClick={() => { close(); onUpdateEmail(emp); }}>
          <ListItemIcon><MailOutline fontSize="small" color="info" /></ListItemIcon>
          <ListItemText>Send Update Email</ListItemText>
        </MenuItem>
        <MenuItem onClick={() => { close(); onSalaryCreditEmail(emp); }}>
          <ListItemIcon><AccountBalance fontSize="small" color="secondary" /></ListItemIcon>
          <ListItemText>Credit Salary &amp; Email</ListItemText>
        </MenuItem>
        <MenuItem onClick={() => { close(); onLoginAsEmployee(emp); }}>
          <ListItemIcon><LockOpen fontSize="small" color="success" /></ListItemIcon>
          <ListItemText>Login as Employee</ListItemText>
        </MenuItem>
        <Divider />
        <MenuItem onClick={() => { close(); onDelete(emp); }} sx={{ color: 'error.main' }}>
          <ListItemIcon><Delete fontSize="small" color="error" /></ListItemIcon>
          <ListItemText>Delete Employee</ListItemText>
        </MenuItem>
      </Menu>
    </>
  );
}

export default function EmployeeManagement() {
  const navigate = useNavigate();
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [openDialog, setOpenDialog] = useState(false);
  const [openEditDialog, setOpenEditDialog] = useState(false);
  const [openDeleteDialog, setOpenDeleteDialog] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [openViewDialog, setOpenViewDialog] = useState(false);
  const [viewProfile, setViewProfile] = useState(null);
  const [activeTab, setActiveTab] = useState(0);
  const [message, setMessage] = useState('');
  const [toggleLoading, setToggleLoading] = useState({});
  const [errors, setErrors] = useState({});
  const [openResetPasswordDialog, setOpenResetPasswordDialog] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [lastResetPasswordInfo, setLastResetPasswordInfo] = useState({ employeeId: null, password: '' });
  const [uploadedDocs, setUploadedDocs] = useState([]);
  const [customDocName, setCustomDocName] = useState('');
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    employee_code: '',
    first_name: '',
    last_name: '',
    phone: '',
    department_id: '',
    designation_id: '',
    joining_date: '',
    employment_type: 'full_time',
    date_of_birth: '',
    gender: '',
    address: '',
    aadhar_number: '',
    pan_number: '',
    bank_account_number: '',
    bank_name: '',
    bank_ifsc: '',
    emergency_contact: '',
    emergency_contact_name: '',
  });
  const [editFormData, setEditFormData] = useState({
    email: '',
    employee_code: '',
    first_name: '',
    last_name: '',
    phone: '',
    department_id: '',
    designation_id: '',
    employment_type: '',
    joining_date: '',
    date_of_birth: '',
    gender: '',
    status: 'active',
    address: '',
    aadhar_number: '',
    pan_number: '',
    bank_account_number: '',
    bank_name: '',
    bank_ifsc: '',
    emergency_contact: '',
    emergency_contact_name: '',
    new_password: '',
  });

  const loadData = async () => {
    try {
      const [employeesData, deptData, desigData] = await Promise.all([
        apiRequest('/employees'),
        apiRequest('/organization/departments'),
        apiRequest('/organization/designations'),
      ]);
      setEmployees(employeesData);
      setDepartments(deptData);
      setDesignations(desigData);
    } catch (error) {
      setMessage(error.message);
    }
  };

  const handleOpenView = async (emp) => {
    try {
      setSelectedEmployee(emp);
      setLastResetPasswordInfo({ employeeId: null, password: '' });
      const data = await apiRequest(`/employees/${emp.id}/profile`);
      setViewProfile(data);
      setOpenViewDialog(true);
      setActiveTab(0);
    } catch (error) {
      setMessage(`error:${error.message}`);
    }
  };

  const addDepartmentIfNeeded = async (value, mode = 'add') => {
    if (value !== '__add__') {
      if (mode === 'add') setFormData((cur) => ({ ...cur, department_id: value }));
      else setEditFormData((cur) => ({ ...cur, department_id: value }));
      return;
    }

    const name = window.prompt('Enter new department name:');
    if (!name) return;

    try {
      const created = await apiRequest('/organization/departments', {
        method: 'POST',
        body: { name: String(name).trim(), description: '' },
      });
      const deptData = await apiRequest('/organization/departments');
      setDepartments(deptData || []);
      const id = created?.id ? String(created.id) : '';
      if (mode === 'add') setFormData((cur) => ({ ...cur, department_id: id }));
      else setEditFormData((cur) => ({ ...cur, department_id: id }));
    } catch (error) {
      setMessage(`error:${error.message}`);
    }
  };

  const addDesignationIfNeeded = async (value, mode = 'add') => {
    if (value !== '__add__') {
      if (mode === 'add') setFormData((cur) => ({ ...cur, designation_id: value }));
      else setEditFormData((cur) => ({ ...cur, designation_id: value }));
      return;
    }

    const title = window.prompt('Enter new designation title:');
    if (!title) return;

    try {
      const created = await apiRequest('/organization/designations', {
        method: 'POST',
        body: { title: String(title).trim(), description: '' },
      });
      const desigData = await apiRequest('/organization/designations');
      setDesignations(desigData || []);
      const id = created?.id ? String(created.id) : '';
      if (mode === 'add') setFormData((cur) => ({ ...cur, designation_id: id }));
      else setEditFormData((cur) => ({ ...cur, designation_id: id }));
    } catch (error) {
      setMessage(`error:${error.message}`);
    }
  };

  const handleOpenPerformance = (emp) => {
    if (!emp?.id) return;
    navigate(`/app/employees/${emp.id}/performance`);
  };

  const handleSendOnboardingEmail = async (emp) => {
    try {
      await apiRequest(`/employees/${emp.id}/send-onboarding`, {
        method: 'POST',
        body: {
          subject: 'Welcome to the company! Your joining details',
          message: `Dear ${emp.first_name},\n\nWelcome aboard! Your employee account has been created. Please login and complete your profile.\n\nRegards,\nHR Team`,
          include_credentials: true,
        },
      });
      setMessage(`Onboarding email sent to ${emp.first_name} ${emp.last_name}`);
    } catch (error) {
      setMessage(`error:${error.message}`);
    }
  };

  const handleSalaryCreditEmail = async (emp) => {
    try {
      const monthValue = window.prompt('Enter payroll month (1-12):');
      const yearValue = window.prompt('Enter payroll year (e.g. 2026):');
      if (!monthValue || !yearValue) {
        return;
      }
      const month = Number(monthValue);
      const year = Number(yearValue);
      if (!(month >= 1 && month <= 12) || !Number.isInteger(year)) {
        setMessage('Invalid month/year');
        return;
      }
      await apiRequest('/payroll/credit', {
        method: 'POST',
        body: { month, year, employee_id: emp.id, note: 'Salary credited via admin panel' },
      });
      setMessage(`Salary credit email sent to ${emp.first_name} ${emp.last_name}`);
    } catch (error) {
      setMessage(`error:${error.message}`);
    }
  };

  const handleSendUpdateEmail = async (emp) => {
    try {
      const subject = window.prompt('Enter email subject:');
      if (!subject) return;
      const messageText = window.prompt('Enter email message:');
      if (!messageText) return;

      await apiRequest(`/employees/${emp.id}/send-onboarding`, {
        method: 'POST',
        body: {
          subject: String(subject),
          message: String(messageText),
          include_credentials: false,
        },
      });
      setMessage(`Email sent to ${emp.first_name} ${emp.last_name}`);
    } catch (error) {
      setMessage(`error:${error.message}`);
    }
  };


  const handleLoginAsEmployee = async (emp) => {
    try {
      const response = await apiRequest(`/employees/${emp.id}/impersonate`);
      const impersonationUrl = `${window.location.origin}${import.meta.env.BASE_URL}app/dashboard?token=${encodeURIComponent(response.token)}`;
      window.open(impersonationUrl, '_blank', 'noopener,noreferrer');
      setMessage(`Opened ${emp.first_name} ${emp.last_name} in a new tab`);
    } catch (error) {
      setMessage(`error:${error.message}`);
    }
  };
  const handleOpenResetPassword = () => {
    setNewPassword('');
    setPasswordError('');
    setOpenResetPasswordDialog(true);
  };

  const handleCloseResetPassword = () => {
    setOpenResetPasswordDialog(false);
  };

  const handleConfirmResetPassword = async () => {
    if (newPassword.length < 6) {
      setPasswordError('Password must be at least 6 characters');
      return;
    }
    
    try {
      await apiRequest(`/employees/${selectedEmployee.id}/password`, {
        method: 'PUT',
        body: { newPassword },
      });
      setLastResetPasswordInfo({ employeeId: selectedEmployee.id, password: newPassword });
      setMessage('Password reset successfully');
      handleCloseResetPassword();
    } catch (error) {
      setPasswordError(error.message);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const validateForm = () => {
    const newErrors = {};
    if (!formData.email) newErrors.email = 'Email is required';
    if (!formData.password || formData.password.length < 6) newErrors.password = 'Password must be at least 6 characters';
    if (!formData.employee_code) newErrors.employee_code = 'Employee code is required';
    if (!formData.first_name) newErrors.first_name = 'First name is required';
    if (!formData.last_name) newErrors.last_name = 'Last name is required';
    if (!formData.phone) newErrors.phone = 'Phone is required';
    if (!formData.department_id) newErrors.department_id = 'Department is required';
    if (!formData.designation_id) newErrors.designation_id = 'Designation is required';
    if (!formData.joining_date) newErrors.joining_date = 'Joining date is required';
    if (formData.aadhar_number && formData.aadhar_number.length !== 12) {
      newErrors.aadhar_number = 'Aadhar must be 12 digits';
    }
    if (formData.pan_number && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(formData.pan_number)) {
      newErrors.pan_number = 'Invalid PAN format';
    }
    
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleFileUpload = async (e, docType) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) {
      try {
        const dataUrl = await fileToDataUrl(file);
        const label = docType === 'aadhar' ? 'Aadhaar Card' : 'PAN Card';
        const newDoc = {
          document_type: docType,
          document_name: label,
          file_name: file.name,
          file_size: file.size,
          file_url: dataUrl,
        };
        setUploadedDocs((current) => [...current.filter((doc) => doc.document_type !== docType), newDoc]);
      } catch (error) {
        setMessage(error.message);
      }
    }
  };

  const handleCustomDocUpload = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) {
      if (!customDocName.trim()) {
        setMessage('Enter the document name before uploading the file');
        return;
      }
      try {
        const dataUrl = await fileToDataUrl(file);
        const newDoc = {
          document_type: 'other',
          document_name: customDocName.trim(),
          file_name: file.name,
          file_size: file.size,
          file_url: dataUrl,
        };
        setUploadedDocs((current) => [...current, newDoc]);
        setCustomDocName('');
      } catch (error) {
        setMessage(error.message);
      }
    }
  };

  const removeDocument = (index) => {
    const newDocs = uploadedDocs.filter((_, i) => i !== index);
    setUploadedDocs(newDocs);
  };

  const handleSubmit = async () => {
    if (!validateForm()) {
      setMessage('Please fill all required fields correctly');
      return;
    }

    try {
      await apiRequest('/employees', {
        method: 'POST',
        body: {
          ...formData,
          documents: uploadedDocs,
        },
      });

      setOpenDialog(false);
      setFormData({
        email: '',
        password: '',
        employee_code: '',
        first_name: '',
        last_name: '',
        phone: '',
        department_id: '',
        designation_id: '',
        joining_date: '',
        employment_type: 'full_time',
        date_of_birth: '',
        gender: '',
        address: '',
        aadhar_number: '',
        pan_number: '',
        bank_account_number: '',
        bank_name: '',
        bank_ifsc: '',
        emergency_contact: '',
        emergency_contact_name: '',
      });
      setUploadedDocs([]);
      setCustomDocName('');
      setErrors({});
      setMessage('Employee created successfully');
      loadData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  const handleEdit = async () => {
    try {
      const { new_password, ...rest } = editFormData;
      await apiRequest(`/employees/${selectedEmployee.id}`, { method: 'PUT', body: rest });
      if (new_password && new_password.length >= 6) {
        await apiRequest(`/employees/${selectedEmployee.id}/password`, {
          method: 'PUT',
          body: { newPassword: new_password },
        });
      }
      setOpenEditDialog(false);
      setMessage('Employee updated successfully');
      loadData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  const handleOpenEdit = (employee) => {
    setSelectedEmployee(employee);
    setEditFormData({
      email: employee.email || '',
      employee_code: employee.employee_code || '',
      first_name: employee.first_name || '',
      last_name: employee.last_name || '',
      phone: employee.phone || '',
      department_id: employee.department_id ? String(employee.department_id) : '',
      designation_id: employee.designation_id ? String(employee.designation_id) : '',
      employment_type: employee.employment_type || 'full_time',
      joining_date: employee.joining_date ? employee.joining_date.split('T')[0] : '',
      date_of_birth: employee.date_of_birth ? employee.date_of_birth.split('T')[0] : '',
      gender: employee.gender || '',
      status: employee.status || 'active',
      address: employee.address || '',
      aadhar_number: employee.aadhar_number || '',
      pan_number: employee.pan_number || '',
      bank_account_number: employee.bank_account_number || '',
      bank_name: employee.bank_name || '',
      bank_ifsc: employee.bank_ifsc || '',
      emergency_contact: employee.emergency_contact || '',
      emergency_contact_name: employee.emergency_contact_name || '',
      new_password: '',
    });
    setOpenEditDialog(true);
  };

  const handleOpenDelete = (employee) => {
    setSelectedEmployee(employee);
    setOpenDeleteDialog(true);
  };

  const handleDelete = async () => {
    try {
      await apiRequest(`/employees/${selectedEmployee.id}`, { method: 'DELETE' });
      setOpenDeleteDialog(false);
      setMessage('Employee deleted successfully');
      loadData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  const handleToggleActive = async (emp) => {
    setToggleLoading(prev => ({ ...prev, [emp.id]: true }));
    try {
      const result = await apiRequest(`/employees/${emp.id}/toggle-active`, { method: 'PATCH' });
      setMessage(result.message);
      // Optimistically update list without full reload
      setEmployees(prev =>
        prev.map(e => e.id === emp.id ? { ...e, is_active: result.is_active, status: result.status || (result.is_active ? 'active' : 'inactive') } : e)
      );
    } catch (error) {
      setMessage(`error:${error.message}`);
    } finally {
      setToggleLoading(prev => ({ ...prev, [emp.id]: false }));
    }
  };

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 3 }}>
        <Typography variant="h4" fontWeight={700}>Employee Management</Typography>
        <Button 
          variant="contained" 
          startIcon={<Add />} 
          onClick={() => setOpenDialog(true)}
          sx={{ borderRadius: 2 }}
        >
          Add Employee
        </Button>
      </Box>

      {message && (
        <Alert severity={message.includes('success') ? 'success' : 'error'} sx={{ mb: 2 }} onClose={() => setMessage('')}>
          {message}
        </Alert>
      )}

      <Card sx={{ borderRadius: 2 }}>
        <CardContent sx={{ p: { xs: 1.5, sm: 2 } }}>
          <TableContainer component={Paper} elevation={0} sx={{ width: '100%', overflowX: 'visible' }}>
            <Table
              size="small"
              sx={{
                width: '100%',
                '& th, & td': { px: 1.15, py: 1.1 },
              }}
            >
              <TableHead>
                <TableRow sx={{ bgcolor: 'grey.50', '& th': { fontWeight: 700, whiteSpace: 'nowrap', fontSize: '0.8rem' } }}>
                  <TableCell>Code</TableCell>
                  <TableCell>Name</TableCell>
                  <TableCell>Login ID</TableCell>
                  <TableCell>Department</TableCell>
                  <TableCell>Designation</TableCell>
                  <TableCell>Shift</TableCell>
                  <TableCell>Salary</TableCell>
                  <TableCell>Type</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="center" sx={{ width: 52 }}>Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {employees.map((emp) => (
                  <TableRow key={emp.id} sx={{ '&:hover': { bgcolor: 'grey.50' } }}>
                    <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{emp.employee_code}</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>{`${emp.first_name} ${emp.last_name}`}</TableCell>
                    <TableCell sx={{ fontSize: '0.8rem', wordBreak: 'break-word' }}>
                      {emp.email ? `${emp.email.split('@')[0].slice(0, 3)}***@${emp.email.split('@')[1]}` : 'N/A'}
                    </TableCell>
                    <TableCell>{emp.department_name || 'N/A'}</TableCell>
                    <TableCell>{emp.designation_title || 'N/A'}</TableCell>
                    <TableCell>
                      {emp.shift_name ? (
                        <Box>
                          <Typography variant="body2" fontWeight={600} sx={{ lineHeight: 1.2 }}>{emp.shift_name}</Typography>
                          {emp.shift_start_time && emp.shift_end_time ? (
                            <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                              {String(emp.shift_start_time).slice(0, 5)} – {String(emp.shift_end_time).slice(0, 5)}
                            </Typography>
                          ) : null}
                        </Box>
                      ) : (
                        <Typography variant="caption" color="text.secondary">Not assigned</Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      {emp.gross_salary != null || emp.salary_template_name ? (
                        <Box>
                          <Typography variant="body2" fontWeight={700} color="success.main" sx={{ lineHeight: 1.2, whiteSpace: 'nowrap' }}>
                            ₹{Number(emp.gross_salary || 0).toLocaleString('en-IN')}
                          </Typography>
                          {emp.salary_template_name ? (
                            <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.15, display: 'block' }}>
                              {emp.salary_template_name}
                            </Typography>
                          ) : null}
                        </Box>
                      ) : (
                        <Typography variant="caption" color="text.secondary">Not assigned</Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Chip label={emp.employment_type} size="small" sx={{ textTransform: 'capitalize' }} />
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Tooltip title={emp.is_active
                        ? 'Active — click to deactivate (removes login access, keeps all data)'
                        : 'Inactive — click to reactivate (restores login access)'}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          {toggleLoading[emp.id] ? (
                            <CircularProgress size={20} />
                          ) : (
                            <Switch
                              checked={!!emp.is_active}
                              onChange={() => handleToggleActive(emp)}
                              size="small"
                              sx={{
                                '& .MuiSwitch-switchBase.Mui-checked': { color: '#059669' },
                                '& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track': { bgcolor: '#22c55e' },
                              }}
                            />
                          )}
                          <Typography variant="caption" fontWeight={600}
                            sx={{ color: emp.is_active ? '#059669' : '#9CA3AF', minWidth: 46 }}>
                            {emp.is_active ? 'Active' : 'Inactive'}
                          </Typography>
                        </Box>
                      </Tooltip>
                    </TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap', width: 52 }}>
                      <EmployeeRowActions
                        emp={emp}
                        onPerformance={handleOpenPerformance}
                        onView={handleOpenView}
                        onEdit={handleOpenEdit}
                        onOnboardingEmail={handleSendOnboardingEmail}
                        onUpdateEmail={handleSendUpdateEmail}
                        onSalaryCreditEmail={handleSalaryCreditEmail}
                        onLoginAsEmployee={handleLoginAsEmployee}
                        onDelete={handleOpenDelete}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>

      {/* Add Employee Dialog */}
      <Dialog open={openDialog} onClose={() => setOpenDialog(false)} maxWidth="lg" fullWidth>
        <DialogTitle>
          <Typography variant="h6" component="div" sx={{ fontWeight: 600 }}>Add New Employee</Typography>
        </DialogTitle>
        <DialogContent sx={{ maxHeight: '76vh', overflowY: 'auto', pt: 1 }}>
          <Grid container spacing={3} sx={{ mt: 1 }}>
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'primary.main', pl: 1, mb: 1 }}>
                  <Typography variant="h6" fontWeight={700} color="primary">Basic Information</Typography>
                </Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6} md={4}>
                    <TextField fullWidth label="Employee Code *" value={formData.employee_code} onChange={(e) => setFormData({ ...formData, employee_code: e.target.value })} error={!!errors.employee_code} helperText={errors.employee_code} required />
                  </Grid>
                  <Grid item xs={12} sm={6} md={4}>
                    <TextField fullWidth label="Email *" type="email" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} error={!!errors.email} helperText={errors.email} required />
                  </Grid>
                  <Grid item xs={12} sm={6} md={4}>
                    <TextField fullWidth label="Password *" type="password" value={formData.password} onChange={(e) => setFormData({ ...formData, password: e.target.value })} error={!!errors.password} helperText={errors.password} required />
                  </Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="First Name *" value={formData.first_name} onChange={(e) => setFormData({ ...formData, first_name: e.target.value })} error={!!errors.first_name} helperText={errors.first_name} required /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Last Name *" value={formData.last_name} onChange={(e) => setFormData({ ...formData, last_name: e.target.value })} error={!!errors.last_name} helperText={errors.last_name} required /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Phone *" value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} error={!!errors.phone} helperText={errors.phone} required /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Date of Birth" type="date" InputLabelProps={{ shrink: true }} value={formData.date_of_birth} onChange={(e) => setFormData({ ...formData, date_of_birth: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth select label="Gender" value={formData.gender} onChange={(e) => setFormData({ ...formData, gender: e.target.value })} SelectProps={{ displayEmpty: true }}><MenuItem value="">Select Gender</MenuItem><MenuItem value="male">Male</MenuItem><MenuItem value="female">Female</MenuItem><MenuItem value="other">Other</MenuItem></TextField></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Joining Date *" type="date" InputLabelProps={{ shrink: true }} value={formData.joining_date} onChange={(e) => setFormData({ ...formData, joining_date: e.target.value })} error={!!errors.joining_date} helperText={errors.joining_date} required /></Grid>
                </Grid>
              </Paper>
            </Grid>

            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'secondary.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="secondary">Employment Details</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6} md={4}>
                    <TextField
                      fullWidth
                      select
                      label="Department *"
                      value={formData.department_id}
                      onChange={(e) => addDepartmentIfNeeded(e.target.value, 'add')}
                      error={!!errors.department_id}
                      helperText={errors.department_id}
                      required
                      SelectProps={{ displayEmpty: true, MenuProps: { PaperProps: { style: { maxHeight: 300 } } } }}
                    >
                      <MenuItem value="">Select Department</MenuItem>
                      <MenuItem value="__add__">+ Add new department</MenuItem>
                      {departments.map((dept) => (<MenuItem key={dept.id} value={String(dept.id)}>{dept.name}</MenuItem>))}
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={6} md={4}>
                    <TextField
                      fullWidth
                      select
                      label="Designation *"
                      value={formData.designation_id}
                      onChange={(e) => addDesignationIfNeeded(e.target.value, 'add')}
                      error={!!errors.designation_id}
                      helperText={errors.designation_id}
                      required
                      SelectProps={{ displayEmpty: true, MenuProps: { PaperProps: { style: { maxHeight: 300 } } } }}
                    >
                      <MenuItem value="">Select Designation</MenuItem>
                      <MenuItem value="__add__">+ Add new designation</MenuItem>
                      {designations.map((desig) => (<MenuItem key={desig.id} value={String(desig.id)}>{desig.title}</MenuItem>))}
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth select label="Employment Type *" value={formData.employment_type} onChange={(e) => setFormData({ ...formData, employment_type: e.target.value })} SelectProps={{ displayEmpty: true }}><MenuItem value="">Select Employment Type</MenuItem><MenuItem value="full_time">Full Time</MenuItem><MenuItem value="part_time">Part Time</MenuItem><MenuItem value="contract">Contract</MenuItem><MenuItem value="intern">Intern</MenuItem></TextField></Grid>
                </Grid>
              </Paper>
            </Grid>

            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'info.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="info">Identity & Bank Details</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Aadhar Number" value={formData.aadhar_number} onChange={(e) => setFormData({ ...formData, aadhar_number: e.target.value.replace(/\D/g, '').slice(0, 12) })} error={!!errors.aadhar_number} helperText={errors.aadhar_number || '12 digit Aadhar number'} inputProps={{ maxLength: 12 }} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="PAN Number" value={formData.pan_number} onChange={(e) => setFormData({ ...formData, pan_number: e.target.value.toUpperCase() })} error={!!errors.pan_number} helperText={errors.pan_number || 'Format: ABCDE1234F'} inputProps={{ maxLength: 10 }} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Bank Account Number" value={formData.bank_account_number} onChange={(e) => setFormData({ ...formData, bank_account_number: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Bank Name" value={formData.bank_name} onChange={(e) => setFormData({ ...formData, bank_name: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="IFSC Code" value={formData.bank_ifsc} onChange={(e) => setFormData({ ...formData, bank_ifsc: e.target.value.toUpperCase() })} inputProps={{ maxLength: 11 }} /></Grid>
                </Grid>
              </Paper>
            </Grid>

            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'success.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="success">Emergency Contact</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6}><TextField fullWidth label="Emergency Contact Name" value={formData.emergency_contact_name} onChange={(e) => setFormData({ ...formData, emergency_contact_name: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6}><TextField fullWidth label="Emergency Contact Number" value={formData.emergency_contact} onChange={(e) => setFormData({ ...formData, emergency_contact: e.target.value })} /></Grid>
                  <Grid item xs={12}><TextField fullWidth label="Address" multiline rows={2} value={formData.address} onChange={(e) => setFormData({ ...formData, address: e.target.value })} /></Grid>
                </Grid>
              </Paper>
            </Grid>

            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'warning.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="warning">Document Upload</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6} md={4}><Button fullWidth variant="outlined" component="label" startIcon={<Upload />} sx={{ height: 56 }}>Upload Aadhar Card<input type="file" hidden accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => handleFileUpload(e, 'aadhar')} /></Button></Grid>
                  <Grid item xs={12} sm={6} md={4}><Button fullWidth variant="outlined" component="label" startIcon={<Upload />} sx={{ height: 56 }}>Upload PAN Card<input type="file" hidden accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => handleFileUpload(e, 'pan')} /></Button></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Other Document Name" value={customDocName} onChange={(e) => setCustomDocName(e.target.value)} placeholder="Example: Driving License" /></Grid>
                  <Grid item xs={12} sm={6} md={4}><Button fullWidth variant="outlined" component="label" startIcon={<AttachFile />} sx={{ height: 56 }} disabled={!customDocName.trim()}>Upload Other Document<input type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onChange={handleCustomDocUpload} /></Button></Grid>
                  {uploadedDocs.length > 0 && (<Grid item xs={12}><Card variant="outlined"><CardContent><Typography variant="subtitle2" fontWeight={600} sx={{ mb: 2 }}>Uploaded Documents</Typography><List dense>{uploadedDocs.map((doc, index) => (<ListItem key={index}><ListItemText primary={doc.document_name} secondary={doc.file_name}/><ListItemSecondaryAction><IconButton edge="end" onClick={() => removeDocument(index)}><Close /></IconButton></ListItemSecondaryAction></ListItem>))}</List></CardContent></Card></Grid>)}
                </Grid>
              </Paper>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ p: 3 }}>
          <Button onClick={() => setOpenDialog(false)}>Cancel</Button>
          <Button onClick={handleSubmit} variant="contained">Create Employee</Button>
        </DialogActions>
      </Dialog>

      {/* Edit Employee Dialog */}
      <Dialog open={openEditDialog} onClose={() => setOpenEditDialog(false)} maxWidth="lg" fullWidth>
        <DialogTitle>
          <Typography variant="h6" component="div" sx={{ fontWeight: 600 }}>Edit Employee — {selectedEmployee?.first_name} {selectedEmployee?.last_name}</Typography>
        </DialogTitle>
        <DialogContent sx={{ maxHeight: '76vh', overflowY: 'auto', pt: 1 }}>
          <Grid container spacing={2} sx={{ mt: 1 }}>
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'error.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="error">Account &amp; Login</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Employee Code" value={editFormData.employee_code} onChange={(e) => setEditFormData({ ...editFormData, employee_code: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Email (Login ID)" type="email" value={editFormData.email} onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="New Password" type="password" value={editFormData.new_password} onChange={(e) => setEditFormData({ ...editFormData, new_password: e.target.value })} helperText="Leave blank to keep existing. Min 6 chars to change." /></Grid>
                </Grid>
              </Paper>
            </Grid>
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'primary.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="primary">Basic Information</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="First Name" value={editFormData.first_name} onChange={(e) => setEditFormData({ ...editFormData, first_name: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Last Name" value={editFormData.last_name} onChange={(e) => setEditFormData({ ...editFormData, last_name: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Phone" value={editFormData.phone} onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Date of Birth" type="date" InputLabelProps={{ shrink: true }} value={editFormData.date_of_birth} onChange={(e) => setEditFormData({ ...editFormData, date_of_birth: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth select label="Gender" value={editFormData.gender} onChange={(e) => setEditFormData({ ...editFormData, gender: e.target.value })} SelectProps={{ displayEmpty: true }}><MenuItem value="">Select Gender</MenuItem><MenuItem value="male">Male</MenuItem><MenuItem value="female">Female</MenuItem><MenuItem value="other">Other</MenuItem></TextField></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Address" value={editFormData.address} onChange={(e) => setEditFormData({ ...editFormData, address: e.target.value })} /></Grid>
                </Grid>
              </Paper>
            </Grid>
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'secondary.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="secondary">Employment Details</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6} md={4}>
                    <TextField fullWidth select label="Department" value={editFormData.department_id} onChange={(e) => addDepartmentIfNeeded(e.target.value, 'edit')} SelectProps={{ displayEmpty: true, MenuProps: { PaperProps: { style: { maxHeight: 300 } } } }}>
                      <MenuItem value="">Select Department</MenuItem>
                      <MenuItem value="__add__">+ Add new department</MenuItem>
                      {departments.map((dept) => (<MenuItem key={dept.id} value={String(dept.id)}>{dept.name}</MenuItem>))}
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={6} md={4}>
                    <TextField fullWidth select label="Designation" value={editFormData.designation_id} onChange={(e) => addDesignationIfNeeded(e.target.value, 'edit')} SelectProps={{ displayEmpty: true, MenuProps: { PaperProps: { style: { maxHeight: 300 } } } }}>
                      <MenuItem value="">Select Designation</MenuItem>
                      <MenuItem value="__add__">+ Add new designation</MenuItem>
                      {designations.map((desig) => (<MenuItem key={desig.id} value={String(desig.id)}>{desig.title}</MenuItem>))}
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth select label="Employment Type" value={editFormData.employment_type} onChange={(e) => setEditFormData({ ...editFormData, employment_type: e.target.value })} SelectProps={{ displayEmpty: true }}><MenuItem value="full_time">Full Time</MenuItem><MenuItem value="part_time">Part Time</MenuItem><MenuItem value="contract">Contract</MenuItem><MenuItem value="intern">Intern</MenuItem></TextField></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Joining Date" type="date" InputLabelProps={{ shrink: true }} value={editFormData.joining_date} onChange={(e) => setEditFormData({ ...editFormData, joining_date: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth select label="Status" value={editFormData.status} onChange={(e) => setEditFormData({ ...editFormData, status: e.target.value })}><MenuItem value="active">Active</MenuItem><MenuItem value="inactive">Inactive</MenuItem><MenuItem value="terminated">Terminated</MenuItem></TextField></Grid>
                </Grid>
              </Paper>
            </Grid>
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'info.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="info.main">Identity &amp; Bank Details</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Aadhar Number" value={editFormData.aadhar_number} onChange={(e) => setEditFormData({ ...editFormData, aadhar_number: e.target.value.replace(/\D/g, '').slice(0, 12) })} inputProps={{ maxLength: 12 }} helperText="12 digits" /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="PAN Number" value={editFormData.pan_number} onChange={(e) => setEditFormData({ ...editFormData, pan_number: e.target.value.toUpperCase() })} inputProps={{ maxLength: 10 }} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Bank Account Number" value={editFormData.bank_account_number} onChange={(e) => setEditFormData({ ...editFormData, bank_account_number: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="Bank Name" value={editFormData.bank_name} onChange={(e) => setEditFormData({ ...editFormData, bank_name: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6} md={4}><TextField fullWidth label="IFSC Code" value={editFormData.bank_ifsc} onChange={(e) => setEditFormData({ ...editFormData, bank_ifsc: e.target.value.toUpperCase() })} inputProps={{ maxLength: 11 }} /></Grid>
                </Grid>
              </Paper>
            </Grid>
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, bgcolor: 'grey.50' }}>
                <Box sx={{ borderLeft: '4px solid', borderColor: 'success.main', pl: 1, mb: 1 }}><Typography variant="h6" fontWeight={700} color="success.main">Emergency Contact</Typography></Box>
                <Divider sx={{ mb: 2 }} />
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6}><TextField fullWidth label="Emergency Contact Name" value={editFormData.emergency_contact_name} onChange={(e) => setEditFormData({ ...editFormData, emergency_contact_name: e.target.value })} /></Grid>
                  <Grid item xs={12} sm={6}><TextField fullWidth label="Emergency Contact Number" value={editFormData.emergency_contact} onChange={(e) => setEditFormData({ ...editFormData, emergency_contact: e.target.value })} /></Grid>
                </Grid>
              </Paper>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ p: 3 }}>
          <Button onClick={() => setOpenEditDialog(false)}>Cancel</Button>
          <Button onClick={handleEdit} variant="contained">Update Employee</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={openDeleteDialog} onClose={() => setOpenDeleteDialog(false)} maxWidth="sm" PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ fontWeight: 700, color: 'error.main' }}>Remove Employee</DialogTitle>
        <DialogContent>
          <Typography sx={{ mb: 2 }}>
            Are you sure you want to remove <strong>{selectedEmployee ? `${selectedEmployee.first_name} ${selectedEmployee.last_name}` : ''}</strong>?
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            ✅ Their <strong>email address will be freed</strong> — you can create a new employee with the same email immediately.
          </Typography>
          <Typography variant="body2" color="text.secondary">
            📋 Historical records (attendance, payroll, incentives) will be preserved for reporting purposes.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ p: 3 }}>
          <Button onClick={() => setOpenDeleteDialog(false)}>Cancel</Button>
          <Button onClick={handleDelete} variant="contained" color="error" startIcon={<Delete />}>Remove Employee</Button>
        </DialogActions>
      </Dialog>

      {/* View Employee Details Dialog */}
      <Dialog open={openViewDialog} onClose={() => setOpenViewDialog(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ p: 0 }}>
          <Box sx={{ p: 2, bgcolor: 'primary.main', color: 'primary.contrastText', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Stack direction="row" spacing={2} alignItems="center">
              <Person sx={{ fontSize: 32 }} />
              <Box>
                <Typography variant="h6" component="div" fontWeight={700}>
                  {viewProfile?.employee?.first_name} {viewProfile?.employee?.last_name}
                </Typography>
                <Typography variant="caption">{viewProfile?.employee?.employee_code} - {viewProfile?.employee?.designation_title}</Typography>
              </Box>
            </Stack>
            <IconButton color="inherit" onClick={() => setOpenViewDialog(false)}>
              <Close />
            </IconButton>
          </Box>
          <Tabs value={activeTab} onChange={(e, v) => setActiveTab(v)} variant="scrollable" scrollButtons="auto" sx={{ bgcolor: 'grey.100', borderBottom: 1, borderColor: 'divider' }}>
            <Tab label="Profile" />
            <Tab label="Bank & Legal" />
            <Tab label="Attendance" />
            <Tab label="Leave History" />
            <Tab label="Documents" />
            <Tab label="Salary & Shift" />
          </Tabs>
        </DialogTitle>
        <DialogContent sx={{ mt: 2, minHeight: 400 }}>
          {viewProfile && (
            <>
              {activeTab === 0 && (
                <Stack spacing={2}>
                  <Paper variant="outlined" sx={{ p: 2 }}>
                    <Typography variant="subtitle2" color="primary" fontWeight={700} sx={{ mb: 1.5 }}>Contact Details</Typography>
                    <Grid container spacing={2}>
                      <Grid item xs={12} sm={6}><Typography variant="overline" color="text.secondary">Full Name</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.first_name} {viewProfile.employee.last_name}</Typography></Grid>
                      <Grid item xs={12} sm={6}><Typography variant="overline" color="text.secondary">Email Address</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.email}</Typography></Grid>
                      <Grid item xs={12} sm={6}><Typography variant="overline" color="text.secondary">Phone</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.phone || 'N/A'}</Typography></Grid>
                      <Grid item xs={12} sm={6}><Typography variant="overline" color="text.secondary">Emergency Contact Name</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.emergency_contact_name || 'N/A'}</Typography></Grid>
                      <Grid item xs={12} sm={6}><Typography variant="overline" color="text.secondary">Emergency Contact Number</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.emergency_contact || 'N/A'}</Typography></Grid>
                      <Grid item xs={12} sm={6}><Typography variant="overline" color="text.secondary">Address</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.address || 'N/A'}</Typography></Grid>
                    </Grid>
                  </Paper>

                  <Paper variant="outlined" sx={{ p: 2 }}>
                    <Typography variant="subtitle2" color="primary" fontWeight={700} sx={{ mb: 1.5 }}>Employment & Authentication</Typography>
                    <Grid container spacing={2} alignItems="center">
                      <Grid item xs={12} sm={4}><Typography variant="overline" color="text.secondary">Department</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.department_name || 'N/A'}</Typography></Grid>
                      <Grid item xs={12} sm={4}><Typography variant="overline" color="text.secondary">Designation</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.designation_title || 'N/A'}</Typography></Grid>
                      <Grid item xs={12} sm={4}><Typography variant="overline" color="text.secondary">Joining Date</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.joining_date ? new Date(viewProfile.employee.joining_date).toLocaleDateString() : 'N/A'}</Typography></Grid>
                      <Grid item xs={12} sm={4}><Typography variant="overline" color="text.secondary">Date of Birth</Typography><Typography variant="body1" fontWeight={600}>{viewProfile.employee.date_of_birth ? new Date(viewProfile.employee.date_of_birth).toLocaleDateString() : 'N/A'}</Typography></Grid>
                      <Grid item xs={12} sm={4}><Typography variant="overline" color="text.secondary">Gender</Typography><Typography variant="body1" fontWeight={600} sx={{ textTransform: 'capitalize' }}>{viewProfile.employee.gender || 'N/A'}</Typography></Grid>
                      <Grid item xs={12} sm={4}>
                        <Typography variant="overline" color="text.secondary">Authentication</Typography>
                        <Box sx={{ mt: 0.5 }}>
                          <Button variant="outlined" size="small" onClick={handleOpenResetPassword}>Reset Password</Button>
                        </Box>
                      </Grid>
                      <Grid item xs={12}>
                        <Typography variant="overline" color="text.secondary">Password</Typography>
                        <Typography variant="body2" fontWeight={600}>
                          {lastResetPasswordInfo.employeeId === viewProfile.employee.id
                            ? lastResetPasswordInfo.password
                            : 'Not available for current password. Reset this employee password to show here.'}
                        </Typography>
                      </Grid>
                    </Grid>
                  </Paper>
                </Stack>
              )}

              {activeTab === 1 && (
                <Grid container spacing={3}>
                  <Grid item xs={12} md={6}>
                    <Typography variant="overline" color="text.secondary">Bank Name</Typography>
                    <Typography variant="body1" fontWeight={600} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}><AccountBalance fontSize="small" color="action" /> {viewProfile.employee.bank_name || 'Not provided'}</Typography>
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <Typography variant="overline" color="text.secondary">Account Number</Typography>
                    <Typography variant="body1" fontWeight={600}>{viewProfile.employee.bank_account_number || 'Not provided'}</Typography>
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <Typography variant="overline" color="text.secondary">IFSC Code</Typography>
                    <Typography variant="body1" fontWeight={600}>{viewProfile.employee.bank_ifsc || 'Not provided'}</Typography>
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <Divider sx={{ my: 1 }} />
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <Typography variant="overline" color="text.secondary">Aadhaar Number</Typography>
                    <Typography variant="body1" fontWeight={600}>{viewProfile.employee.aadhar_number || 'Not provided'}</Typography>
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <Typography variant="overline" color="text.secondary">PAN Number</Typography>
                    <Typography variant="body1" fontWeight={600}>{viewProfile.employee.pan_number || 'Not provided'}</Typography>
                  </Grid>
                </Grid>
              )}

              {activeTab === 2 && (
                <Box>
                  <Grid container spacing={2} sx={{ mb: 3 }}>
                    <Grid item xs={4}>
                      <Paper variant="outlined" sx={{ p: 2, textAlign: 'center' }}>
                        <Typography variant="caption" display="block" color="text.secondary">Present</Typography>
                        <Typography variant="h5" fontWeight={700} color="success.main">{viewProfile.attendance?.summary?.present_count ?? 0}</Typography>
                      </Paper>
                    </Grid>
                    <Grid item xs={4}>
                      <Paper variant="outlined" sx={{ p: 2, textAlign: 'center' }}>
                        <Typography variant="caption" display="block" color="text.secondary">Absent</Typography>
                        <Typography variant="h5" fontWeight={700} color="error.main">{viewProfile.attendance?.summary?.absent_count ?? 0}</Typography>
                      </Paper>
                    </Grid>
                    <Grid item xs={4}>
                      <Paper variant="outlined" sx={{ p: 2, textAlign: 'center' }}>
                        <Typography variant="caption" display="block" color="text.secondary">On Leave</Typography>
                        <Typography variant="h5" fontWeight={700} color="info.main">{viewProfile.attendance?.summary?.leave_count ?? 0}</Typography>
                      </Paper>
                    </Grid>
                  </Grid>
                  <Typography variant="subtitle2" gutterBottom fontWeight={700}>Recent Logs</Typography>
                  <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 300 }}>
                    <Table size="small" stickyHeader>
                      <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Punch In</TableCell><TableCell>Punch Out</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                      <TableBody>
                        {viewProfile.attendance.records.map((rec) => (
                          <TableRow key={rec.id}>
                            <TableCell>{new Date(rec.work_date).toLocaleDateString()}</TableCell>
                            <TableCell>{rec.punch_in ? new Date(`2000-01-01T${rec.punch_in}`).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-'}</TableCell>
                            <TableCell>{rec.punch_out ? new Date(`2000-01-01T${rec.punch_out}`).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-'}</TableCell>
                            <TableCell><Chip label={rec.status} size="small" variant="outlined" color={rec.status === 'present' ? 'success' : 'default'} /></TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Box>
              )}

              {activeTab === 3 && (
                <Box>
                  <Typography variant="subtitle2" gutterBottom fontWeight={700}>Leave Balances</Typography>
                  <Stack direction="row" spacing={1} sx={{ mb: 3, overflowX: 'auto', pb: 1 }}>
                    {viewProfile.leave.balances.map(bal => (
                      <Paper key={bal.id} variant="outlined" sx={{ p: 1.5, minWidth: 120 }}>
                        <Typography variant="caption" color="text.secondary">{bal.leave_type_name}</Typography>
                        <Typography variant="h6" fontWeight={700}>{bal.remaining_days}/{bal.total_days}</Typography>
                      </Paper>
                    ))}
                  </Stack>
                  <Typography variant="subtitle2" gutterBottom fontWeight={700}>Recent Requests</Typography>
                  <TableContainer component={Paper} variant="outlined">
                    <Table size="small">
                      <TableHead><TableRow><TableCell>Type</TableCell><TableCell>Dates</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                      <TableBody>
                        {viewProfile.leave.requests.map(req => (
                          <TableRow key={req.id}>
                            <TableCell>{req.leave_type_name}</TableCell>
                            <TableCell>{new Date(req.start_date).toLocaleDateString()} - {new Date(req.end_date).toLocaleDateString()}</TableCell>
                            <TableCell><Chip label={req.status} size="small" color={req.status === 'approved' ? 'success' : req.status === 'rejected' ? 'error' : 'warning'} /></TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Box>
              )}

              {activeTab === 4 && (
                <Box>
                  <Typography variant="subtitle2" gutterBottom fontWeight={700}>Submitted Documents</Typography>
                  <Grid container spacing={2}>
                    {viewProfile.documents?.length === 0 ? (
                      <Grid item xs={12}><Typography color="text.secondary" align="center">No documents uploaded for this employee.</Typography></Grid>
                    ) : (
                      viewProfile.documents.map(doc => (
                        <Grid item xs={12} sm={6} key={doc.id}>
                          <Paper variant="outlined" sx={{ p: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <Stack direction="row" spacing={2} alignItems="center">
                              <Description color="primary" />
                              <Box>
                                <Typography variant="body2" fontWeight={600}>{doc.document_name}</Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize' }}>{doc.document_type || 'other'}</Typography>
                                <Typography variant="caption" color="text.secondary">
                                  {new Date(doc.uploaded_at).toLocaleDateString()}
                                </Typography>
                              </Box>
                            </Stack>
                            <IconButton 
                              color="primary" 
                              onClick={async () => {
                                if (doc.file_url.startsWith('data:')) {
                                  const response = await fetch(doc.file_url);
                                  const blob = await response.blob();
                                  const url = URL.createObjectURL(blob);
                                  window.open(url, '_blank');
                                  setTimeout(() => URL.revokeObjectURL(url), 10000);
                                } else {
                                  try {
                                    const response = await apiRequest(doc.file_url);
                                    const blob = new Blob([response], { type: 'application/octet-stream' });
                                    const url = URL.createObjectURL(blob);
                                    window.open(url, '_blank');
                                    setTimeout(() => URL.revokeObjectURL(url), 10000);
                                  } catch (error) {
                                    setMessage(`Failed to open file: ${error.message}`);
                                  }
                                }
                              }} 
                              size="small"
                              disabled={!doc.file_url}
                            >
                              <Visibility />
                            </IconButton>
                          </Paper>
                        </Grid>
                      ))
                    )}
                    {viewProfile.documents?.length > 0 && (
                      <Grid item xs={12}>
                        <Typography variant="caption" color="text.secondary">
                          Documents uploaded via Employee Management. View all in HR Documents page.
                        </Typography>
                      </Grid>
                    )}
                  </Grid>
                </Box>
              )}

              {activeTab === 5 && (
                <Grid container spacing={3}>
                  <Grid item xs={12} md={6}>
                    <Typography variant="subtitle2" color="primary" gutterBottom fontWeight={700}>Salary Structure</Typography>
                    {viewProfile.salary ? (
                      <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                        <Stack spacing={1.25}>
                          {viewProfile.salary.template_name && (
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                              <Typography variant="body2" color="text.secondary">Salary Structure:</Typography>
                              <Typography variant="body2" fontWeight={700} sx={{ textAlign: 'right' }}>{viewProfile.salary.template_name}</Typography>
                            </Box>
                          )}
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                            <Typography variant="body2" color="text.secondary">Monthly Gross:</Typography>
                            <Typography variant="body2" fontWeight={700} color="success.main">
                              ₹{Number(viewProfile.salary.gross_salary ?? viewProfile.salary.basic_salary ?? 0).toLocaleString('en-IN')}
                            </Typography>
                          </Box>
                          {Number(viewProfile.salary.basic_salary || 0) > 0 && (
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                              <Typography variant="body2" color="text.secondary">Basic Salary:</Typography>
                              <Typography variant="body2" fontWeight={700}>
                                ₹{Number(viewProfile.salary.basic_salary).toLocaleString('en-IN')}
                              </Typography>
                            </Box>
                          )}
                          {Number(viewProfile.salary.ctc || 0) > 0 && (
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                              <Typography variant="body2" color="text.secondary">Annual CTC:</Typography>
                              <Typography variant="body2" fontWeight={600}>
                                ₹{Number(viewProfile.salary.ctc).toLocaleString('en-IN')}
                              </Typography>
                            </Box>
                          )}
                          {Array.isArray(viewProfile.salary.components) && viewProfile.salary.components.length > 0 && (
                            <>
                              <Divider />
                              <Typography variant="caption" fontWeight={700} color="text.secondary">
                                Salary Components
                              </Typography>
                              {viewProfile.salary.components.map((comp) => (
                                <Box key={comp.component_id || comp.component_code} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                                  <Typography variant="caption" color={comp.component_type === 'deduction' ? 'error.main' : 'text.secondary'}>
                                    {comp.component_name} ({comp.component_type === 'deduction' ? 'Deduction' : 'Earning'}):
                                  </Typography>
                                  <Typography variant="caption" fontWeight={700} color={comp.component_type === 'deduction' ? 'error.main' : 'text.primary'}>
                                    {comp.component_type === 'deduction' ? '-' : ''}₹{Number(comp.amount || 0).toLocaleString('en-IN')}
                                  </Typography>
                                </Box>
                              ))}
                            </>
                          )}
                          <Divider />
                          <Typography variant="caption" color="text.secondary">
                            Effective from: {viewProfile.salary.effective_from ? new Date(viewProfile.salary.effective_from).toLocaleDateString() : 'N/A'}
                          </Typography>
                        </Stack>
                      </Paper>
                    ) : <Typography color="text.secondary">No salary pattern set</Typography>}
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <Typography variant="subtitle2" color="primary" gutterBottom fontWeight={700}>Shift Details</Typography>
                    {viewProfile.shift ? (
                      <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                        <Stack spacing={1.25}>
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                            <Typography variant="body2" color="text.secondary">Shift Name:</Typography>
                            <Typography variant="body2" fontWeight={700} sx={{ textAlign: 'right' }}>{viewProfile.shift.name}</Typography>
                          </Box>
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                            <Typography variant="body2" color="text.secondary">Timings:</Typography>
                            <Typography variant="body2" fontWeight={700} sx={{ textAlign: 'right' }}>
                              {viewProfile.shift.start_time} - {viewProfile.shift.end_time}
                            </Typography>
                          </Box>
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, alignItems: 'flex-start' }}>
                            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>Working Days:</Typography>
                            <Typography variant="body2" sx={{ textAlign: 'right', fontSize: '0.78rem' }} fontWeight={600}>
                              {Array.isArray(viewProfile.shift.working_days) ? viewProfile.shift.working_days.join(', ') : viewProfile.shift.working_days}
                            </Typography>
                          </Box>
                          {viewProfile.shift.grace_period_minutes != null && (
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                              <Typography variant="body2" color="text.secondary">Grace Period:</Typography>
                              <Typography variant="body2" fontWeight={600}>{viewProfile.shift.grace_period_minutes} mins</Typography>
                            </Box>
                          )}
                          {(viewProfile.shift.min_full_day_hours != null || viewProfile.shift.min_half_day_hours != null) && (
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                              <Typography variant="body2" color="text.secondary">Min Hours (Full / Half):</Typography>
                              <Typography variant="body2" fontWeight={600}>
                                {viewProfile.shift.min_full_day_hours ?? 8}h / {viewProfile.shift.min_half_day_hours ?? 4}h
                              </Typography>
                            </Box>
                          )}
                        </Stack>
                      </Paper>
                    ) : <Typography color="text.secondary">No shift assigned</Typography>}
                  </Grid>
                </Grid>
              )}
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenViewDialog(false)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog open={openResetPasswordDialog} onClose={handleCloseResetPassword} maxWidth="sm" fullWidth>
        <DialogTitle>Reset Password</DialogTitle>
        <DialogContent>
          <Typography>
            Resetting password for <strong>{selectedEmployee ? `${selectedEmployee.first_name} ${selectedEmployee.last_name}` : ''}</strong>.
          </Typography>
          <TextField
            autoFocus
            margin="dense"
            label="New Password"
            type="text"
            fullWidth
            variant="standard"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            error={!!passwordError}
            helperText={passwordError || 'Visible only in this reset dialog.'}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseResetPassword}>Cancel</Button>
          <Button onClick={handleConfirmResetPassword} variant="contained">Confirm</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}






