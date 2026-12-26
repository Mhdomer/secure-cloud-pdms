'use strict';

/**
 * Ephemeral CI database bootstrap for live PostgreSQL RLS isolation tests.
 *
 * Applies src/backend/src/config/schema.sql as the container superuser, sets
 * pdms_app's password to the per-run DB_PASSWORD env var (schema.sql creates
 * pdms_app with a random password on fresh installs), and seeds two doctor
 * accounts whose specialisation references the seeded `general` department.
 *
 * Never embeds credentials: reads CI_PG_SUPERUSER_PASSWORD and DB_PASSWORD
 * from the environment and exits non-zero if either is missing.
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const SCHEMA_PATH = path.join(__dirname, '..', 'src', 'config', 'schema.sql');

async function main() {
  const host = process.env.DB_HOST || '127.0.0.1';
  const port = Number(process.env.DB_PORT || 5432);
  const database = process.env.DB_NAME || 'pdms';
  const superuser = process.env.CI_PG_SUPERUSER || 'postgres';
  const superuserPassword = process.env.CI_PG_SUPERUSER_PASSWORD;
  const appPassword = process.env.DB_PASSWORD;

  if (!superuserPassword || !appPassword) {
    throw new Error('CI_PG_SUPERUSER_PASSWORD and DB_PASSWORD must be set.');
  }

  const client = new Client({
    host,
    port,
    database,
    user: superuser,
    password: superuserPassword,
    ssl: false,
  });

  await client.connect();
  try {
    const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
    await client.query(schemaSql);

    // Assign the ephemeral per-run password to pdms_app safely using pg's
    // literal escaping (ALTER ROLE does not accept bind parameters).
    await client.query(`ALTER ROLE pdms_app WITH LOGIN PASSWORD ${client.escapeLiteral(appPassword)}`);

    // Seed two doctors if fewer than two exist, so rls-isolation.test.js can
    // exercise cross-doctor and cross-patient isolation without superuser queries.
    const existing = await client.query(
      'SELECT COUNT(*)::int AS n FROM doctors WHERE user_id IS NOT NULL'
    );
    if (existing.rows[0].n < 2) {
      await client.query(`
        WITH seeded_users AS (
          INSERT INTO users (username, password_hash, role)
          VALUES
            ('ci.doctor.a', 'ci-placeholder-hash', 'doctor'),
            ('ci.doctor.b', 'ci-placeholder-hash', 'doctor')
          ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role
          RETURNING user_id, username
        )
        INSERT INTO doctors (user_id, full_name, specialisation)
        SELECT
          su.user_id,
          CASE WHEN su.username = 'ci.doctor.a' THEN 'CI Doctor A' ELSE 'CI Doctor B' END,
          'general'
        FROM seeded_users su
        WHERE NOT EXISTS (SELECT 1 FROM doctors d WHERE d.user_id = su.user_id);
      `);
    }

    console.log('CI PostgreSQL schema applied, pdms_app configured, and doctor fixtures ready.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('CI PostgreSQL bootstrap failed:', err.message);
  process.exit(1);
});
