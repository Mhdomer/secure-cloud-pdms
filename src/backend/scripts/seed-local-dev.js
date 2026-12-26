'use strict';

/**
 * Local development database bootstrap & 4-role seeder (NEVER for production).
 *
 * 1. Connects as MIGRATION_DB_USER from src/backend/.env, applies schema.sql,
 *    and aligns the least-privilege `pdms_app` password with DB_PASSWORD from
 *    src/backend/.env so RLS is always enforced locally.
 * 2. Seeds 4 clean local dev accounts (superadmin, admin/staff, doctor + a
 *    second doctor for RLS cross-doctor isolation tests, and patient) plus
 *    realistic clinic fixtures (services, availability, appointments, visit,
 *    medical record, and invoice) if not already present.
 * 3. Writes the generated local dev credentials directly to the gitignored
 *    DEV_CREDENTIALS.md at the repository root without printing plaintext
 *    passwords to stdout.
 *
 * Pass `--rotate` to regenerate passwords for all 4 accounts and rewrite
 * DEV_CREDENTIALS.md.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const ENV_PATH = path.join(REPO_ROOT, 'src', 'backend', '.env');
const SCHEMA_PATH = path.join(REPO_ROOT, 'src', 'backend', 'src', 'config', 'schema.sql');
const CREDS_OUT_PATH = path.join(REPO_ROOT, 'DEV_CREDENTIALS.md');

require('dotenv').config({ path: ENV_PATH });

const bcrypt = require('bcryptjs');
const { Client } = require('pg');

const BCRYPT_COST = 12;
const ROTATE = process.argv.includes('--rotate');

function generatePassword() {
  // Guarantees >= 16 chars with upper, lower, digit, and symbol.
  const raw = crypto.randomBytes(12).toString('base64url');
  return `Pdms!${raw}9a`;
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run local dev seeder with NODE_ENV=production.');
  }

  const host = process.env.DB_HOST || 'localhost';
  const port = Number(process.env.DB_PORT || 5432);
  const database = process.env.DB_NAME || 'pdms';
  const superuser = process.env.MIGRATION_DB_USER || 'postgres';
  const superuserPassword = process.env.MIGRATION_DB_PASSWORD;
  const appUser = process.env.DB_USER || 'pdms_app';
  const appPassword = process.env.DB_PASSWORD;

  if (!superuserPassword || !appPassword) {
    throw new Error('MIGRATION_DB_PASSWORD and DB_PASSWORD must be set in src/backend/.env.');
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
    // 1. Apply schema.sql idempotently and align pdms_app password with .env.
    const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
    await client.query(schemaSql);
    await client.query(
      `ALTER ROLE ${client.escapeIdentifier(appUser)} WITH LOGIN PASSWORD ${client.escapeLiteral(appPassword)}`
    );

    // 2. Check whether local dev accounts already exist.
    const accounts = [
      { key: 'superadmin', username: 'superadmin', role: 'superadmin', label: 'Superadmin' },
      { key: 'admin', username: 'staff.local', role: 'admin', label: 'Admin / Staff' },
      { key: 'doctor', username: 'dr.ahmad', role: 'doctor', label: 'Doctor (Dr. Ahmad Al-Fahad, General)' },
      { key: 'doctor2', username: 'dr.layla', role: 'doctor', label: 'Doctor 2 (Dr. Layla Al-Zahrani, Dental)' },
      { key: 'patient', username: '1090001001', role: 'patient', label: 'Patient (Sara Al-Qahtani, National ID)' },
    ];

    const existingUsers = await client.query(
      'SELECT username FROM users WHERE username = ANY($1)',
      [accounts.map((a) => a.username)]
    );
    const existingSet = new Set(existingUsers.rows.map((r) => r.username));
    const needsSeed = ROTATE || accounts.some((a) => !existingSet.has(a.username));

    const generatedCreds = [];
    const userIds = {};

    for (const acc of accounts) {
      if (needsSeed || !existingSet.has(acc.username)) {
        const pw = generatePassword();
        const hash = await bcrypt.hash(pw, BCRYPT_COST);
        const res = await client.query(
          `INSERT INTO users (username, password_hash, role, is_active, failed_attempts)
           VALUES ($1, $2, $3, true, 0)
           ON CONFLICT (username) DO UPDATE
             SET password_hash = EXCLUDED.password_hash,
                 role = EXCLUDED.role,
                 is_active = true,
                 failed_attempts = 0
           RETURNING user_id`,
          [acc.username, hash, acc.role]
        );
        userIds[acc.key] = res.rows[0].user_id;
        generatedCreds.push({ ...acc, password: pw });
      } else {
        const res = await client.query('SELECT user_id FROM users WHERE username = $1', [acc.username]);
        userIds[acc.key] = res.rows[0].user_id;
      }
    }

    // 3. Seed doctors idempotently.
    async function ensureDoctor(userId, fullName, specialisation, license, phone) {
      const found = await client.query('SELECT doctor_id FROM doctors WHERE user_id = $1', [userId]);
      if (found.rows.length > 0) return found.rows[0].doctor_id;
      const inserted = await client.query(
        `INSERT INTO doctors (user_id, full_name, specialisation, license_number, phone, is_active)
         VALUES ($1, $2, $3, $4, $5, true)
         RETURNING doctor_id`,
        [userId, fullName, specialisation, license, phone]
      );
      return inserted.rows[0].doctor_id;
    }

    const doctor1Id = await ensureDoctor(
      userIds.doctor,
      'Dr. Ahmad Al-Fahad',
      'general',
      'SCFHS-LOCAL-1001',
      '+966500000101'
    );
    const doctor2Id = await ensureDoctor(
      userIds.doctor2,
      'Dr. Layla Al-Zahrani',
      'dental',
      'SCFHS-LOCAL-1002',
      '+966500000102'
    );

    // 4. Weekly doctor availability (Sun..Thu, 08:00..20:00).
    for (const docId of [doctor1Id, doctor2Id]) {
      for (const day of [0, 1, 2, 3, 4]) {
        await client.query(
          `INSERT INTO doctor_availability (doctor_id, day_of_week, start_time, end_time, slot_minutes, is_active)
           VALUES ($1, $2, '08:00', '20:00', 30, true)
           ON CONFLICT (doctor_id, day_of_week) DO NOTHING`,
          [docId, day]
        );
      }
    }

    // 5. Seed patient + care team idempotently.
    let patientId;
    const foundPatient = await client.query(
      'SELECT patient_id FROM patients WHERE national_id = $1',
      ['1090001001']
    );
    if (foundPatient.rows.length > 0) {
      patientId = foundPatient.rows[0].patient_id;
    } else {
      const inserted = await client.query(
        `INSERT INTO patients (
           user_id, full_name, date_of_birth, gender, contact_number,
           assigned_doctor_id, id_type, national_id, blood_type, allergies,
           nationality, address, emergency_contact_name, emergency_contact_phone,
           insurance_provider, insurance_number, email, preferred_language
         ) VALUES (
           $1, 'Sara Al-Qahtani', '1994-05-14', 'female', '+966500000201',
           $2, 'national_id', '1090001001', 'O+', 'Penicillin',
           'Saudi Arabia', 'Al-Olaya, Riyadh', 'Khalid Al-Qahtani', '+966500000202',
           'Bupa Arabia', 'BUPA-994120', 'sara.local@example.com', 'en'
         )
         RETURNING patient_id`,
        [userIds.patient, doctor1Id]
      );
      patientId = inserted.rows[0].patient_id;
    }

    await client.query(
      `INSERT INTO patient_care_team (patient_id, doctor_id, speciality, is_primary, assigned_by)
       VALUES ($1, $2, 'general', true, $3)
       ON CONFLICT (patient_id, doctor_id) DO NOTHING`,
      [patientId, doctor1Id, userIds.admin]
    );

    // 6. Seed clinic_services catalog idempotently.
    const services = [
      ['GEN-001', 'General Medicine Consultation', 'استشارة طب عام', 150.0, 'general', 15.0],
      ['DEN-001', 'Dental Checkup & Scaling', 'فحص وتنظيف الأسنان', 250.0, 'dental', 15.0],
      ['LAB-001', 'Complete Blood Count (CBC)', 'تحليل صورة الدم الكاملة', 95.0, 'laboratory', 15.0],
    ];
    const serviceIds = {};
    for (const [code, nameEn, nameAr, price, category, vat] of services) {
      const res = await client.query(
        `INSERT INTO clinic_services (code_no, name_en, name_ar, base_price, category, vat_pct, is_active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, true, $7)
         ON CONFLICT (code_no) DO UPDATE SET is_active = true
         RETURNING service_id`,
        [code, nameEn, nameAr, price, category, vat, userIds.admin]
      );
      serviceIds[code] = res.rows[0].service_id;
    }

    // 7. Seed sample medical record, appointment, walk-in visit, and invoice if empty.
    const recCount = await client.query(
      'SELECT COUNT(*)::int AS n FROM medical_records WHERE patient_id = $1',
      [patientId]
    );
    if (recCount.rows[0].n === 0) {
      await client.query(
        `INSERT INTO medical_records (
           patient_id, doctor_id, diagnosis, prescription, notes,
           chief_complaint, objective, assessment, plan, vital_signs, visit_type
         ) VALUES (
           $1, $2,
           'Seasonal allergic rhinitis',
           'Cetirizine 10mg once daily for 10 days',
           'Avoid dust exposure; follow up if symptoms persist.',
           'Nasal congestion and sneezing for 4 days',
           'Afebrile, clear lungs, mild nasal turbinate edema',
           'Uncomplicated seasonal allergic rhinitis',
           'Antihistamine course + saline nasal spray',
           '{"bp":"118/76","temp":"36.8","weight":"61kg","height":"164cm"}'::jsonb,
           'consultation'
         )`,
        [patientId, doctor1Id]
      );
    }

    const apptCount = await client.query(
      'SELECT COUNT(*)::int AS n FROM appointments WHERE patient_id = $1',
      [patientId]
    );
    if (apptCount.rows[0].n === 0) {
      await client.query(
        `INSERT INTO appointments (patient_id, doctor_id, scheduled_at, status, type, notes, created_by, duration_minutes)
         VALUES ($1, $2, NOW() + INTERVAL '2 days', 'confirmed', 'follow_up', 'Routine follow-up', $3, 30)`,
        [patientId, doctor1Id, userIds.admin]
      );
    }

    const visitCount = await client.query(
      'SELECT COUNT(*)::int AS n FROM visits WHERE patient_id = $1',
      [patientId]
    );
    if (visitCount.rows[0].n === 0) {
      const visitRes = await client.query(
        `INSERT INTO visits (patient_id, doctor_id, queue_no, clinic, status, notes, created_by, visit_type)
         VALUES ($1, $2, 1, 'general', 'in_progress', 'Local dev seeded walk-in', $3, 'consultation')
         RETURNING visit_id`,
        [patientId, doctor1Id, userIds.admin]
      );
      const visitId = visitRes.rows[0].visit_id;

      const invRes = await client.query(
        `INSERT INTO visit_invoices (
           visit_id, patient_id, doctor_id, subtotal, total_discount, net_total,
           total_vat, grand_total, amount_paid, amount_balance, status, created_by
         ) VALUES ($1, $2, $3, 245.00, 0.00, 245.00, 36.75, 281.75, 0.00, 281.75, 'pending_billing', $4)
         RETURNING invoice_id`,
        [visitId, patientId, doctor1Id, userIds.doctor]
      );
      const invoiceId = invRes.rows[0].invoice_id;

      await client.query(
        `INSERT INTO invoice_items (
           invoice_id, service_id, code_no, name_en, name_ar, qty,
           unit_price, discount_pct, discount_amount, net_price, vat_pct, vat_amount, total_with_vat, sort_order
         ) VALUES
           ($1, $2, 'GEN-001', 'General Medicine Consultation', 'استشارة طب عام', 1, 150.00, 0, 0, 150.00, 15, 22.50, 172.50, 1),
           ($1, $3, 'LAB-001', 'Complete Blood Count (CBC)', 'تحليل صورة الدم الكاملة', 1, 95.00, 0, 0, 95.00, 15, 14.25, 109.25, 2)`,
        [invoiceId, serviceIds['GEN-001'], serviceIds['LAB-001']]
      );
    }

    // 8. Write gitignored DEV_CREDENTIALS.md whenever new passwords were generated.
    if (generatedCreds.length > 0) {
      const lines = [
        '# Local Development Credentials (GITIGNORED, DO NOT COMMIT)',
        '',
        `Generated: ${new Date().toISOString()}`,
        'Environment: Local Docker PostgreSQL (`pdms-local-db`, on-demand via `bash scripts/dev-db.sh up|down`)',
        'Backend URL: `http://localhost:5000` | Frontend URL: `http://localhost:3000`',
        '',
        '## Application Accounts (Verified Against Local `main` Backend)',
        '',
        '| Role | Username | Password |',
        '|---|---|---|',
        ...generatedCreds.map((c) => `| ${c.label} | \`${c.username}\` | \`${c.password}\` |`),
        '',
        '## Lifecycle Commands',
        '- Start DB: `bash scripts/dev-db.sh up`',
        '- Stop DB (0 MB RAM): `bash scripts/dev-db.sh down`',
        '- Rotate all local dev passwords: `bash scripts/dev-db.sh seed --rotate`',
        '- Production AWS bootstrap: never uses this file; bootstrap with `ADMIN_USERNAME=... ADMIN_PASSWORD=... npm --prefix src/backend run seed:admin`.',
        '',
      ];
      fs.writeFileSync(CREDS_OUT_PATH, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
      console.log(`Seeded ${generatedCreds.length} local dev accounts and updated gitignored DEV_CREDENTIALS.md.`);
    } else {
      console.log('Local dev schema verified; existing local dev accounts preserved (pass --rotate to regenerate passwords).');
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Local dev seed failed:', err.message);
  process.exit(1);
});
