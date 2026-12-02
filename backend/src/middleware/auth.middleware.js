import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';

export const authenticate = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const decoded = jwt.verify(token, config.jwtSecret);
    req.auth = decoded;

    const result = await query(
      `SELECT u.*, COALESCE(e.company_id, u.company_id) AS company_id, e.status AS employee_status, e.deleted_at AS employee_deleted_at
       FROM users u
       LEFT JOIN employees e ON u.id = e.user_id AND e.deleted_at IS NULL
       WHERE u.id = $1 AND u.is_active = true`,
      [decoded.userId]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ message: 'Invalid token' });
    }

    const user = result.rows[0];
    if (user.role === 'employee' && (user.employee_deleted_at || (user.employee_status && user.employee_status !== 'active'))) {
      return res.status(403).json({ message: 'Account is inactive. Access denied.' });
    }

    req.user = user;
    if (!req.user.company_id && decoded.companyId) {
      req.user.company_id = decoded.companyId;
    }
    if (!req.user.role && decoded.role) {
      req.user.role = decoded.role;
    }

    next();
  } catch (error) {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
};

export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    next();
  };
};

export const tenantIsolation = (req, res, next) => {
  const rawRequested = req.query.company_id || req.body?.company_id || req.headers['x-company-id'];
  const requestedCompanyId =
    rawRequested !== undefined && rawRequested !== null && !Number.isNaN(Number(rawRequested)) && Number(rawRequested) > 0
      ? Number(rawRequested)
      : null;

  if (req.user.role === 'super_admin') {
    req.companyId = requestedCompanyId;
    req.allowAllCompanies = !req.companyId;
    return next();
  }

  const derivedCompanyId =
    req.user.company_id ||
    req.auth?.companyId ||
    (req.user.role === 'company_admin' ? requestedCompanyId : null);

  const numCompanyId = Number(derivedCompanyId);
  if (!derivedCompanyId || Number.isNaN(numCompanyId) || numCompanyId <= 0) {
    if (req.user.role === 'employee') {
      return res.status(403).json({ message: 'Employee user must be associated with a company.' });
    }
    return res.status(403).json({ message: 'No company association' });
  }

  req.companyId = numCompanyId;
  req.allowAllCompanies = false;
  next();
};

export const requireCompanyContext = (req, res, next) => {
  if (!req.companyId) {
    return res.status(400).json({ message: 'company_id is required for this action' });
  }
  return next();
};

// Role permission groups aligned with HRMS RBAC matrix (Phase 14)
export const ROLE_GROUPS = {
  ALL_POLICY_EDITORS: ['super_admin', 'company_admin', 'hr_admin', 'hr_manager', 'payroll_admin'],
  HR_POLICY_EDITORS: ['super_admin', 'company_admin', 'hr_admin', 'hr_manager'],
  PAYROLL_OPERATORS: ['super_admin', 'company_admin', 'payroll_admin', 'finance'],
  PAYROLL_APPROVERS: ['super_admin', 'company_admin', 'finance'],
  PAYROLL_VIEWERS: ['super_admin', 'company_admin', 'hr_admin', 'hr_manager', 'payroll_admin', 'finance', 'auditor'],
  ATTENDANCE_MANAGERS: ['super_admin', 'company_admin', 'hr_admin', 'hr_manager', 'manager'],
};

