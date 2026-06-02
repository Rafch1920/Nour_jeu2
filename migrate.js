require('dotenv').config();

const SQL = `
ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_difficulte_check;
ALTER TABLE questions ADD CONSTRAINT questions_difficulte_check CHECK (difficulte IN ('100%', '75%', '50%', '25%', '1%'));
`;

(async () => {
  // Option 1: direct DATABASE_URL
  if (process.env.DATABASE_URL) {
    try {
      const { Pool } = require('pg');
      const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
      const client = await pool.connect();
      await client.query(SQL);
      client.release();
      await pool.end();
      console.log('Migration OK');
      process.exit(0);
      return;
    } catch (err) {
      console.error('DATABASE_URL migration failed:', err.message);
    }
  }

  // Option 2: Supabase Management API
  if (process.env.SUPABASE_MANAGEMENT_KEY) {
    const ref = new URL(process.env.SUPABASE_URL).hostname.split('.')[0];
    try {
      const https = require('https');
      const body = JSON.stringify({ query: SQL });
      const res = await new Promise((resolve, reject) => {
        const req = https.request({
          hostname: 'api.supabase.com', path: `/v1/projects/${ref}/database/query`,
          method: 'POST',
          headers: { 'Authorization': `Bearer ${process.env.SUPABASE_MANAGEMENT_KEY}`, 'Content-Type': 'application/json' }
        }, resolve);
        req.on('error', reject);
        req.write(body);
        req.end();
      });
      let data = '';
      res.on('data', d => data += d);
      await new Promise(r => res.on('end', r));
      if (res.statusCode === 200 || res.statusCode === 201) {
        console.log('Migration OK');
        process.exit(0);
        return;
      }
      console.error('Management API error:', res.statusCode, data);
    } catch (err) {
      console.error('Management API migration failed:', err.message);
    }
  }

  // Fallback
  console.log('No DATABASE_URL or SUPABASE_MANAGEMENT_KEY set.');
  console.log('Run this SQL in your Supabase SQL Editor:\n');
  console.log(SQL.trim());
  console.log('\nOr set DATABASE_URL in .env for automatic migration.');
  console.log('Find your connection string at:');
  console.log('Supabase Dashboard → Project Settings → Database → Connection string (Session pooler)');
})();
