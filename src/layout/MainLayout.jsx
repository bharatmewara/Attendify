import { useEffect, useState } from 'react';
import { Box, IconButton, Typography } from '@mui/material';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import { Outlet } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Topbar from '../components/Topbar';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

const MainLayout = () => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [companyProfile, setCompanyProfile] = useState(null);
  const { user } = useAuth();

  useEffect(() => {
    const loadCompanyProfile = async () => {
      if (!user || !['company_admin', 'employee'].includes(user.role)) {
        setCompanyProfile(null);
        return;
      }
      try {
        const data = await apiRequest('/organization/companies');
        setCompanyProfile(data || null);
      } catch {
        setCompanyProfile(null);
      }
    };
    loadCompanyProfile();

    const handleProfileUpdated = (event) => {
      if (event?.detail) {
        setCompanyProfile((prev) => ({ ...(prev || {}), ...event.detail }));
      } else {
        loadCompanyProfile();
      }
    };
    window.addEventListener('companyProfileUpdated', handleProfileUpdated);
    return () => window.removeEventListener('companyProfileUpdated', handleProfileUpdated);
  }, [user]);

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: '#F4F6FB' }}>
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} companyProfile={companyProfile} />
      <Box component="main" sx={{ flexGrow: 1, minWidth: 0, overflowX: 'clip' }}>
        <Box sx={{ position: 'relative' }}>
          <Topbar companyProfile={companyProfile} />
          <IconButton
            onClick={() => setMobileOpen(true)}
            sx={{ position: 'absolute', top: 16, right: 16, display: { xs: 'inline-flex', md: 'none' } }}
          >
            <MenuRoundedIcon />
          </IconButton>
        </Box>
        <Outlet context={{ companyProfile }} />
        {companyProfile && (user?.role === 'company_admin' || user?.role === 'employee') ? (
          <Box
            component="footer"
            sx={{
              px: { xs: 2, md: 4 },
              py: 2,
              borderTop: '1px solid',
              borderColor: 'divider',
              bgcolor: 'rgba(255,255,255,0.8)',
            }}
          >
            <Typography variant="body2" color="text.secondary">
              {companyProfile.company_name}
              {companyProfile.address ? ` | ${companyProfile.address}` : ''}
              {companyProfile.phone ? ` | Phone: ${companyProfile.phone}` : ''}
              {companyProfile.tel_no ? ` | Tel: ${companyProfile.tel_no}` : ''}
              {companyProfile.email ? ` | ${companyProfile.email}` : ''}
            </Typography>
          </Box>
        ) : null}
      </Box>
    </Box>
  );
};

export default MainLayout;
