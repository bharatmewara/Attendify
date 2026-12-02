import { AppBar, Avatar, Box, Button, Stack, Toolbar, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import NotificationBell from './NotificationBell';

const Topbar = ({ title, subtitle, companyProfile }) => {
  const { user, logout, setSessionToken } = useAuth();
  const navigate = useNavigate();

  const onLogout = () => {
    logout();
    navigate('/auth/login');
  };

  const displayName = user?.full_name || [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.email || 'User';

  const handleExitImpersonation = async () => {
    try {
      const data = await apiRequest('/auth/impersonate-exit');
      setSessionToken(data.token);
      navigate('/app/dashboard');
    } catch {
      logout();
      navigate('/auth/login');
    }
  };

  return (
    <AppBar
      position="sticky"
      color="inherit"
      elevation={0}
      sx={{ borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'rgba(255,255,255,0.92)', backdropFilter: 'blur(10px)' }}
    >
      <Toolbar sx={{ minHeight: 72, px: { xs: 2.5, sm: 3.5, md: 4 }, justifyContent: 'space-between' }}>
        <Box sx={{ ml: { xs: 0.5, sm: 1, md: 2 }, py: 1 }}>
          <Typography variant="h6" fontWeight={800} sx={{ fontSize: { xs: '1.05rem', sm: '1.2rem' }, color: '#0F172A', lineHeight: 1.25, letterSpacing: '-0.01em' }}>
            {title}
          </Typography>
          {subtitle ? (
            <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.8125rem', mt: 0.35, fontWeight: 500 }}>
              {subtitle}
            </Typography>
          ) : null}
        </Box>

        <Stack direction="row" spacing={1.25} alignItems="center">
          {user ? (
            <Typography variant="body2" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>
              {displayName} ({user.role})
              {user.isImpersonated && (
                <Typography component="span" variant="caption" sx={{ ml: 1, bgcolor: 'warning.main', px: 1, py: 0.25, borderRadius: 1, fontWeight: 600 }}>
                  Impersonating
                </Typography>
              )}
            </Typography>
          ) : null}
          {user ? (
            <NotificationBell endpoint={user.role === 'super_admin' ? '/superadmin/notifications' : '/notifications'} />
          ) : null}
          <Avatar sx={{ bgcolor: 'primary.main' }}>{displayName.charAt(0).toUpperCase()}</Avatar>
          
          <Button size="small" variant="outlined" onClick={onLogout}>
            Logout
          </Button>
        </Stack>
      </Toolbar>
    </AppBar>
  );
};

export default Topbar;
