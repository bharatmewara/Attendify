import { Avatar, Box, Collapse, Drawer, List, ListItemButton, ListItemIcon, ListItemText, Stack, Typography } from '@mui/material';
import { Link, useLocation } from 'react-router-dom';
import { useState } from 'react';
import {
  Dashboard,
  Business,
  BarChart,
  People,
  CheckCircle,
  Edit,
  EventNote,
  AccessTime,
  Celebration,
  MonetizationOn,
  Person,
  AccountBalanceWallet,
  Description,
  Settings,
  ExpandLess,
  ExpandMore,
  Tune,
  AccountTree,
  Group,
  PlayCircle,
  History,
  Receipt,
  Security,
} from '@mui/icons-material';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../lib/api';

const drawerWidth = 274;

const PAYROLL_CHILDREN = [
  { label: 'Overview',             to: '/app/payroll',              icon: AccountBalanceWallet },
  { label: 'Settings',             to: '/app/payroll/settings',     icon: Tune },
  { label: 'Deduction Management', to: '/app/payroll/deductions',   icon: Security },
  { label: 'Preview & Simulator',  to: '/app/payroll/simulator',    icon: BarChart },
  { label: 'Components',           to: '/app/payroll/components',   icon: AccountTree },
  { label: 'Structures',           to: '/app/payroll/templates',    icon: AccountTree },
  { label: 'Assignments',          to: '/app/payroll/assignments',  icon: Group },
  { label: 'Run Payroll',          to: '/app/payroll',              icon: PlayCircle, runOnly: true },
  { label: 'History',              to: '/app/payroll/history',      icon: History },
  { label: 'Audit Log',            to: '/app/payroll/audit',        icon: Security },
];

