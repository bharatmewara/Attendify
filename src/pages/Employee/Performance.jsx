import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  AddCircleOutline,
  ArrowBack,
  Bolt,
  CheckCircle,
  EmojiEvents,
  Groups,
  Payments,
  RocketLaunch,
  TrendingUp,
} from '@mui/icons-material';
import { apiRequest } from '../../lib/api';
import TopScrollTableContainer from '../../components/TopScrollTableContainer';

const formatINR = (val, decimals = 0) =>
  `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;

const motivationalBannerCopy = ({ target, salesTotal, targetLeft, targetReached, tierAtTargetBonus }) => {
  if (!target) {
    return {
      headline: 'Every sale builds your momentum!',
      subline: 'Ask your admin to assign a monthly sales target, or climb the Salary Bonus Tiers below.',
      badge: 'Aim High',
    };
  }
  if (targetReached) {
    const surplus = Math.max(0, salesTotal - target);
    return {
      headline: 'Target Completed! Outstanding Work!',
      subline: surplus > 0
        ? `You crossed your ${formatINR(target)} goal by ${formatINR(surplus)} — keep stacking higher tiers!`
        : `You hit 100% of your ${formatINR(target)} monthly goal!`,
      badge: 'Goal Achieved',
    };
  }
  const pct = (salesTotal / target) * 100;
  const rewardHint = tierAtTargetBonus > 0
    ? ` to unlock ${formatINR(tierAtTargetBonus)} Target Bonus!`
    : ' to complete your monthly goal!';
  if (pct >= 90) {
    return {
      headline: `Almost at the finish line — ${formatINR(targetLeft)} left!`,
      subline: `Just one final push${rewardHint}`,
      badge: 'Final Sprint',
    };
  }
  if (pct >= 75) {
    return {
      headline: `Strong surge — only ${formatINR(targetLeft)} to go!`,
      subline: `You have already crossed 75%. Push a little more${rewardHint}`,
      badge: '75%+ Done',
    };
  }
  if (pct >= 50) {
    return {
      headline: `Halfway milestone crossed! ${formatINR(targetLeft)} remaining`,
      subline: `Great pace so far — stay consistent${rewardHint}`,
      badge: 'On Track',
    };
  }
  return {
    headline: `Let's chase ${formatINR(target)} together!`,
    subline: `Every client deal brings you closer — ${formatINR(targetLeft)} needed${rewardHint}`,
    badge: 'Kickstart Month',
  };
};

function SalesDetailsTable({ rows = [], emptyMessage = 'No records.' }) {
  return (
    <TopScrollTableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
      <Table size="small" sx={{ minWidth: 1680 }}>
        <TableHead>
          <TableRow sx={{ bgcolor: 'grey.50', '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
            <TableCell>Client</TableCell>
            <TableCell>Product</TableCell>
            <TableCell>Type</TableCell>
            <TableCell>Payment</TableCell>
            <TableCell>SMS Qty</TableCell>
            <TableCell align="right">Gross Price (₹)</TableCell>
            <TableCell align="right">Target Credit (₹)</TableCell>
            <TableCell align="right">Incentive (₹)</TableCell>
            <TableCell>Mobile</TableCell>
            <TableCell>Email</TableCell>
            <TableCell>Location</TableCell>
            <TableCell>Panel User</TableCell>
            <TableCell>Panel Pass</TableCell>
            <TableCell>Date</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id} hover>
              <TableCell sx={{ maxWidth: 240, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 600 }}>
                {row.client_name || '—'}
              </TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.product_name || '—'}</TableCell>
              <TableCell>
                <Chip
                  size="small"
                  label={String(row.package_type || '').toLowerCase() === 'renew' ? 'Renew' : 'New'}
                  color={String(row.package_type || '').toLowerCase() === 'renew' ? 'default' : 'primary'}
                  variant="outlined"
                />
              </TableCell>
              <TableCell>{row.payment_mode || 'N/A'}</TableCell>
              <TableCell>{row.sms_quantity ? Number(row.sms_quantity).toLocaleString('en-IN') : '—'}</TableCell>
              <TableCell align="right">{formatINR(row.price_gross || row.price || 0)}</TableCell>
              <TableCell align="right" sx={{ fontWeight: 700, color: 'primary.main', whiteSpace: 'nowrap' }}>
                {formatINR(row.sales_contribution ?? row.price ?? 0)}
                {Number(row.rule_percentage || 0) > 0 ? (
                  <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                    ({Number(row.rule_percentage)}%)
                  </Typography>
                ) : null}
              </TableCell>
              <TableCell align="right" sx={{ fontWeight: 700, color: 'success.main' }}>
                {formatINR(row.incentive_amount || 0, 2)}
              </TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                {row.client_mobile_1 || row.clientMobile1 || row.client_mobile_2 || row.clientMobile2
                  ? `${row.client_mobile_1 || row.clientMobile1 || ''}${(row.client_mobile_2 || row.clientMobile2) ? `, ${row.client_mobile_2 || row.clientMobile2}` : ''}`
                  : '—'}
              </TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.client_email || row.clientEmail || '—'}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.client_location || row.clientLocation || '—'}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.client_panel_username || row.clientPanelUsername || '—'}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.client_panel_password || row.clientPanelPassword || '—'}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                {row.approved_at ? new Date(row.approved_at).toLocaleDateString('en-IN') : 'N/A'}
              </TableCell>
            </TableRow>
          ))}
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={14}>
                <Typography variant="body2" color="text.secondary">{emptyMessage}</Typography>
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
    </TopScrollTableContainer>
  );
}

