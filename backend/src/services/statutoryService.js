/**
 * Indian Statutory Deductions Engine (PF, ESI, Professional Tax, TDS)
 *
 * Implements compliant calculations with decimal-safe integer paise arithmetic
 * and legal guardrails so statutory configurations stay compliant.
 */

export const toPaise = (amount) => Math.round(Number(amount || 0) * 100);
export const fromPaise = (paise) => Number((Number(paise || 0) / 100).toFixed(2));
export const roundMoney = (amount) => fromPaise(toPaise(amount));

export const STATE_PT_SLABS = {
  Maharashtra: [
    { min: 0, max: 7500, tax: 0 },
    { min: 7501, max: 10000, tax: 175 },
    { min: 10001, max: null, tax: 200, feb_tax: 300 },
  ],
  Karnataka: [
    { min: 0, max: 24999, tax: 0 },
    { min: 25000, max: null, tax: 200 },
  ],
  WestBengal: [
    { min: 0, max: 10000, tax: 0 },
    { min: 10001, max: 15000, tax: 110 },
    { min: 15001, max: 25000, tax: 130 },
    { min: 25001, max: 40000, tax: 150 },
    { min: 40001, max: null, tax: 200 },
  ],
  Gujarat: [
    { min: 0, max: 12000, tax: 0 },
    { min: 12001, max: null, tax: 200 },
  ],
  Telangana: [
    { min: 0, max: 15000, tax: 0 },
    { min: 15001, max: 20000, tax: 150 },
    { min: 20001, max: null, tax: 200 },
  ],
  None: [],
};

/**
 * Validate Statutory Config against Indian Law Limits
 */
export function validateStatutoryConfig(cfg = {}) {
  const pfEmp = Number(cfg.pf_employee_rate ?? 12);
  const pfEmpr = Number(cfg.pf_employer_rate ?? 12);
  if (pfEmp < 0 || pfEmp > 24 || pfEmpr < 0 || pfEmpr > 24) {
    return 'PF contribution rates must be between 0% and 24%.';
  }
  if (cfg.pf_enabled && cfg.pf_cap_at_ceiling && Number(cfg.pf_wage_ceiling ?? 15000) < 15000) {
    return 'EPF statutory wage ceiling cannot be configured below the mandatory ₹15,000 minimum.';
  }
  const esiEmp = Number(cfg.esi_employee_rate ?? 0.75);
  const esiEmpr = Number(cfg.esi_employer_rate ?? 3.25);
  if (esiEmp < 0 || esiEmp > 5 || esiEmpr < 0 || esiEmpr > 10) {
    return 'ESI contribution rates exceed statutory boundaries.';
  }
  if (Number(cfg.tds_cess_rate ?? 4) < 0 || Number(cfg.tds_cess_rate ?? 4) > 10) {
    return 'TDS Health & Education Cess must be within 0–10% (standard 4%).';
  }
  return null;
}

/**
 * Compute Indian Income Tax (New Regime FY 2025-26/2026-27 & Old Regime)
 */
export function computeAnnualTax({
  annualGrossIncome = 0,
  regime = 'new',
  standardDeductionNew = 75000,
  standardDeductionOld = 50000,
  section80C = 0,
  section80D = 0,
  hraExemption = 0,
  otherExemptions = 0,
  cessRate = 4,
}) {
  const gross = Math.max(0, Number(annualGrossIncome || 0));
  let taxableIncome = gross;

  if (regime === 'new') {
    taxableIncome = Math.max(0, gross - Number(standardDeductionNew || 75000));
    // Budget 2025-26 New Tax Regime Slabs
    const slabs = [
      { limit: 400000, rate: 0 },
      { limit: 800000, rate: 0.05 },
      { limit: 1200000, rate: 0.10 },
      { limit: 1600000, rate: 0.15 },
      { limit: 2000000, rate: 0.20 },
      { limit: 2400000, rate: 0.25 },
      { limit: Infinity, rate: 0.30 },
    ];
    let tax = 0;
    let prev = 0;
    for (const s of slabs) {
      if (taxableIncome > prev) {
        const portion = Math.min(taxableIncome, s.limit) - prev;
        tax += portion * s.rate;
      }
      prev = s.limit;
    }
    // Section 87A rebate in New Regime (taxable income <= ₹12,00,000 => up to ₹60,000 rebate)
    if (taxableIncome <= 1200000) {
      tax = 0;
    }
    const cess = tax * (Number(cessRate || 4) / 100);
    return {
      taxableIncome: roundMoney(taxableIncome),
      baseTax: roundMoney(tax),
      cess: roundMoney(cess),
      totalAnnualTax: roundMoney(tax + cess),
    };
  }

  // Old Tax Regime
  const capped80C = Math.min(150000, Math.max(0, Number(section80C || 0)));
  const capped80D = Math.min(100000, Math.max(0, Number(section80D || 0)));
  const stdDed = Number(standardDeductionOld || 50000);
  const totalExemptions = stdDed + capped80C + capped80D + Number(hraExemption || 0) + Number(otherExemptions || 0);
  taxableIncome = Math.max(0, gross - totalExemptions);

  let tax = 0;
  if (taxableIncome > 250000) {
    tax += Math.min(taxableIncome - 250000, 250000) * 0.05;
  }
  if (taxableIncome > 500000) {
    tax += Math.min(taxableIncome - 500000, 500000) * 0.20;
  }
  if (taxableIncome > 1000000) {
    tax += (taxableIncome - 1000000) * 0.30;
  }
  // Section 87A rebate in Old Regime (<= ₹5,00,000)
  if (taxableIncome <= 500000) {
    tax = 0;
  }
  const cess = tax * (Number(cessRate || 4) / 100);
  return {
    taxableIncome: roundMoney(taxableIncome),
    baseTax: roundMoney(tax),
    cess: roundMoney(cess),
    totalAnnualTax: roundMoney(tax + cess),
  };
}