const Sidebar = ({ mobileOpen, onClose, companyProfile }) => {
  const location = useLocation();
  const { user } = useAuth();
  const [payrollOpen, setPayrollOpen] = useState(
    location.pathname.startsWith('/app/payroll')
  );

  const getNavItems = () => {
    if (user?.role === 'super_admin') {
      return [
        { label: 'Dashboard', to: '/app/dashboard', icon: Dashboard },
        { label: 'Companies', to: '/app/companies', icon: Business },
        { label: 'Plans', to: '/app/plans', icon: BarChart },
        { label: 'Analytics', to: '/app/analytics', icon: BarChart },
        { label: 'Admin Settings', to: '/app/settings', icon: Settings },
      ];
    }
    if (['company_admin', 'hr_manager', 'hr_admin', 'payroll_admin', 'finance', 'manager', 'auditor'].includes(user?.role)) {
      return [
        { label: 'Dashboard',     to: '/app/dashboard',    icon: Dashboard },
        { label: 'Employees',     to: '/app/employees',    icon: People },
        { label: 'Attendance',    to: '/app/attendance',   icon: CheckCircle },
        { label: 'Attendance AR', to: '/app/attendance-er',icon: Edit },
        { label: 'Leave',         to: '/app/leave',        icon: EventNote },
        { label: 'Shifts',        to: '/app/shifts',       icon: AccessTime },
        { label: 'Holidays',      to: '/app/holidays',     icon: Celebration },
        { label: 'Incentives',    to: '/app/incentives',   icon: MonetizationOn },
        { label: 'Clients',       to: '/app/clients',      icon: Person },
        { label: 'Payroll',       to: '/app/payroll',      icon: AccountBalanceWallet, hasChildren: true },
        { label: 'Documents',     to: '/app/documents',    icon: Description },
      ];
    }
    if (user?.role === 'employee') {
      return [
        { label: 'Dashboard',      to: '/app/dashboard',    icon: Dashboard },
        { label: 'My Attendance',  to: '/app/attendance',   icon: CheckCircle },
        { label: 'My ER Requests', to: '/app/attendance-er',icon: Edit },
        { label: 'My Leave',       to: '/app/leave',        icon: EventNote },
        { label: 'My Performance', to: '/app/performance',  icon: BarChart },
        { label: 'Today Status',   to: '/app/incentives',   icon: MonetizationOn },
        { label: 'My Clients',     to: '/app/my-clients',   icon: Person },
        { label: 'My Payslips',    to: '/app/payroll',      icon: Receipt },
        { label: 'My Documents',   to: '/app/documents',    icon: Description },
      ];
    }

    return [];
  };

  const navItems = getNavItems();
  const logoSrc = companyProfile?.logo
    ? companyProfile.logo.startsWith('http')
      ? companyProfile.logo
      : `${API_BASE_URL.replace(/\/api$/, '')}${companyProfile.logo}`
    : '';
  const brandName = user?.role === 'super_admin' ? 'Attendify Pro' : (companyProfile?.company_name || user?.company_name || 'Company Workspace');
  const subLabel = user?.role === 'super_admin'
    ? 'Super Admin'
    : user?.role === 'company_admin'
      ? 'Company Admin'
      : 'Employee Portal';

  const content = (
    <Box
      sx={{
        height: '100%',
        bgcolor: '#FFFFFF',
        color: '#1E293B',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        overflow: 'hidden',
        borderRight: '1px solid #E2E8F0',
      }}
    >
      {/* Brand Header */}
      <Box
        sx={{
          px: 2.5,
          pt: 2.5,
          pb: 2,
          flexShrink: 0,
          borderBottom: '1px solid #F1F5F9',
          textAlign: 'center',
        }}
      >
        <Stack spacing={1} alignItems="center">
          {logoSrc ? (
            <Box
              component="img"
              src={logoSrc}
              alt={brandName}
              sx={{
                height: 52,
                maxWidth: 160,
                objectFit: 'contain',
              }}
            />
          ) : (
            <Avatar
              variant="rounded"
              sx={{
                width: 48,
                height: 48,
                background: 'linear-gradient(135deg, #4F46E5 0%, #9333EA 100%)',
                color: '#FFFFFF',
                fontWeight: 800,
                borderRadius: 2.5,
                boxShadow: '0 4px 12px rgba(79, 70, 229, 0.25)',
              }}
            >
              {String(brandName || 'A').charAt(0).toUpperCase()}
            </Avatar>
          )}
          <Box sx={{ minWidth: 0, width: '100%' }}>
            <Typography
              fontWeight={800}
              sx={{
                fontSize: '0.98rem',
                lineHeight: 1.2,
                color: '#0F172A',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {brandName}
            </Typography>
            <Typography
              variant="caption"
              sx={{
                color: '#6D28D9',
                fontSize: '0.68rem',
                fontWeight: 700,
                display: 'block',
                mt: 0.3,
                textTransform: 'uppercase',
                letterSpacing: '0.07em',
              }}
            >
              {subLabel}
            </Typography>
          </Box>
        </Stack>
      </Box>

      {/* Scrollable Navigation Links */}
      <List sx={{ width: '100%', bgcolor: 'transparent', overflowY: 'auto', flex: 1, p: 2, pt: 1.5, pb: 8 }}>
        {navItems.map((item) => {
          const isPayrollParent = item.hasChildren && location.pathname.startsWith('/app/payroll');
          const isActive = !item.hasChildren && (
            location.pathname === item.to ||
            (item.to !== '/app/attendance' && item.to !== '/app/payroll' && location.pathname.startsWith(item.to))
          );
          const IconComponent = item.icon;
          const activeGradient = 'linear-gradient(90deg, #4F46E5 0%, #8B5CF6 100%)';
          const itemColor = (isActive || isPayrollParent) ? '#FFFFFF' : '#334155';
          const iconColor = (isActive || isPayrollParent) ? '#FFFFFF' : '#475569';

          if (item.hasChildren) {
            return (
              <Box key={item.to}>
                <ListItemButton
                  onClick={() => setPayrollOpen(p => !p)}
                  sx={{
                    borderRadius: 2.5,
                    mb: 0.6,
                    py: 1,
                    px: 1.75,
                    background: isPayrollParent ? `${activeGradient} !important` : 'transparent !important',
                    boxShadow: isPayrollParent ? '0 6px 16px rgba(99, 102, 241, 0.28)' : 'none',
                    '&:hover': {
                      background: isPayrollParent ? activeGradient : '#F1F5F9 !important',
                    },
                  }}
                >
                  <ListItemIcon sx={{ color: `${iconColor} !important`, minWidth: 38 }}>
                    <IconComponent fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary={item.label}
                    primaryTypographyProps={{ sx: { color: `${itemColor} !important`, fontSize: '0.88rem !important', fontWeight: isPayrollParent ? '700 !important' : '600 !important' } }}
                  />
                  {payrollOpen ? <ExpandLess sx={{ color: isPayrollParent ? '#FFFFFF' : '#64748B', fontSize: 18 }} /> : <ExpandMore sx={{ color: isPayrollParent ? '#FFFFFF' : '#64748B', fontSize: 18 }} />}
                </ListItemButton>
                <Collapse in={payrollOpen} timeout="auto">
                  <List disablePadding sx={{ pl: 2, mb: 0.5 }}>
                    {PAYROLL_CHILDREN.filter(c => !c.runOnly).map(child => {
                      const childActive = child.to === '/app/payroll'
                        ? location.pathname === '/app/payroll'
                        : location.pathname.startsWith(child.to);
                      const ChildIcon = child.icon;
                      const childColor = childActive ? '#4F46E5' : '#64748B';
                      return (
                        <ListItemButton
                          key={child.to + child.label}
                          component={Link}
                          to={child.to}
                          onClick={onClose}
                          sx={{
                            borderRadius: 2,
                            mb: 0.35,
                            py: 0.65,
                            backgroundColor: childActive ? '#EEF2FF !important' : 'transparent !important',
                            '&:hover': { backgroundColor: '#F8FAFC !important' },
                          }}
                        >
                          <ListItemIcon sx={{ color: `${childColor} !important`, minWidth: 34 }}>
                            <ChildIcon sx={{ fontSize: 16 }} />
                          </ListItemIcon>
                          <ListItemText
                            primary={child.label}
                            primaryTypographyProps={{ sx: { color: `${childColor} !important`, fontSize: '0.82rem !important', fontWeight: childActive ? '700 !important' : '500 !important' } }}
                          />
                        </ListItemButton>
                      );
                    })}
                  </List>
                </Collapse>
              </Box>
            );
          }

          return (
            <ListItemButton
              key={item.to + item.label}
              component={Link}
              to={item.to}
              onClick={onClose}
              sx={{
                borderRadius: 2.5,
                mb: 0.6,
                py: 1,
                px: 1.75,
                background: isActive ? `${activeGradient} !important` : 'transparent !important',
                boxShadow: isActive ? '0 6px 16px rgba(99, 102, 241, 0.28)' : 'none',
                '&:hover': {
                  background: isActive ? activeGradient : '#F1F5F9 !important',
                },
                '& .MuiListItemIcon-root': { color: `${iconColor} !important`, minWidth: 38 },
                '& .MuiListItemText-primary': { color: `${itemColor} !important`, fontSize: '0.88rem !important', fontWeight: isActive ? '700 !important' : '600 !important' },
              }}
            >
              <ListItemIcon sx={{ color: `${iconColor} !important`, minWidth: 38 }}>
                <IconComponent fontSize="small" />
              </ListItemIcon>
              <ListItemText
                primary={item.label}
                primaryTypographyProps={{ sx: { color: `${itemColor} !important`, fontSize: '0.88rem !important', fontWeight: isActive ? '700 !important' : '600 !important' } }}
              />
            </ListItemButton>
          );
        })}
      </List>

      {/* Bottom Decorative Purple Wave Footer */}
      <Box
        sx={{
          position: 'relative',
          height: 76,
          flexShrink: 0,
          mt: 'auto',
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        <Box
          component="svg"
          viewBox="0 0 280 80"
          preserveAspectRatio="none"
          sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
        >
          <defs>
            <linearGradient id="sidebarWaveGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#6D28D9" />
              <stop offset="60%" stopColor="#4F46E5" />
              <stop offset="100%" stopColor="#3B82F6" />
            </linearGradient>
          </defs>
          <path d="M0,36 C65,12 135,54 280,10 L280,80 L0,80 Z" fill="url(#sidebarWaveGrad)" />
          <path d="M0,52 C95,28 180,68 280,30 L280,80 L0,80 Z" fill="rgba(255,255,255,0.12)" />
        </Box>
        <Typography
          variant="caption"
          sx={{
            position: 'relative',
            zIndex: 1,
            color: '#FFFFFF',
            fontWeight: 700,
            letterSpacing: '0.03em',
            display: 'block',
            pt: 4.75,
            pl: 2.5,
          }}
        >
          Grow Together
        </Typography>
      </Box>
    </Box>
  );

  return (
    <>
      <Drawer
        variant="permanent"
        sx={{
          width: { xs: 0, md: drawerWidth },
          display: { xs: 'none', md: 'block' },
          '& .MuiDrawer-paper': {
            width: drawerWidth,
            borderRight: 0,
          },
        }}
        open
      >
        {content}
      </Drawer>

      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={onClose}
        sx={{
          display: { xs: 'block', md: 'none' },
          '& .MuiDrawer-paper': { width: drawerWidth, borderRight: 0 },
        }}
      >
        {content}
      </Drawer>
    </>
  );
};

export default Sidebar;
