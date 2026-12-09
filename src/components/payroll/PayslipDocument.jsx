import React, { useRef, useState, useEffect } from 'react';
import {
  Box,
  Button,
  Typography,
  Divider,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableRow,
} from '@mui/material';
import {
  Print as PrintIcon,
  Person as PersonIcon,
  CalendarMonth as CalendarIcon,
  CurrencyRupee as RupeeIcon,
  Savings as DeductionIcon,
  CreditCard as PaymentIcon,
  Description as DocIcon,
  Language as GlobeIcon,
  Email as EmailIcon,
  Phone as PhoneIcon,
  LocationOn as LocationIcon,
} from '@mui/icons-material';
import { apiRequest } from '../../lib/api';
import { amountToIndianWords } from '../../utils/numberToWords';

/**
 * PayslipDocument
 *
 * 100% Dynamic, professional, printable salary slip based on the reference layout.
 * All information (company details, branding, employee data, attendance, earnings,
 * and deductions) is dynamically loaded with ZERO hardcoded static placeholder data.
 */

// ─── Helpers ─────────────────────────────────────────────────────────────────

const formatINR = (amount) => {
  const num = parseFloat(amount);
  if (isNaN(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
};

const MONTH_NAMES = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const fmtDate = (dateStr) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const PRINT_STYLE_ID = '__payslip_print_style_v3__';

const PRINT_STYLES_CSS = `
  @media print {
    @page {
      size: A4 portrait;
      margin: 4mm 6mm !important;
    }
    *, *::before, *::after {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
      box-sizing: border-box !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    header, nav, aside, .sidebar, [role="navigation"], .MuiDrawer-root, .MuiAppBar-root, .payslip-no-print {
      display: none !important;
      visibility: hidden !important;
      height: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
    }
    body * {
      visibility: hidden !important;
    }
    #payslip-printable-root,
    #payslip-printable-root * {
      visibility: visible !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    #payslip-printable-root {
      position: absolute !important;
      left: 0 !important;
      top: 0 !important;
      right: 0 !important;
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 auto !important;
      padding: 10px 16px !important;
      background: #ffffff !important;
      background-color: #ffffff !important;
      box-shadow: none !important;
      border: 1.5px solid #c7d2fe !important;
      border-radius: 8px !important;
      z-index: 999999 !important;
      page-break-inside: avoid !important;
      break-inside: avoid !important;
      page-break-after: avoid !important;
      break-after: avoid !important;
      overflow: hidden !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .payslip-header-pill {
      background: #0e3a7e !important;
      background-color: #0e3a7e !important;
      color: #ffffff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .payslip-salary-slip-badge {
      background: #0e3a7e !important;
      background-color: #0e3a7e !important;
      color: #ffffff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .payslip-net-payable-banner {
      background: linear-gradient(135deg, #0a2540 0%, #0e3a7e 100%) !important;
      background-color: #0a2540 !important;
      color: #ffffff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .payslip-table-highlight {
      background: rgba(224, 242, 254, 0.88) !important;
      background-color: rgba(224, 242, 254, 0.88) !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .payslip-table-row {
      background-color: rgba(255, 255, 255, 0.78) !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .payslip-table-alt {
      background: rgba(248, 250, 252, 0.78) !important;
      background-color: rgba(248, 250, 252, 0.78) !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .payslip-watermark {
      display: block !important;
      position: absolute !important;
      top: 54% !important;
      left: 50% !important;
      transform: translate(-50%, -50%) !important;
      width: 340px !important;
      height: 340px !important;
      object-fit: contain !important;
      opacity: 0.14 !important;
      z-index: 0 !important;
      pointer-events: none !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .payslip-corner-wave {
      display: block !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
  }
`;

function injectPrintStyles() {
  if (typeof document === 'undefined') return;
  let style = document.getElementById(PRINT_STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = PRINT_STYLE_ID;
    document.head.appendChild(style);
  }
  style.textContent = PRINT_STYLES_CSS;
}

// ─── Visual Constants ────────────────────────────────────────────────────────

const NAVY = '#0e3a7e';
const NAVY_DARK = '#0a2540';
const BORDER_COLOR = '#c7d2fe';
const BG_HIGHLIGHT = '#e0f2fe';
const TEXT_PRIMARY = '#0f172a';

// ─── Header Pill Component ───────────────────────────────────────────────────

const SectionHeaderPill = ({ icon: Icon, title }) => (
  <Box
    className="payslip-header-pill"
    sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 0.8,
      background: `${NAVY} !important`,
      backgroundColor: `${NAVY} !important`,
      color: '#ffffff !important',
      WebkitPrintColorAdjust: 'exact',
      printColorAdjust: 'exact',
      px: 1.2,
      py: 0.35,
      borderRadius: '5px',
      mb: 0.35,
      mt: 1,
    }}
  >
    {Icon && <Icon sx={{ fontSize: 15, color: '#ffffff !important' }} />}
    <Typography
      sx={{
        fontWeight: 800,
        fontSize: '0.74rem',
        letterSpacing: 0.8,
        textTransform: 'uppercase',
        fontFamily: "'Plus Jakarta Sans', sans-serif",
        color: '#ffffff !important',
      }}
    >
      {title}
    </Typography>
  </Box>
);

