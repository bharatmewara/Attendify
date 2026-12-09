import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.join(__dirname, '../../uploads');
const logosDir = path.join(uploadsDir, 'logos');
const kycDir = path.join(uploadsDir, 'kyc');
const sealsDir = path.join(uploadsDir, 'seals');
const signaturesDir = path.join(uploadsDir, 'signatures');

// Ensure directories exist (called from server.js too)
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
if (!fs.existsSync(logosDir)) fs.mkdirSync(logosDir, { recursive: true });
if (!fs.existsSync(kycDir)) fs.mkdirSync(kycDir, { recursive: true });
if (!fs.existsSync(sealsDir)) fs.mkdirSync(sealsDir, { recursive: true });
if (!fs.existsSync(signaturesDir)) fs.mkdirSync(signaturesDir, { recursive: true });

const companyStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (file.fieldname === 'logo' || file.fieldname === 'topbar_logo') {
      cb(null, logosDir);
    } else if (file.fieldname === 'kyc') {
      cb(null, kycDir);
    } else if (file.fieldname === 'company_seal' || file.fieldname === 'seal') {
      cb(null, sealsDir);
    } else if (file.fieldname === 'authorized_signature' || file.fieldname === 'signature') {
      cb(null, signaturesDir);
    } else {
      cb(null, logosDir);
    }
  },
  filename: (req, file, cb) => {
    const uniqueName = Date.now() + '-' + Math.round(Math.random() * 1E9) + path.extname(file.originalname);
    cb(null, uniqueName);
  }
});

const uploadCompany = multer({ 
  storage: companyStorage,
  limits: { 
    fileSize: 10 * 1024 * 1024 // 10MB
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Only images (jpg, png, gif) and PDF allowed'));
    }
  }
});

export { uploadCompany };