/**
 * Evaluate all enabled statutory deductions for an employee in a payroll month.
 * Note: Employer contributions are returned separately with is_employer_only = true
 * and MUST NOT be subtracted from employee net salary.
 */
export function calculateStatutoryDeductions({
  statutorySettings,
  taxDeclaration,
  basicSalary = 0,
  grossSalary = 0,
  periodStart,
  payrollMonth,
}) {
  if (!statutorySettings) {
    return { employeeDeductions: [], employerContributions: [] };
  }

  const periodDateStr = String(periodStart || '').slice(0, 10);
  const employeeDeductions = [];
  const employerContributions = [];

  // 1. Provident Fund (EPF)
  if (statutorySettings.pf_enabled && (!statutorySettings.pf_effective_from || periodDateStr >= String(statutorySettings.pf_effective_from).slice(0, 10))) {
    const rawBasis = statutorySettings.pf_salary_basis === 'gross' ? grossSalary : basicSalary;
    const ceiling = Number(statutorySettings.pf_wage_ceiling ?? 15000);
    const pfWage = statutorySettings.pf_cap_at_ceiling ? Math.min(rawBasis, ceiling) : rawBasis;
    const empRate = Number(statutorySettings.pf_employee_rate ?? 12);
    const emprRate = Number(statutorySettings.pf_employer_rate ?? 12);

    const empPf = roundMoney((pfWage * empRate) / 100);
    const emprPf = roundMoney((pfWage * emprRate) / 100);

    if (empPf > 0) {
      employeeDeductions.push({
        deduction_code: 'PF_EE',
        deduction_name: 'Provident Fund (Employee)',
        category: 'statutory',
        calculation_type: 'statutory_pf',
        original_basis_amount: roundMoney(pfWage),
        rate_or_value: empRate,
        units_or_occurrences: 1,
        formula_text: `${empRate}% of PF wage ₹${roundMoney(pfWage).toLocaleString('en-IN')}${statutorySettings.pf_cap_at_ceiling ? ` (capped at ₹${ceiling.toLocaleString('en-IN')})` : ''}`,
        explanation: `Employee EPF contribution @ ${empRate}% on eligible PF wages of ₹${roundMoney(pfWage).toLocaleString('en-IN')}.`,
        calculated_amount: empPf,
        source_type: 'statutory',
        source_ref_key: 'STATUTORY_PF_EE',
        is_employer_only: false,
      });
    }
    if (emprPf > 0) {
      employerContributions.push({
        deduction_code: 'PF_ER',
        deduction_name: 'Provident Fund (Employer)',
        category: 'statutory',
        calculation_type: 'statutory_pf',
        original_basis_amount: roundMoney(pfWage),
        rate_or_value: emprRate,
        formula_text: `${emprRate}% employer contribution on ₹${roundMoney(pfWage).toLocaleString('en-IN')}`,
        calculated_amount: emprPf,
        is_employer_only: true,
      });
    }
  }

  // 2. Employee State Insurance (ESI)
  if (statutorySettings.esi_enabled && (!statutorySettings.esi_effective_from || periodDateStr >= String(statutorySettings.esi_effective_from).slice(0, 10))) {
    const threshold = Number(statutorySettings.esi_wage_threshold ?? 21000);
    const esiBasis = statutorySettings.esi_salary_basis === 'basic' ? basicSalary : grossSalary;
    if (esiBasis > 0 && esiBasis <= threshold) {
      const empRate = Number(statutorySettings.esi_employee_rate ?? 0.75);
      const emprRate = Number(statutorySettings.esi_employer_rate ?? 3.25);
      // ESIC rule: employee contribution rounded up to next whole rupee
      const empEsi = Math.ceil((esiBasis * empRate) / 100);
      const emprEsi = Math.ceil((esiBasis * emprRate) / 100);

      if (empEsi > 0) {
        employeeDeductions.push({
          deduction_code: 'ESI_EE',
          deduction_name: 'ESI (Employee)',
          category: 'statutory',
          calculation_type: 'statutory_esi',
          original_basis_amount: roundMoney(esiBasis),
          rate_or_value: empRate,
          units_or_occurrences: 1,
          formula_text: `${empRate}% of ₹${roundMoney(esiBasis).toLocaleString('en-IN')} (eligible <= ₹${threshold.toLocaleString('en-IN')})`,
          explanation: `Employee ESI contribution @ ${empRate}% (applicable since monthly wages <= ₹${threshold.toLocaleString('en-IN')}).`,
          calculated_amount: empEsi,
          source_type: 'statutory',
          source_ref_key: 'STATUTORY_ESI_EE',
          is_employer_only: false,
        });
      }
      if (emprEsi > 0) {
        employerContributions.push({
          deduction_code: 'ESI_ER',
          deduction_name: 'ESI (Employer)',
          category: 'statutory',
          calculation_type: 'statutory_esi',
          original_basis_amount: roundMoney(esiBasis),
          rate_or_value: emprRate,
          formula_text: `${emprRate}% employer contribution on ₹${roundMoney(esiBasis).toLocaleString('en-IN')}`,
          calculated_amount: emprEsi,
          is_employer_only: true,
        });
      }
    }
  }

  // 3. Professional Tax (State Slabs)
  if (statutorySettings.pt_enabled && (!statutorySettings.pt_effective_from || periodDateStr >= String(statutorySettings.pt_effective_from).slice(0, 10))) {
    const slabs = Array.isArray(statutorySettings.pt_slabs) && statutorySettings.pt_slabs.length > 0
      ? statutorySettings.pt_slabs
      : (STATE_PT_SLABS[statutorySettings.pt_state] || []);
    const matchedSlab = slabs.find(
      (s) => grossSalary >= Number(s.min ?? 0) && (s.max === null || s.max === undefined || grossSalary <= Number(s.max)),
    );
    if (matchedSlab) {
      const isFeb = Number(payrollMonth) === 2;
      const ptAmount = roundMoney(isFeb && matchedSlab.feb_tax !== undefined ? matchedSlab.feb_tax : matchedSlab.tax);
      if (ptAmount > 0) {
        employeeDeductions.push({
          deduction_code: 'PT',
          deduction_name: `Professional Tax (${statutorySettings.pt_state || 'State'})`,
          category: 'statutory',
          calculation_type: 'statutory_pt',
          original_basis_amount: roundMoney(grossSalary),
          rate_or_value: ptAmount,
          units_or_occurrences: 1,
          formula_text: `Slab ₹${Number(matchedSlab.min).toLocaleString('en-IN')} – ${matchedSlab.max ? `₹${Number(matchedSlab.max).toLocaleString('en-IN')}` : 'Above'} (${statutorySettings.pt_state})`,
          explanation: `State Professional Tax (${statutorySettings.pt_state}) for gross wages ₹${roundMoney(grossSalary).toLocaleString('en-IN')}.`,
          calculated_amount: ptAmount,
          source_type: 'statutory',
          source_ref_key: 'STATUTORY_PT',
          is_employer_only: false,
        });
      }
    }
  }

  // 4. TDS (Income Tax)
  if (statutorySettings.tds_enabled && (!statutorySettings.tds_effective_from || periodDateStr >= String(statutorySettings.tds_effective_from).slice(0, 10))) {
    const regime = taxDeclaration?.tax_regime || statutorySettings.tds_default_regime || 'new';
    const annualProjected = roundMoney(grossSalary * 12) + Number(taxDeclaration?.previous_employer_income || 0);
    const taxCalc = computeAnnualTax({
      annualGrossIncome: annualProjected,
      regime,
      standardDeductionNew: statutorySettings.tds_standard_deduction_new,
      standardDeductionOld: statutorySettings.tds_standard_deduction_old,
      section80C: taxDeclaration?.section_80c || 0,
      section80D: taxDeclaration?.section_80d || 0,
      hraExemption: taxDeclaration?.hra_exemption || 0,
      otherExemptions: taxDeclaration?.other_exemptions || 0,
      cessRate: statutorySettings.tds_cess_rate || 4,
    });
    const remainingTax = Math.max(0, taxCalc.totalAnnualTax - Number(taxDeclaration?.previous_tds_paid || 0));
    const monthlyTds = roundMoney(remainingTax / 12);
    if (monthlyTds > 0) {
      employeeDeductions.push({
        deduction_code: 'TDS',
        deduction_name: `Income Tax (TDS — ${regime.toUpperCase()} Regime)`,
        category: 'statutory',
        calculation_type: 'statutory_tds',
        original_basis_amount: roundMoney(annualProjected),
        rate_or_value: taxCalc.totalAnnualTax,
        units_or_occurrences: 1,
        divisor: 12,
        formula_text: `Annual Tax ₹${taxCalc.totalAnnualTax.toLocaleString('en-IN')} ÷ 12 months`,
        explanation: `Projected annual taxable income ₹${taxCalc.taxableIncome.toLocaleString('en-IN')} (${regime} regime), annual tax incl. ${statutorySettings.tds_cess_rate || 4}% cess = ₹${taxCalc.totalAnnualTax.toLocaleString('en-IN')}.`,
        calculated_amount: monthlyTds,
        source_type: 'statutory',
        source_ref_key: 'STATUTORY_TDS',
        is_employer_only: false,
      });
    }
  }

  return { employeeDeductions, employerContributions };
}