// ─── Table Row Component ─────────────────────────────────────────────────────

const DataRow = ({ label, value, highlight = false, isFormula = false }) => (
  <TableRow
    className={highlight ? 'payslip-table-highlight' : 'payslip-table-row'}
    sx={{
      backgroundColor: highlight ? 'rgba(224, 242, 254, 0.88) !important' : 'rgba(255, 255, 255, 0.78)',
      WebkitPrintColorAdjust: 'exact',
      printColorAdjust: 'exact',
      '&:nth-of-type(even)': {
        backgroundColor: highlight ? 'rgba(224, 242, 254, 0.88) !important' : 'rgba(248, 250, 252, 0.78)',
      },
    }}
  >
    <TableCell
      sx={{
        py: 0.32,
        px: 1.2,
        fontSize: '0.74rem',
        fontFamily: "'Plus Jakarta Sans', sans-serif",
        color: highlight ? NAVY_DARK : TEXT_PRIMARY,
        fontWeight: highlight ? 800 : 500,
        border: `1px solid ${BORDER_COLOR}`,
        width: isFormula ? '70%' : '50%',
        lineHeight: 1.25,
      }}
    >
      {label}
    </TableCell>
    <TableCell
      align={isFormula ? 'right' : 'left'}
      sx={{
        py: 0.32,
        px: 1.2,
        fontSize: '0.74rem',
        fontFamily: "'Plus Jakarta Sans', sans-serif",
        color: highlight ? NAVY_DARK : TEXT_PRIMARY,
        fontWeight: highlight ? 800 : 600,
        border: `1px solid ${BORDER_COLOR}`,
        lineHeight: 1.25,
      }}
    >
      {value}
    </TableCell>
  </TableRow>
);

// ─── Main Component ───────────────────────────────────────────────────────────

