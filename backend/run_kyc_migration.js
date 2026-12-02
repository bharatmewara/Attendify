import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from './src/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function runMigration() {
  try {
    const sqlPath = path.join(__dirname, 'sql', 'add_kyc_path.sql');
    if (!fs.existsSync(sqlPath)) {
      console.log('KYC migration file already applied or not present, skipping.');
      await pool.end();
      return;
    }
    const sql = fs.readFileSync(sqlPath, 'utf8');
    
    const client = await pool.connect();
    try {
      const result = await client.query(sql);
      console.log('✅ KYC migration complete:', result.command);
    } finally {
      client.release();
    }
    
    await pool.end();
    console.log('Migration successful');
  } catch (error) {
    console.error('❌ Migration failed:', error.message);
    process.exit(1);
  }
}

runMigration();
