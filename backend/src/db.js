import pg from 'pg';
import { config } from './config.js';

// Force pg to parse DATE (OID 1082) as a raw YYYY-MM-DD string, never as a JS Date object.
// This prevents timezone conversions (e.g. UTC midnight shifting to previous day in local or UTC offsets).
pg.types.setTypeParser(1082, (val) => val);

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
});

export const query = (text, params) => {
  if (Array.isArray(params)) {
    const cleanParams = params.map((p) =>
      p === undefined || (typeof p === 'number' && Number.isNaN(p)) ? null : p
    );
    return pool.query(text, cleanParams);
  }
  return pool.query(text, params);
};
