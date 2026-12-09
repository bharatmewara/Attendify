import { useMemo, useState } from 'react';
import { AppBar, Avatar, Box, Button, InputAdornment, MenuItem, Stack, TextField, Toolbar, Typography } from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../lib/api';
import NotificationBell from './NotificationBell';

const ROLE_QUICK_ROUTES = {
  employee: [
    { label: 'Dashboard', to: '/app/dashboard' },
    { label: 'My Attendance', to: '/app/attendance' },
    { label: 'My Leave', to: '/app/leave' },
    { label: 'My Performance', to: '/app/performance' },
    { label: 'My Payslips', to: '/app/payroll' },
    { label: 'My Documents', to: '/app/documents' },
  ],
  company_admin: [
    { label: 'Dashboard', to: '/app/dashboard' },
    { label: 'Employees', to: '/app/employees' },
    { label: 'Attendance', to: '/app/attendance' },
    { label: 'Leave', to: '/app/leave' },
    { label: 'Shifts', to: '/app/shifts' },
    { label: 'Holidays', to: '/app/holidays' },
    { label: 'Payroll', to: '/app/payroll' },
    { label: 'Deduction Management', to: '/app/payroll/deductions' },
  ],
};

const Topbar = ({ companyProfile }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [searchText, setSearchText] = useState('');

  const onLogout = () => {
    logout();
    navigate('/auth/login');
  };

  const displayName = user?.full_name || [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.email || 'User';
  const roleLabel = user?.role === 'employee'
    ? (user?.employee_code || user?.designation_title || 'Employee')
    : (user?.designation_title || (user?.role === 'company_admin' ? 'Company Admin' : user?.role === 'super_admin' ? 'Super Admin' : 'Employee'));

  const apiOrigin = API_BASE_URL.replace(/\/api\/?$/, '');
  const topbarLogoSrc = companyProfile?.topbar_logo
    ? (companyProfile.topbar_logo.startsWith('http') ? companyProfile.topbar_logo : `${apiOrigin}${companyProfile.topbar_logo}`)
    : '';

  const quickRoutes = useMemo(() => ROLE_QUICK_ROUTES[user?.role] || [], [user?.role]);
  const matchingRoutes = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return [];
    return quickRoutes.filter((r) => r.label.toLowerCase().includes(q));
  }, [quickRoutes, searchText]);

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Enter' && matchingRoutes.length > 0) {
      navigate(matchingRoutes[0].to);
      setSearchText('');
    }
  };

  return (
    <AppBar
      position="sticky"
      color="inherit"
      elevation={0}
      sx={{
        borderBottom: '1px solid #EEF2F7',
        bgcolor: 'rgba(255,255,255,0.95)',
        backdropFilter: 'blur(10px)',
      }}
    >
      <Toolbar sx={{ minHeight: 72, px: { xs: 2, sm: 3, md: 4 }, justifyContent: 'space-between', gap: 2 }}>
        <Stack direction="row" spacing={2.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ position: 'relative', width: { xs: '100%', sm: 290, md: 340 }, maxWidth: '100%' }}>
            <TextField
              size="small"
              fullWidth
              placeholder="Search..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRoundedIcon sx={{ color: '#94A3B8', fontSize: 20 }} />
                  </InputAdornment>
                ),
              }}
              sx={{
                '& .MuiOutlinedInput-root': {
                  borderRadius: 999,
                  bgcolor: '#F8FAFC',
                  fontSize: '0.88rem',
                  '& fieldset': { borderColor: '#E2E8F0' },
                  '&:hover fieldset': { borderColor: '#CBD5E1' },
                  '&.Mui-focused fieldset': { borderColor: '#6366F1' },
                },
              }}
            />
            {matchingRoutes.length > 0 && (
              <Box
                sx={{
                  position: 'absolute',
                  top: '105%',
                  left: 0,
                  right: 0,
                  bgcolor: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: 2,
                  boxShadow: '0 10px 25px rgba(15, 23, 42, 0.08)',
                  zIndex: 1300,
                }}
              >
                {matchingRoutes.map((r) => (
                  <MenuItem
                    key={r.to}
                    onClick={() => {
                      navigate(r.to);
                      setSearchText('');
                    }}
                    sx={{ fontSize: '0.85rem', fontWeight: 600 }}
                  >
                    {r.label}
                  </MenuItem>
                ))}
              </Box>
            )}
          </Box>
          {topbarLogoSrc ? (
            <Box
              component="img"
              src={topbarLogoSrc}
              alt={companyProfile?.company_name || 'Company Logo'}
              sx={{
                display: { xs: 'none', sm: 'block' },
                height: 42,
                maxWidth: { sm: 200, lg: 260 },
                objectFit: 'contain',
              }}
            />
          ) : null}
        </Stack>

        <Stack direction="row" spacing={1.5} alignItems="center">
          {user ? (
            <NotificationBell endpoint={user.role === 'super_admin' ? '/superadmin/notifications' : '/notifications'} />
          ) : null}

          <Stack direction="row" spacing={1.25} alignItems="center">
            <Avatar
              sx={{
                width: 38,
                height: 38,
                bgcolor: '#6366F1',
                background: 'linear-gradient(135deg, #4F46E5 0%, #7C3AED 100%)',
                fontWeight: 700,
                fontSize: '0.95rem',
              }}
            >
              {displayName.charAt(0).toUpperCase()}
            </Avatar>
            {user ? (
              <Box sx={{ display: { xs: 'none', sm: 'block' }, lineHeight: 1.2 }}>
                <Typography variant="body2" fontWeight={700} sx={{ color: '#0F172A', lineHeight: 1.2 }}>
                  {displayName}
                  {user.isImpersonated && (
                    <Typography component="span" variant="caption" sx={{ ml: 0.75, bgcolor: 'warning.main', px: 0.75, py: 0.15, borderRadius: 1, fontWeight: 700 }}>
                      Impersonating
                    </Typography>
                  )}
                </Typography>
                <Typography variant="caption" sx={{ color: '#64748B', fontSize: '0.73rem', fontWeight: 500 }}>
                  {roleLabel}
                </Typography>
              </Box>
            ) : null}
          </Stack>

          <Button
            size="small"
            variant="outlined"
            onClick={onLogout}
            sx={{
              borderRadius: 999,
              textTransform: 'none',
              fontWeight: 600,
              borderColor: '#E2E8F0',
              color: '#475569',
              '&:hover': { borderColor: '#CBD5E1', bgcolor: '#F8FAFC' },
            }}
          >
            Logout
          </Button>
        </Stack>
      </Toolbar>
    </AppBar>
  );
};

export default Topbar;