export default function EmployeePerformance() {
  const navigate = useNavigate();
  const now = useMemo(() => new Date(), []);
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [data, setData] = useState(null);
  const [history, setHistory] = useState(null);
  const [salaryTiers, setSalaryTiers] = useState([]);
  const [monthsBack, setMonthsBack] = useState(6);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState({ type: '', text: '' });
  const [officeOnlyBlocked, setOfficeOnlyBlocked] = useState(false);

  const load = useCallback(async (nextMonth, nextYear) => {
    try {
      const qs = new URLSearchParams();
      qs.set('month', String(nextMonth));
      qs.set('year', String(nextYear));
      const res = await apiRequest(`/incentives/performance?${qs.toString()}`);
      setData(res || null);
      setOfficeOnlyBlocked(false);
      setMessage({ type: '', text: '' });
    } catch (error) {
      const msg = String(error?.message || 'Request failed');
      if (msg.toLowerCase().includes('office') || msg.includes('403')) {
        setOfficeOnlyBlocked(true);
        setData(null);
        setMessage({ type: 'warning', text: 'Sales, targets, and incentives can be viewed only from office-approved network.' });
        return;
      }
      setMessage({ type: 'error', text: msg });
    }
  }, []);

  const loadHistory = useCallback(async (nextMonthsBack) => {
    try {
      const qs = new URLSearchParams();
      qs.set('months_back', String(nextMonthsBack));
      const res = await apiRequest(`/incentives/performance/history?${qs.toString()}`);
      setHistory(res || null);
      setOfficeOnlyBlocked(false);
    } catch (error) {
      const msg = String(error?.message || 'Request failed');
      if (msg.toLowerCase().includes('office') || msg.includes('403')) {
        setOfficeOnlyBlocked(true);
        setHistory(null);
        setMessage({ type: 'warning', text: 'Sales, targets, and incentives can be viewed only from office-approved network.' });
        return;
      }
      setMessage({ type: 'error', text: msg });
    }
  }, []);

  const loadTiers = useCallback(async () => {
    try {
      const tiers = await apiRequest('/incentives/targets/tiers');
      const sorted = (Array.isArray(tiers) ? tiers : [])
        .slice()
        .sort((a, b) => Number(a.min_sales_amount || 0) - Number(b.min_sales_amount || 0));
      setSalaryTiers(sorted);
    } catch {
      setSalaryTiers([]);
    }
  }, []);

  useEffect(() => {
    const initMonth = now.getMonth() + 1;
    const initYear = now.getFullYear();
    load(initMonth, initYear);
    loadHistory(6);
    loadTiers();
  }, [load, loadHistory, loadTiers, now]);

  const summary = data?.summary || null;
  const target = data?.target_sales_amount ? Number(data.target_sales_amount) : null;
  const salesTotal = Number(summary?.sales_total || 0);
  const grossVolume = Number(summary?.transaction_amount_total || summary?.sales_gross_total || 0);
  const clientsTotal = Number(summary?.clients_total || 0);
  const newCount = Number(summary?.new_count || 0);
  const renewCount = Number(summary?.renew_count || 0);
  const smsTotal = Number(summary?.sms_total || 0);

  const incentivesTotal = Number(summary?.incentives_total || 0);
  const incEarned = summary?.incentives_earned !== undefined ? Number(summary.incentives_earned) : incentivesTotal;
  const incPending = Number(summary?.incentives_pending || 0);
  const incPaid = Number(summary?.incentives_paid || 0);

  const rawPct = target ? Math.round((salesTotal / target) * 100) : null;
  const ringPct = target ? Math.min(100, Math.max(0, rawPct || 0)) : 0;
  const targetLeft = target ? Math.max(0, target - salesTotal) : null;
  const targetReached = Boolean(target && (data?.target_reached || salesTotal >= target));

  const avgDealContribution = clientsTotal > 0 ? salesTotal / clientsTotal : 0;
  const estClientsLeft =
    targetLeft !== null && targetLeft > 0 && avgDealContribution > 0
      ? Math.max(1, Math.ceil(targetLeft / avgDealContribution))
      : 0;

  const unlockedBonus = Number(data?.target_bonus || 0);
  const tierAtTargetBonus = Number(data?.tier_at_target?.target_total_salary || 0);
  const nextTier = salaryTiers.find((t) => Number(t.min_sales_amount || 0) > salesTotal) || null;
  const highestUnlockedTier = data?.tier_applied || null;

  const cheer = motivationalBannerCopy({
    target,
    salesTotal,
    targetLeft,
    targetReached,
    tierAtTargetBonus: tierAtTargetBonus || Number(nextTier?.target_total_salary || 0),
  });

  const periodLabel = useMemo(
    () => new Date(year, Math.max(0, month - 1), 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' }),
    [month, year],
  );

  const historyGroups = useMemo(
    () => (Array.isArray(history?.groups) ? history.groups : []),
    [history],
  );
  const maxHistorySales = useMemo(
    () => historyGroups.reduce((max, g) => Math.max(max, Number(g.summary?.sales_total || 0), target || 0), 0),
    [historyGroups, target],
  );

  const searchNorm = String(search || '').trim().toLowerCase();
  const filteredHistoryGroups = useMemo(() => {
    if (!searchNorm) return historyGroups;
    return historyGroups
      .map((g) => ({
        ...g,
        details: (g.details || []).filter((row) => {
          const hay = [
            row.client_name,
            row.client_mobile_1,
            row.client_mobile_2,
            row.client_email,
            row.client_panel_username,
            row.product_name,
            row.client_location,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(searchNorm);
        }),
      }))
      .filter((g) => (g.details || []).length > 0);
  }, [historyGroups, searchNorm]);

  const heroGradient = targetReached
    ? 'linear-gradient(135deg, #059669 0%, #0D9488 45%, #4F46E5 100%)'
    : rawPct !== null && rawPct >= 75
    ? 'linear-gradient(135deg, #4F46E5 0%, #7C3AED 55%, #DB2777 100%)'
    : 'linear-gradient(135deg, #312E81 0%, #4F46E5 55%, #0284C7 100%)';

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 1280, mx: 'auto' }}>
      <Stack spacing={3}>
        {message.text ? <Alert severity={message.type || 'info'}>{message.text}</Alert> : null}

        {/* Page Header + Controls */}
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ xs: 'stretch', md: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Button variant="outlined" startIcon={<ArrowBack />} onClick={() => navigate('/app/dashboard')}>
              Back
            </Button>
            <Box>
              <Typography variant="h5" fontWeight={900}>My Performance &amp; Target Hub</Typography>
              <Typography variant="body2" color="text.secondary">
                Track target progress, unlock Salary Bonus tiers, and celebrate milestones for {periodLabel}.
              </Typography>
            </Box>
          </Stack>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ xs: 'stretch', sm: 'center' }}>
            <TextField
              size="small"
              select
              label="Month"
              value={month}
              onChange={(e) => setMonth(Number(e.target.value) || 1)}
              sx={{ width: { xs: '100%', sm: 135 } }}
            >
              {Array.from({ length: 12 }, (_, idx) => (
                <MenuItem key={idx + 1} value={idx + 1}>
                  {new Date(2026, idx, 1).toLocaleString('en-IN', { month: 'short' })} ({idx + 1})
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              label="Year"
              type="number"
              value={year}
              onChange={(e) => setYear(Number(e.target.value) || now.getFullYear())}
              sx={{ width: { xs: '100%', sm: 110 } }}
            />
            <Button variant="contained" onClick={() => load(month, year)} disabled={officeOnlyBlocked}>
              Load
            </Button>
            <Button
              variant="outlined"
              color="secondary"
              startIcon={<AddCircleOutline />}
              onClick={() => navigate('/app/incentives')}
            >
              Submit Sale
            </Button>
          </Stack>
        </Stack>

        {/* Hero Target Showcase Card */}
        <Card
          sx={{
            borderRadius: 4,
            background: heroGradient,
            color: '#FFFFFF',
            boxShadow: '0 14px 36px rgba(79, 70, 229, 0.25)',
            overflow: 'hidden',
          }}
        >
          <CardContent sx={{ p: { xs: 2.5, md: 3.5 } }}>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'auto 1fr minmax(240px, 300px)' },
                gap: 3,
                alignItems: 'center',
              }}
            >
              {/* Circular Gauge */}
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                <Box sx={{ position: 'relative', display: 'inline-flex' }}>
                  <CircularProgress
                    variant="determinate"
                    value={100}
                    size={132}
                    thickness={5}
                    sx={{ color: 'rgba(255,255,255,0.20)' }}
                  />
                  <CircularProgress
                    variant="determinate"
                    value={ringPct}
                    size={132}
                    thickness={5}
                    sx={{
                      color: targetReached ? '#A7F3D0' : '#FDE68A',
                      position: 'absolute',
                      left: 0,
                    }}
                  />
                  <Box
                    sx={{
                      inset: 0,
                      position: 'absolute',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Typography variant="h4" fontWeight={900} sx={{ lineHeight: 1 }}>
                      {rawPct !== null ? `${ringPct}%` : '—'}
                    </Typography>
                    <Typography variant="caption" sx={{ opacity: 0.9, fontWeight: 600 }}>
                      {target ? (targetReached ? 'Goal Hit' : 'of Goal') : 'No Target'}
                    </Typography>
                  </Box>
                </Box>
                <Chip
                  size="small"
                  icon={targetReached ? <EmojiEvents sx={{ color: '#065F46 !important' }} /> : <RocketLaunch sx={{ color: '#312E81 !important' }} />}
                  label={
                    target && salesTotal > target
                      ? (salesTotal / target >= 1.5
                          ? `${(salesTotal / target).toFixed(1).replace(/\.0$/, '')}x Target`
                          : `Goal +${rawPct - 100}%`)
                      : cheer.badge
                  }
                  sx={{
                    bgcolor: targetReached ? '#A7F3D0' : '#FDE68A',
                    color: targetReached ? '#065F46' : '#312E81',
                    fontWeight: 800,
                  }}
                />
              </Box>

              {/* Center Goal Progress & Motivation */}
              <Stack spacing={1.5}>
                <Box>
                  <Typography variant="overline" sx={{ opacity: 0.85, letterSpacing: 1.2, fontWeight: 700 }}>
                    {periodLabel} • Monthly Target Spotlight
                  </Typography>
                  <Typography variant="h5" fontWeight={900} sx={{ mt: 0.25 }}>
                    {cheer.headline}
                  </Typography>
                  <Typography variant="body2" sx={{ opacity: 0.92, mt: 0.5 }}>
                    {cheer.subline}
                  </Typography>
                </Box>

                <Box>
                  <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
                    <Typography variant="body2" fontWeight={700}>
                      Achieved: {formatINR(salesTotal)}
                    </Typography>
                    <Typography variant="body2" fontWeight={700}>
                      Target: {target ? formatINR(target) : 'Not Assigned'}
                    </Typography>
                  </Stack>
                  <LinearProgress
                    variant="determinate"
                    value={ringPct}
                    sx={{
                      height: 12,
                      borderRadius: 999,
                      bgcolor: 'rgba(255,255,255,0.22)',
                      '& .MuiLinearProgress-bar': {
                        borderRadius: 999,
                        bgcolor: targetReached ? '#6EE7B7' : '#FDE047',
                      },
                    }}
                  />
                </Box>

                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  <Chip
                    size="small"
                    label={targetLeft !== null ? (targetLeft > 0 ? `Remaining: ${formatINR(targetLeft)}` : 'Target Completed!') : 'Target not set'}
                    sx={{ bgcolor: 'rgba(255,255,255,0.18)', color: '#FFF', fontWeight: 700 }}
                  />
                  {target && salesTotal > target ? (
                    <Chip
                      size="small"
                      label={`+${formatINR(salesTotal - target)} Above Target`}
                      sx={{ bgcolor: 'rgba(167, 243, 208, 0.24)', color: '#ECFDF5', fontWeight: 700 }}
                    />
                  ) : null}
                  {estClientsLeft > 0 ? (
                    <Chip
                      size="small"
                      label={`~${estClientsLeft} deal${estClientsLeft === 1 ? '' : 's'} left at your avg size`}
                      sx={{ bgcolor: 'rgba(255,255,255,0.18)', color: '#FFF', fontWeight: 600 }}
                    />
                  ) : null}
                  {nextTier ? (
                    <Chip
                      size="small"
                      label={`Next Tier (${formatINR(nextTier.min_sales_amount)}): ${formatINR(Number(nextTier.min_sales_amount) - salesTotal)} away`}
                      sx={{ bgcolor: 'rgba(255,255,255,0.18)', color: '#FFF', fontWeight: 600 }}
                    />
                  ) : null}
                </Stack>
              </Stack>

              {/* Right Target Bonus Reward Callout */}
              <Paper
                elevation={0}
                sx={{
                  p: 2.25,
                  borderRadius: 3,
                  bgcolor: 'rgba(255, 255, 255, 0.14)',
                  backdropFilter: 'blur(8px)',
                  border: '1px solid rgba(255, 255, 255, 0.28)',
                  color: '#FFFFFF',
                }}
              >
                <Stack spacing={1}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <EmojiEvents sx={{ color: '#FDE047' }} />
                    <Typography variant="caption" fontWeight={800} textTransform="uppercase" sx={{ letterSpacing: 0.8 }}>
                      Target Bonus Reward
                    </Typography>
                  </Stack>

                  {unlockedBonus > 0 ? (
                    <>
                      <Typography variant="h4" fontWeight={900} sx={{ color: '#A7F3D0' }}>
                        +{formatINR(unlockedBonus)}
                      </Typography>
                      <Typography variant="body2" sx={{ opacity: 0.95 }}>
                        Unlocked for {formatINR(highestUnlockedTier?.min_sales_amount || salesTotal)} tier — added on top of Base Salary!
                      </Typography>
                    </>
                  ) : tierAtTargetBonus > 0 ? (
                    <>
                      <Typography variant="h4" fontWeight={900} sx={{ color: '#FDE68A' }}>
                        +{formatINR(tierAtTargetBonus)}
                      </Typography>
                      <Typography variant="body2" sx={{ opacity: 0.92 }}>
                        {targetReached
                          ? `Reach ${formatINR(nextTier?.min_sales_amount || target)} sales tier to unlock!`
                          : `Complete your ${formatINR(target)} target to unlock this bonus in salary!`}
                      </Typography>
                    </>
                  ) : nextTier ? (
                    <>
                      <Typography variant="h4" fontWeight={900} sx={{ color: '#FDE68A' }}>
                        +{formatINR(nextTier.target_total_salary)}
                      </Typography>
                      <Typography variant="body2" sx={{ opacity: 0.92 }}>
                        Unlock at {formatINR(nextTier.min_sales_amount)} sales ({formatINR(Math.max(0, Number(nextTier.min_sales_amount) - salesTotal))} to go)
                      </Typography>
                    </>
                  ) : (
                    <>
                      <Typography variant="h5" fontWeight={900}>
                        {formatINR(incEarned, 2)}
                      </Typography>
                      <Typography variant="body2" sx={{ opacity: 0.9 }}>
                        Total Earned Incentives this month
                      </Typography>
                    </>
                  )}
                </Stack>
              </Paper>
            </Box>
          </CardContent>
        </Card>

        {/* 4 Clean KPI Cards */}
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
            gap: 2,
          }}
        >
          <Card sx={{ borderRadius: 3, borderLeft: '4px solid #4F46E5', boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
            <CardContent sx={{ p: 2.25 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="caption" color="text.secondary" fontWeight={700} textTransform="uppercase">
                  Eligible Target Sales
                </Typography>
                <TrendingUp fontSize="small" color="primary" />
              </Stack>
              <Typography variant="h5" fontWeight={900} color="primary.main" sx={{ my: 0.5 }}>
                {formatINR(salesTotal)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Gross Volume: {formatINR(grossVolume)}
              </Typography>
            </CardContent>
          </Card>

          <Card
            sx={{
              borderRadius: 3,
              borderLeft: `4px solid ${targetReached ? '#10B981' : '#F59E0B'}`,
              boxShadow: '0 4px 16px rgba(15,23,42,0.06)',
            }}
          >
            <CardContent sx={{ p: 2.25 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="caption" color="text.secondary" fontWeight={700} textTransform="uppercase">
                  {targetReached ? 'Target Bonus Earned' : 'Target Remaining'}
                </Typography>
                <Bolt fontSize="small" sx={{ color: targetReached ? 'success.main' : 'warning.main' }} />
              </Stack>
              <Typography
                variant="h5"
                fontWeight={900}
                sx={{ my: 0.5, color: targetReached ? 'success.main' : 'warning.main' }}
              >
                {targetReached
                  ? `+${formatINR(unlockedBonus)}`
                  : targetLeft !== null
                  ? formatINR(targetLeft)
                  : 'No Target'}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {targetReached
                  ? 'Target 100% Completed'
                  : target
                  ? `Out of ${formatINR(target)} goal`
                  : 'Contact admin to assign'}
              </Typography>
            </CardContent>
          </Card>

          <Card sx={{ borderRadius: 3, borderLeft: '4px solid #10B981', boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
            <CardContent sx={{ p: 2.25 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="caption" color="text.secondary" fontWeight={700} textTransform="uppercase">
                  Earned Incentives
                </Typography>
                <Payments fontSize="small" color="success" />
              </Stack>
              <Typography variant="h5" fontWeight={900} color="success.main" sx={{ my: 0.5 }}>
                {formatINR(incEarned, 2)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {incPending > 0 ? `+${formatINR(incPending, 2)} pending review` : `Paid: ${formatINR(incPaid, 2)}`}
              </Typography>
            </CardContent>
          </Card>

          <Card sx={{ borderRadius: 3, borderLeft: '4px solid #0EA5E9', boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
            <CardContent sx={{ p: 2.25 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="caption" color="text.secondary" fontWeight={700} textTransform="uppercase">
                  Closed Deals
                </Typography>
                <Groups fontSize="small" color="info" />
              </Stack>
              <Typography variant="h5" fontWeight={900} color="info.main" sx={{ my: 0.5 }}>
                {clientsTotal} {clientsTotal === 1 ? 'Client' : 'Clients'}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                New: {newCount} • Renew: {renewCount} • SMS: {smsTotal.toLocaleString('en-IN')}
              </Typography>
            </CardContent>
          </Card>
        </Box>

        {/* Salary Bonus Milestone Tiers */}
        {salaryTiers.length > 0 ? (
          <Card sx={{ borderRadius: 3, boxShadow: '0 4px 20px rgba(15,23,42,0.06)' }}>
            <CardContent sx={{ p: { xs: 2.25, md: 3 } }}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1.5}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', sm: 'center' }}
                sx={{ mb: 2 }}
              >
                <Box>
                  <Typography variant="h6" fontWeight={900}>
                    Target Bonus Milestones
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Hit your assigned monthly target and cross a sales tier to add its full Target Salary as Target Bonus.
                  </Typography>
                </Box>
                {unlockedBonus > 0 ? (
                  <Chip
                    color="success"
                    icon={<CheckCircle />}
                    label={`Current Bonus: +${formatINR(unlockedBonus)}`}
                    sx={{ fontWeight: 700 }}
                  />
                ) : target && !targetReached ? (
                  <Chip
                    color="warning"
                    variant="outlined"
                    label={`Finish ${formatINR(target)} target first to unlock`}
                    sx={{ fontWeight: 700 }}
                  />
                ) : null}
              </Stack>

              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' },
                  gap: 1.75,
                }}
              >
                {salaryTiers.map((tier, idx) => {
                  const minSales = Number(tier.min_sales_amount || 0);
                  const bonusAmt = Number(tier.target_total_salary || 0);
                  const tierPct = minSales > 0 ? Math.min(100, Math.round((salesTotal / minSales) * 100)) : 100;
                  const salesMet = salesTotal >= minSales;
                  const isActiveTier = Boolean(
                    highestUnlockedTier && Number(highestUnlockedTier.min_sales_amount) === minSales,
                  );
                  const unlocked = salesMet && (!target || targetReached);

                  return (
                    <Paper
                      key={`${minSales}-${idx}`}
                      variant="outlined"
                      sx={{
                        p: 2,
                        borderRadius: 2.5,
                        borderColor: isActiveTier ? 'success.main' : unlocked ? 'info.main' : 'divider',
                        borderWidth: isActiveTier ? 2 : 1,
                        bgcolor: isActiveTier ? 'rgba(16, 185, 129, 0.06)' : 'background.paper',
                      }}
                    >
                      <Stack spacing={1}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                          <Typography variant="caption" fontWeight={800} color="text.secondary">
                            TIER {idx + 1} • MIN SALES
                          </Typography>
                          {isActiveTier ? (
                            <Chip size="small" label="Unlocked" color="success" />
                          ) : unlocked ? (
                            <Chip size="small" label="Crossed" color="info" variant="outlined" />
                          ) : salesMet ? (
                            <Chip size="small" label="Finish Target" color="warning" variant="outlined" />
                          ) : (
                            <Chip size="small" label={`${tierPct}%`} variant="outlined" />
                          )}
                        </Stack>

                        <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                          <Typography variant="subtitle1" fontWeight={900}>
                            {formatINR(minSales)}
                          </Typography>
                          <Typography variant="subtitle1" fontWeight={900} color={isActiveTier ? 'success.main' : 'primary.main'}>
                            +{formatINR(bonusAmt)} Bonus
                          </Typography>
                        </Stack>

                        <LinearProgress
                          variant="determinate"
                          value={tierPct}
                          color={isActiveTier || unlocked ? 'success' : 'primary'}
                          sx={{ height: 7, borderRadius: 999 }}
                        />

                        <Typography variant="caption" color="text.secondary">
                          {isActiveTier
                            ? 'Active Target Achievement Bonus'
                            : salesMet && !targetReached
                            ? `Sales crossed tier — ${formatINR(targetLeft)} left for monthly target`
                            : salesMet
                            ? 'Higher tier unlocked'
                            : `${formatINR(Math.max(0, minSales - salesTotal))} more eligible sales to unlock`}
                        </Typography>
                      </Stack>
                    </Paper>
                  );
                })}
              </Box>
            </CardContent>
          </Card>
        ) : null}

        {/* 2-Column Trends + Payment Breakdown */}
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: '1.2fr 1fr' },
            gap: 2.5,
          }}
        >
          <Card sx={{ borderRadius: 3, boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
            <CardContent>
              <Typography variant="h6" fontWeight={900} sx={{ mb: 0.5 }}>
                Recent Target &amp; Sales Trend
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Monthly eligible sales &amp; approved incentives across your recent months.
              </Typography>

              {historyGroups.length > 0 ? (
                <Stack spacing={1.5}>
                  {historyGroups.slice(0, 6).map((g) => {
                    const mLabel = new Date(g.year, g.month - 1, 1).toLocaleString('en-IN', {
                      month: 'short',
                      year: 'numeric',
                    });
                    const val = Number(g.summary?.sales_total || 0);
                    const barPct = maxHistorySales > 0 ? Math.min(100, Math.round((val / maxHistorySales) * 100)) : 0;
                    const hitMonthGoal = target ? val >= target : false;
                    return (
                      <Box key={`${g.year}-${g.month}`}>
                        <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.4 }}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Typography variant="body2" fontWeight={800}>{mLabel}</Typography>
                            {hitMonthGoal ? <Chip size="small" label="Target Hit" color="success" sx={{ height: 20, fontSize: 11 }} /> : null}
                          </Stack>
                          <Typography variant="body2" color="text.secondary" fontWeight={600}>
                            {formatINR(val)} • Inc: {formatINR(g.summary?.incentives_total || 0, 2)}
                          </Typography>
                        </Stack>
                        <LinearProgress
                          variant="determinate"
                          value={barPct}
                          color={hitMonthGoal ? 'success' : 'primary'}
                          sx={{ height: 8, borderRadius: 999 }}
                        />
                      </Box>
                    );
                  })}
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary">No historical performance records yet.</Typography>
              )}
            </CardContent>
          </Card>

          <Card sx={{ borderRadius: 3, boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
            <CardContent>
              <Typography variant="h6" fontWeight={900} sx={{ mb: 0.5 }}>
                Payment Breakdown
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Approved gross volume and target credit by payment mode for {periodLabel}.
              </Typography>
              <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: 'grey.50' }}>
                      <TableCell sx={{ fontWeight: 700 }}>Payment Mode</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Gross Volume</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Target Credit</TableCell>
                      <TableCell align="center" sx={{ fontWeight: 700 }}>Deals</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {(data?.payment_breakdown || []).map((row) => (
                      <TableRow key={row.payment_mode} hover>
                        <TableCell sx={{ fontWeight: 600 }}>{row.payment_mode}</TableCell>
                        <TableCell align="right">{formatINR(row.transaction_total || row.total || 0)}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700, color: 'primary.main' }}>
                          {formatINR(row.sales_contribution ?? row.transaction_total ?? 0)}
                        </TableCell>
                        <TableCell align="center">{row.count ?? '—'}</TableCell>
                      </TableRow>
                    ))}
                    {(data?.payment_breakdown || []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4}>
                          <Typography variant="body2" color="text.secondary">No payment data for this month.</Typography>
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </TableBody>
                </Table>
              </Paper>
            </CardContent>
          </Card>
        </Box>

        {/* Approved Sales Details */}
        <Card sx={{ borderRadius: 3, boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
          <CardContent>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} sx={{ mb: 1.5 }} spacing={1}>
              <Box>
                <Typography variant="h6" fontWeight={900}>Approved Sales Details</Typography>
                <Typography variant="body2" color="text.secondary">
                  Each approved sale&apos;s Target Credit counts directly toward your {target ? formatINR(target) : 'monthly'} goal.
                </Typography>
              </Box>
              <Chip color="primary" variant="outlined" label={`Total Target Credit: ${formatINR(salesTotal)}`} sx={{ fontWeight: 700 }} />
            </Stack>
            <SalesDetailsTable
              rows={data?.details || []}
              emptyMessage="No approved sales found for this month."
            />
          </CardContent>
        </Card>

        {/* Month-wise Approved Sales History */}
        <Card sx={{ borderRadius: 3, boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
          <CardContent>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', md: 'center' }} justifyContent="space-between" sx={{ mb: 2 }}>
              <Box>
                <Typography variant="h6" fontWeight={900}>Month-wise Approved Sales</Typography>
                <Typography variant="body2" color="text.secondary">Find any client quickly across months.</Typography>
              </Box>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }}>
                <TextField
                  size="small"
                  select
                  label="Months"
                  value={monthsBack}
                  onChange={(e) => setMonthsBack(Number(e.target.value) || 6)}
                  sx={{ width: { xs: '100%', sm: 140 } }}
                >
                  <MenuItem value={3}>Last 3</MenuItem>
                  <MenuItem value={6}>Last 6</MenuItem>
                  <MenuItem value={12}>Last 12</MenuItem>
                </TextField>
                <Button variant="outlined" onClick={() => loadHistory(monthsBack)} disabled={officeOnlyBlocked}>
                  Load
                </Button>
                <TextField
                  size="small"
                  label="Search client"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  sx={{ width: { xs: '100%', sm: 260 } }}
                  helperText="name / mobile / email / panel"
                />
              </Stack>
            </Stack>

            <Stack spacing={2}>
              {(filteredHistoryGroups || []).map((g) => {
                const label = new Date(g.year, g.month - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
                return (
                  <Paper key={`${g.year}-${g.month}`} variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
                    <Box sx={{ p: 2 }}>
                      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ xs: 'stretch', md: 'center' }}>
                        <Typography fontWeight={900}>{label}</Typography>
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                          <Chip label={`Clients: ${Number(g.summary?.clients_total || 0)}`} />
                          <Chip label={`Target Credit: ${formatINR(g.summary?.sales_total || 0)}`} color="primary" variant="outlined" />
                          {g.summary?.transaction_amount_total ? (
                            <Chip label={`Gross: ${formatINR(g.summary.transaction_amount_total)}`} variant="outlined" />
                          ) : null}
                          <Chip label={`SMS: ${Number(g.summary?.sms_total || 0).toLocaleString('en-IN')}`} variant="outlined" />
                          <Chip label={`Incentives: ${formatINR(g.summary?.incentives_total || 0, 2)}`} color="success" />
                        </Stack>
                      </Stack>
                    </Box>
                    <Divider />
                    <SalesDetailsTable rows={g.details || []} emptyMessage="No records." />
                  </Paper>
                );
              })}

              {(filteredHistoryGroups || []).length === 0 ? (
                <Alert severity="info">
                  {history ? 'No records found for your search.' : 'Click Load to view month-wise approved sales.'}
                </Alert>
              ) : null}
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Box>
  );
}