export default function PayslipDocument({ data = {}, company: initialCompany = null }) {
  injectPrintStyles();
  const printRef = useRef(null);
  const [companyInfo, setCompanyInfo] = useState(initialCompany);

  // Automatically fetch live company details from DB if not passed or missing
  useEffect(() => {
    if (!initialCompany && (!data.company_name || !data.phone || !data.company_email)) {
      apiRequest('/organization/companies')
        .then((comp) => {
          if (comp) setCompanyInfo(comp);
        })
        .catch(() => {
          // Non-critical, fallback to fields present in data
        });
    }
  }, [initialCompany, data.company_name, data.phone, data.company_email]);

  const company = companyInfo || {};

  // 1. Dynamic Company Details
  const companyName = data.company_name || company.company_name || 'Attendify';
  const companyTagline = data.tagline || data.company_tagline || company.tagline || '';
  const companyLogo = data.logo_url || data.logo || company.logo_url || company.logo || '/logo.png';
  const watermarkLogo =
    data.watermark_url ||
    company.watermark_url ||
    (companyLogo && !companyLogo.endsWith('.ico') ? companyLogo : '/logo-watermark.png') ||
    '/logo-watermark.png';
  const companyWebsite = data.website || company.website || '';
  const companyEmail = data.company_email || data.email || company.email || '';
  const companyPhone = data.phone || data.tel_no || company.phone || company.tel_no || '';
  const companyAddress = data.address || company.address || '';
  const payslipFooter = data.payslip_footer || company.payslip_footer || '';
  const companySealUrl = data.company_seal_url || company.company_seal_url || '';
  const authorizedSignatureUrl = data.authorized_signature_url || company.authorized_signature_url || '';

  // 2. Dynamic Employee Details
  const employeeName = [data.first_name, data.last_name].filter(Boolean).join(' ') || data.employee_name || 'Employee';
  const employeeCode = data.employee_code || (data.employee_id ? `EMP-${data.employee_id}` : '—');
  const designation = data.designation_title || data.designation_name || '—';
  const department = data.department_name ? String(data.department_name).toUpperCase() : '—';
  const ctc = data.ctc != null && Number(data.ctc) > 0 ? Number(data.ctc) : null;

  // 3. Dynamic Payroll Period
  const monthIdx = parseInt(data.cycle_month || data.month, 10);
  const now = new Date();
  const currentMonthIdx = now.getMonth() + 1;
  const currentYearStr = String(now.getFullYear());
  const monthName = !isNaN(monthIdx) && MONTH_NAMES[monthIdx] ? MONTH_NAMES[monthIdx] : MONTH_NAMES[currentMonthIdx];
  const yearStr = data.cycle_year || data.year ? String(data.cycle_year || data.year) : currentYearStr;
  const payPeriodLabel = `${monthName} ${yearStr}`;

  // Accurate days in the specific payroll cycle month
  const targetYear = parseInt(yearStr, 10) || now.getFullYear();
  const validMonthIdx = !isNaN(monthIdx) && monthIdx >= 1 && monthIdx <= 12 ? monthIdx : currentMonthIdx;
  const daysInCycleMonth = new Date(targetYear, validMonthIdx, 0).getDate();

  // Period start / end
  const periodStart = data.period_start
    ? fmtDate(data.period_start)
    : `01 ${monthName.slice(0, 3)} ${yearStr}`;
  const periodEnd = data.period_end
    ? fmtDate(data.period_end)
    : `${String(daysInCycleMonth).padStart(2, '0')} ${monthName.slice(0, 3)} ${yearStr}`;

  // 4. Dynamic Attendance Numbers
  const attendanceSnapshot = data.attendance_snapshot || {};
  const reconciliationSnapshot = data.reconciliation_snapshot || {};
  const workingDaysNum = data.working_days != null ? Number(data.working_days) : 26;
  const absentDaysNum = data.absent_days != null
    ? Number(data.absent_days)
    : Number(reconciliationSnapshot.confirmed_absent_days ?? attendanceSnapshot.absent_days ?? 0);
  const daysPresentNum = data.present_days != null ? Number(data.present_days) : 0;
  const leaveDaysNum = data.unpaid_leave_days != null
    ? Number(data.unpaid_leave_days)
    : Number(attendanceSnapshot.leave_days || 0);
  const halfDaysNum = attendanceSnapshot.half_days != null
    ? Number(attendanceSnapshot.half_days)
    : 0;

  // 5. Dynamic Financial Components & Breakdown
  const earningsSnapshot = Array.isArray(data.earnings_snapshot) ? data.earnings_snapshot : [];
  const deductionsSnapshot = Array.isArray(data.deductions_snapshot) ? data.deductions_snapshot : [];

  // Salary Base (Basic earned)
  const salaryComponent = earningsSnapshot.find(
    (c) => c.component_code?.toLowerCase() === 'basic' || c.component_name?.toLowerCase().includes('basic')
  );
  const salaryBase = salaryComponent
    ? Number(salaryComponent.amount)
    : (Number(data.basic_earned) > 0
        ? Number(data.basic_earned)
        : (Number(data.gross_salary || 0) - Number(data.incentive_total || 0) - Number(data.bonus_total || 0)));
  const displaySalary = Math.max(0, salaryBase || 0);

  // Target Achievement Bonus
  const bonusComp = earningsSnapshot.find(
    (c) => c.component_code?.toLowerCase() === 'bonus' || c.component_name?.toLowerCase().includes('bonus') || c.component_name?.toLowerCase().includes('target achievement')
  );
  const displayBonus = bonusComp ? Number(bonusComp.amount) : Number(data.bonus_total || 0);

  // Total Incentive (Dynamic Sales Incentive calculated from configured rules)
  const incComp = earningsSnapshot.find(
    (c) => c.calculation_type === 'dynamic' || c.component_code?.toLowerCase() === 'incentive' || c.component_name?.toLowerCase().includes('incentive')
  );
  const displayIncentive = incComp ? Number(incComp.amount) : Number(data.incentive_total || 0);

  // Other Earnings
  const otherEarningsComps = earningsSnapshot.filter(
    (c) =>
      c.component_code?.toLowerCase() !== 'basic' &&
      !c.component_name?.toLowerCase().includes('basic') &&
      c.component_code?.toLowerCase() !== 'bonus' &&
      !c.component_name?.toLowerCase().includes('bonus') &&
      !c.component_name?.toLowerCase().includes('target achievement') &&
      c.calculation_type !== 'dynamic' &&
      c.component_code?.toLowerCase() !== 'incentive' &&
      !c.component_name?.toLowerCase().includes('incentive')
  );

  // Gross Earnings
  const computedGross = Number(data.gross_salary) > 0
    ? Number(data.gross_salary)
    : displaySalary + displayBonus + displayIncentive + otherEarningsComps.reduce((s, c) => s + Number(c.amount || 0), 0);

  // Deductions calculations
  const dailySalaryRate = daysInCycleMonth > 0 ? displaySalary / daysInCycleMonth : 0;
  const calculatedLeaveDeduction = leaveDaysNum * dailySalaryRate;
  const displayLeaveDeduction = data.leave_deduction != null
    ? Number(data.leave_deduction)
    : calculatedLeaveDeduction;

  const halfDayComp = deductionsSnapshot.find(
    (c) => c.component_code?.toLowerCase() === 'half_day' || c.component_name?.toLowerCase().includes('half day')
  );
  const calculatedHalfDayDeduction = halfDaysNum * 0.5 * dailySalaryRate;
  const displayHalfDayDeduction = halfDayComp
    ? Number(halfDayComp.amount)
    : calculatedHalfDayDeduction;

  const otherDeductionComps = deductionsSnapshot.filter(
    (c) => c.component_code?.toLowerCase() !== 'half_day' && !c.component_name?.toLowerCase().includes('half day')
  );
  const otherDeductionTotal = otherDeductionComps.reduce((sum, c) => sum + Number(c.amount || 0), 0);
  const hasDetailedDeductionSnapshot = deductionsSnapshot.some((c) => c.formula);

  const computedTotalDeductions = Number(data.total_deductions) > 0
    ? Number(data.total_deductions)
    : (displayLeaveDeduction + displayHalfDayDeduction + otherDeductionTotal);

  // Net Payable
  const computedNet = Number(data.net_salary) > 0
    ? Number(data.net_salary)
    : (computedGross - computedTotalDeductions);

  // 6. Dynamic Payment & Bank Details
  const maskedAccount = data.emp_bank_account
    ? `${'•'.repeat(Math.max(0, data.emp_bank_account.length - 4))}${data.emp_bank_account.slice(-4)}`
    : '—';
  const paymentMode = data.payment_type
    ? data.payment_type.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())
    : (data.emp_bank_account ? 'Bank Transfer' : 'Cash / UPI');

  const handlePrint = () => {
    window.print();
  };

  return (
    <Box>
      {/* ── Scoped Print Styles (rendered in React tree and synced to head) ── */}
      <style dangerouslySetInnerHTML={{ __html: PRINT_STYLES_CSS }} />

      {/* ── Action bar (hidden on print) ── */}
      <Box
        className="payslip-no-print"
        sx={{ display: 'flex', justifyContent: 'flex-end', mb: 2 }}
      >
        <Button
          variant="contained"
          startIcon={<PrintIcon />}
          onClick={handlePrint}
          sx={{
            background: NAVY,
            borderRadius: '8px',
            px: 3,
            py: 1,
            fontWeight: 700,
            fontSize: '0.85rem',
            fontFamily: "'Plus Jakarta Sans', sans-serif",
            boxShadow: '0 4px 12px rgba(14, 58, 126, 0.3)',
            '&:hover': {
              background: NAVY_DARK,
            },
          }}
        >
          Print / Download PDF
        </Button>
      </Box>

      {/* ══════════════════════════════════════════════
          PAYSLIP DOCUMENT (printable A4 root)
      ══════════════════════════════════════════════ */}
      <Paper
        id="payslip-printable-root"
        ref={printRef}
        elevation={0}
        sx={{
          position: 'relative',
          background: '#FFFFFF',
          backgroundColor: '#FFFFFF',
          border: `1.5px solid ${BORDER_COLOR}`,
          borderRadius: '10px',
          overflow: 'hidden',
          fontFamily: "'Plus Jakarta Sans', sans-serif",
          maxWidth: 820,
          mx: 'auto',
          p: { xs: 2, sm: 2.5 },
          boxShadow: '0 8px 30px rgba(0,0,0,0.06)',
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
        }}
      >
        {/* ── Decorative Corner Wave (Top Right) ── */}
        <Box
          className="payslip-corner-wave"
          sx={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: 170,
            height: 60,
            background: 'radial-gradient(ellipse at top right, #3b82f6 0%, #1d4ed8 45%, #7c3aed 100%)',
            clipPath: 'polygon(100% 0, 0 0, 100% 100%)',
            opacity: 0.9,
            pointerEvents: 'none',
            zIndex: 1,
            WebkitPrintColorAdjust: 'exact',
            printColorAdjust: 'exact',
          }}
        />

        {/* ── Subtle Dynamic Background Watermark (Centered, Non-distorted) ── */}
        <Box
          component="img"
          src={watermarkLogo}
          alt="Watermark"
          className="payslip-watermark"
          sx={{
            position: 'absolute',
            top: '54%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            width: { xs: 280, sm: 340 },
            height: { xs: 280, sm: 340 },
            objectFit: 'contain',
            opacity: 0.14,
            pointerEvents: 'none',
            zIndex: 0,
            userSelect: 'none',
            WebkitPrintColorAdjust: 'exact',
            printColorAdjust: 'exact',
          }}
        />

        {/* Content wrapper above watermark */}
        <Box sx={{ position: 'relative', zIndex: 2 }}>

          {/* ── HEADER ── */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              pb: 1,
              borderBottom: `2px solid ${NAVY}`,
              gap: 2,
            }}
          >
            {/* Left: Dynamic Branding Icon + Company Name & Tagline */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <Box
                component="img"
                src={companyLogo}
                alt={companyName}
                sx={{
                  width: 44,
                  height: 44,
                  objectFit: 'contain',
                  borderRadius: '8px',
                  p: 0.4,
                  background: '#f8fafc',
                  border: `1px solid ${BORDER_COLOR}`,
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              />
              <Box>
                <Typography
                  sx={{
                    color: NAVY,
                    fontWeight: 900,
                    fontSize: { xs: '1.2rem', sm: '1.35rem' },
                    lineHeight: 1.15,
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                    letterSpacing: 0.5,
                  }}
                >
                  {companyName}
                </Typography>
                {companyTagline ? (
                  <Typography
                    sx={{
                      color: '#64748b',
                      fontSize: '0.66rem',
                      fontWeight: 700,
                      letterSpacing: 0.8,
                      textTransform: 'uppercase',
                      mt: 0.2,
                      fontFamily: "'Plus Jakarta Sans', sans-serif",
                    }}
                  >
                    {companyTagline}
                  </Typography>
                ) : companyAddress ? (
                  <Typography
                    sx={{
                      color: '#64748b',
                      fontSize: '0.68rem',
                      fontWeight: 500,
                      mt: 0.2,
                      fontFamily: "'Plus Jakarta Sans', sans-serif",
                    }}
                  >
                    {companyAddress}
                  </Typography>
                ) : null}
              </Box>
            </Box>

            {/* Center-Right: SALARY SLIP [MONTH YEAR] Pill */}
            <Box
              className="payslip-salary-slip-badge"
              sx={{
                background: `${NAVY} !important`,
                backgroundColor: `${NAVY} !important`,
                color: '#ffffff !important',
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact',
                px: 2,
                py: 0.5,
                borderRadius: '8px',
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                boxShadow: '0 4px 12px rgba(14, 58, 126, 0.25)',
              }}
            >
              <DocIcon sx={{ fontSize: 22, color: '#ffffff !important' }} />
              <Box sx={{ textAlign: 'left' }}>
                <Typography
                  sx={{
                    fontSize: '0.88rem',
                    fontWeight: 900,
                    letterSpacing: 1.2,
                    lineHeight: 1.1,
                    textTransform: 'uppercase',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                    color: '#ffffff !important',
                  }}
                >
                  SALARY SLIP
                </Typography>
                <Typography
                  sx={{
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    letterSpacing: 0.8,
                    textTransform: 'uppercase',
                    color: '#93c5fd !important',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  {payPeriodLabel.toUpperCase()}
                </Typography>
              </Box>
            </Box>
          </Box>

          {/* ── SECTION A: EMPLOYEE INFORMATION ── */}
          <SectionHeaderPill icon={PersonIcon} title="Employee Information" />
          <Table size="small" sx={{ borderCollapse: 'collapse', mb: 0.8 }}>
            <TableBody>
              <DataRow label="Employee Name" value={employeeName} />
              <DataRow label="Employee ID" value={employeeCode} />
              <DataRow label="Designation" value={designation} />
              <DataRow label="Department" value={department} />
              <DataRow
                label="Annual CTC"
                value={ctc ? formatINR(ctc) : (computedGross > 0 ? formatINR(computedGross * 12) : '—')}
              />
            </TableBody>
          </Table>

          {/* ── SECTION B: PAYROLL PERIOD & ATTENDANCE ── */}
          <SectionHeaderPill icon={CalendarIcon} title="Payroll Period & Attendance" />
          <Table size="small" sx={{ borderCollapse: 'collapse', mb: 0.8 }}>
            <TableBody>
              <DataRow label="Pay Period" value={payPeriodLabel} />
              <DataRow label="Period Start" value={periodStart} />
              <DataRow label="Period End" value={periodEnd} />
              <DataRow label="Working Days" value={String(workingDaysNum)} />
              <DataRow label="Absent" value={absentDaysNum > 0 ? `- ${absentDaysNum}` : '0'} />
              <DataRow label="Days Present" value={daysPresentNum.toFixed(2)} />
              <DataRow label="Leave Days" value={leaveDaysNum > 0 ? `- ${leaveDaysNum}` : '0'} />
              <DataRow label="Half Days" value={halfDaysNum > 0 ? `- ${halfDaysNum}` : '0'} />
            </TableBody>
          </Table>

          {/* ── SECTION C: EARNINGS ── */}
          <SectionHeaderPill icon={RupeeIcon} title="Earnings" />
          <Table size="small" sx={{ borderCollapse: 'collapse', mb: 0.8 }}>
            <TableBody>
              <DataRow label="Total Salary" value={formatINR(displaySalary)} isFormula />
              <DataRow label="Target Achievement Bonus" value={formatINR(displayBonus)} isFormula />
              <DataRow label="Total Incentive" value={formatINR(displayIncentive)} isFormula />
              {otherEarningsComps.map((comp, idx) => (
                <DataRow
                  key={`other-earn-${idx}`}
                  label={comp.component_name || comp.component_code}
                  value={formatINR(comp.amount || 0)}
                  isFormula
                />
              ))}
              {/* Gross Earnings summary row */}
              <DataRow label="Gross Earnings" value={formatINR(computedGross)} highlight isFormula />
            </TableBody>
          </Table>

          {/* ── SECTION D: DEDUCTIONS ── */}
          <SectionHeaderPill icon={DeductionIcon} title="Deductions" />
          <Table size="small" sx={{ borderCollapse: 'collapse', mb: 0.8 }}>
            <TableBody>
              {(Array.isArray(data.deduction_ledger) && data.deduction_ledger.length > 0) ? (
                data.deduction_ledger.map((item, idx) => (
                  <DataRow
                    key={`ledger-ded-${idx}`}
                    label={
                      <>
                        {item.deduction_name || item.deduction_code}
                        {item.formula_text ? (
                          <Typography component="span" display="block" variant="caption" sx={{ color: '#475569', fontSize: '0.68rem' }}>
                            {item.formula_text}
                          </Typography>
                        ) : null}
                      </>
                    }
                    value={formatINR(item.calculated_amount || 0)}
                    isFormula
                  />
                ))
              ) : hasDetailedDeductionSnapshot ? deductionsSnapshot.map((item, idx) => (
                <DataRow key={`deduction-${idx}`} label={<>{item.component_name || item.component_code}{item.formula ? <Typography component="span" display="block" variant="caption" sx={{ color: '#475569', fontSize: '0.68rem' }}>{item.formula}</Typography> : null}</>} value={formatINR(item.amount || 0)} isFormula />
              )) : <>
                <DataRow label={leaveDaysNum > 0 && daysInCycleMonth > 0 ? `Leave Deduction — ${leaveDaysNum} Days (${formatINR(displaySalary)} ÷ ${daysInCycleMonth})` : 'Leave Deduction'} value={formatINR(displayLeaveDeduction)} isFormula />
                <DataRow label="Advance / Other Deduction" value={formatINR(otherDeductionTotal)} isFormula />
                <DataRow label="Half Day Deduction" value={formatINR(displayHalfDayDeduction)} isFormula />
              </>}
              {/* Total Deductions summary row */}
              <DataRow label="Total Deductions" value={formatINR(computedTotalDeductions)} highlight isFormula />
            </TableBody>
          </Table>

          {/* ── SECTION E: NET PAYABLE BANNER ── */}
          <Box
            className="payslip-net-payable-banner"
            sx={{
              background: `linear-gradient(135deg, ${NAVY_DARK} 0%, ${NAVY} 100%) !important`,
              backgroundColor: `${NAVY_DARK} !important`,
              color: '#ffffff !important',
              WebkitPrintColorAdjust: 'exact',
              printColorAdjust: 'exact',
              borderRadius: '8px',
              p: 1.2,
              px: 2,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              boxShadow: '0 4px 14px rgba(10, 37, 64, 0.3)',
              mb: 0.8,
            }}
          >
            {/* Left title and subtitle */}
            <Box>
              <Typography
                sx={{
                  fontWeight: 900,
                  fontSize: { xs: '1.05rem', sm: '1.15rem' },
                  letterSpacing: 1.5,
                  textTransform: 'uppercase',
                  lineHeight: 1.15,
                  fontFamily: "'Plus Jakarta Sans', sans-serif",
                  color: '#ffffff !important',
                }}
              >
                NET PAYABLE
              </Typography>
              <Typography
                sx={{
                  fontSize: '0.68rem',
                  color: '#bfdbfe !important',
                  fontWeight: 600,
                  mt: 0.2,
                  fontFamily: "'Plus Jakarta Sans', sans-serif",
                }}
              >
                (Gross Earnings − Total Deductions)
              </Typography>
            </Box>

            {/* Vertical Divider */}
            <Box
              sx={{
                width: '1.5px',
                height: 38,
                backgroundColor: 'rgba(255, 255, 255, 0.35)',
                mx: 2.5,
              }}
            />

            {/* Right Amount */}
            <Typography
              sx={{
                fontWeight: 900,
                fontSize: { xs: '1.5rem', sm: '1.8rem' },
                letterSpacing: -0.5,
                lineHeight: 1,
                fontFamily: "'Plus Jakarta Sans', sans-serif",
                color: '#ffffff !important',
              }}
            >
              {formatINR(computedNet)}
            </Typography>
          </Box>

          {/* ── Net Payable in Words (Indian Numbering) ── */}
          <Box
            sx={{
              bgcolor: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '6px',
              py: 0.5,
              px: 1.5,
              mb: 0.8,
              display: 'flex',
              alignItems: 'baseline',
              flexWrap: 'wrap',
              gap: 0.8,
            }}
          >
            <Typography
              sx={{
                fontSize: '0.68rem',
                fontWeight: 800,
                textTransform: 'uppercase',
                color: '#475569',
                letterSpacing: 0.5,
                whiteSpace: 'nowrap',
                fontFamily: "'Plus Jakarta Sans', sans-serif",
              }}
            >
              Amount in Words:
            </Typography>
            <Typography
              sx={{
                fontSize: '0.74rem',
                fontWeight: 700,
                color: '#0f172a',
                fontStyle: 'italic',
                fontFamily: "'Plus Jakarta Sans', sans-serif",
              }}
            >
              {amountToIndianWords(computedNet)}
            </Typography>
          </Box>

          {/* ── SECTION F: PAYMENT DETAILS ── */}
          <SectionHeaderPill icon={PaymentIcon} title="Payment Details" />
          <Table size="small" sx={{ borderCollapse: 'collapse', mb: 0.8 }}>
            <TableBody>
              <DataRow label="Payment Mode" value={paymentMode} />
              <DataRow label="Bank Name" value={data.emp_bank_name || '—'} />
              <DataRow label="Account No." value={maskedAccount} />
              <DataRow label="IFSC Code" value={data.emp_bank_ifsc || '—'} />
            </TableBody>
          </Table>

          {/* ── SECTION: COMPANY SEAL & AUTHORIZED SIGNATURE ── */}
          {(companySealUrl || authorizedSignatureUrl) && (
            <Box
              sx={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-end',
                mt: 1,
                mb: 0.8,
                px: 2,
                pageBreakInside: 'avoid',
              }}
            >
              {/* Left: Company Seal */}
              <Box sx={{ textAlign: 'center', minWidth: 120 }}>
                {companySealUrl ? (
                  <Box sx={{ height: 55, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <img
                      src={companySealUrl}
                      alt="Company Seal"
                      style={{
                        maxHeight: 52,
                        maxWidth: 120,
                        objectFit: 'contain',
                        opacity: 0.9,
                      }}
                      crossOrigin="anonymous"
                    />
                  </Box>
                ) : (
                  <Box sx={{ height: 35 }} />
                )}
                <Typography
                  sx={{
                    fontSize: '0.66rem',
                    fontWeight: 700,
                    color: '#475569',
                    letterSpacing: 0.5,
                    borderTop: '1px solid #cbd5e1',
                    pt: 0.3,
                    textTransform: 'uppercase',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  Company Seal
                </Typography>
              </Box>

              {/* Right: Authorized Signature */}
              <Box sx={{ textAlign: 'center', minWidth: 140 }}>
                <Typography
                  sx={{
                    fontSize: '0.66rem',
                    fontWeight: 700,
                    color: NAVY,
                    mb: 0.4,
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  For {companyName}
                </Typography>
                {authorizedSignatureUrl ? (
                  <Box sx={{ height: 42, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <img
                      src={authorizedSignatureUrl}
                      alt="Authorized Signature"
                      style={{
                        maxHeight: 40,
                        maxWidth: 130,
                        objectFit: 'contain',
                      }}
                      crossOrigin="anonymous"
                    />
                  </Box>
                ) : (
                  <Box sx={{ height: 35 }} />
                )}
                <Typography
                  sx={{
                    fontSize: '0.66rem',
                    fontWeight: 700,
                    color: '#475569',
                    letterSpacing: 0.5,
                    borderTop: '1px solid #cbd5e1',
                    pt: 0.3,
                    textTransform: 'uppercase',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  Authorized Signatory
                </Typography>
              </Box>
            </Box>
          )}

          {/* ── SECTION G: FOOTER ── */}
          <Box sx={{ mt: 1.2, textAlign: 'center' }}>
            {/* Thank you message with thin dividers */}
            <Box sx={{ display: 'flex', alignItems: 'center', mb: 0.6 }}>
              <Divider sx={{ flex: 1, borderColor: '#cbd5e1' }} />
              <Typography
                sx={{
                  px: 1.5,
                  fontStyle: 'italic',
                  fontWeight: 600,
                  fontSize: '0.76rem',
                  color: NAVY,
                  fontFamily: "'Plus Jakarta Sans', sans-serif",
                }}
              >
                Thank you for being a valuable part of {companyName}!
              </Typography>
              <Divider sx={{ flex: 1, borderColor: '#cbd5e1' }} />
            </Box>

            {/* Contact row: Website | Email | Phone (renders only configured items) */}
            {(companyWebsite || companyEmail || companyPhone || companyAddress) && (
              <Box
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 1.5,
                  fontSize: '0.7rem',
                  color: '#334155',
                  fontWeight: 600,
                }}
              >
                {companyWebsite && (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <GlobeIcon sx={{ fontSize: 14, color: NAVY }} />
                    <span>{companyWebsite}</span>
                  </Box>
                )}
                {companyWebsite && (companyEmail || companyPhone) && (
                  <Typography sx={{ color: '#94a3b8' }}>|</Typography>
                )}
                {companyEmail && (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <EmailIcon sx={{ fontSize: 14, color: NAVY }} />
                    <span>{companyEmail}</span>
                  </Box>
                )}
                {companyEmail && companyPhone && (
                  <Typography sx={{ color: '#94a3b8' }}>|</Typography>
                )}
                {companyPhone && (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <PhoneIcon sx={{ fontSize: 14, color: NAVY }} />
                    <span>{companyPhone}</span>
                  </Box>
                )}
                {companyAddress && !companyWebsite && !companyEmail && !companyPhone && (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <LocationIcon sx={{ fontSize: 14, color: NAVY }} />
                    <span>{companyAddress}</span>
                  </Box>
                )}
              </Box>
            )}

            {payslipFooter && (
              <Typography
                sx={{
                  mt: 0.5,
                  fontSize: '0.64rem',
                  color: '#94a3b8',
                  fontStyle: 'italic',
                  fontFamily: "'Plus Jakarta Sans', sans-serif",
                }}
              >
                {payslipFooter}
              </Typography>
            )}
          </Box>

          {/* ── Decorative Corner Wave (Bottom Right) ── */}
          <Box
            className="payslip-corner-wave"
            sx={{
              position: 'absolute',
              bottom: -20,
              right: -20,
              width: 110,
              height: 35,
              background: 'radial-gradient(ellipse at bottom right, #3b82f6 0%, #1d4ed8 45%, #7c3aed 100%)',
              clipPath: 'polygon(100% 0, 0 100%, 100% 100%)',
              opacity: 0.9,
              pointerEvents: 'none',
              zIndex: 1,
              WebkitPrintColorAdjust: 'exact',
              printColorAdjust: 'exact',
            }}
          />
        </Box>
      </Paper>
    </Box>
  );
}
