// Local disposable QA only. See docs/qa/NEXUS_SAFE_LOCAL_SEEDER.md.
'use strict';

const TARGET = 'g88_qa_seed';
const MARKER = 'nexus-local-qa-seeder-v2';

function parseOptions(env, args) {
  if ((env.NODE_ENV || '').trim().toLowerCase() === 'production') {
    throw new Error('Production mode is forbidden.');
  }
  if (args.length > 1 || (args.length === 1 && !['--dry-run', '--apply'].includes(args[0]))) {
    throw new Error('Use --dry-run (default) or --apply.');
  }
  const apply = args[0] === '--apply';
  if (apply && env.NEXUS_ALLOW_LOCAL_SEED !== 'true') {
    throw new Error('Apply requires NEXUS_ALLOW_LOCAL_SEED=true.');
  }
  let url;
  try {
    url = new URL(env.NEXUS_LOCAL_SEED_DATABASE_URL || '');
  } catch {
    throw new Error('Set the dedicated NEXUS_LOCAL_SEED_DATABASE_URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== '127.0.0.1' || url.port !== '5433' ||
      url.pathname !== '/g88_qa_seed' || url.username !== TARGET ||
      !url.password || url.search || url.hash) {
    throw new Error('Only the dedicated loopback QA database/role at 127.0.0.1:5433 is allowed; URL options are forbidden.');
  }
  const password = env.NEXUS_LOCAL_SEED_PASSWORD || '';
  if (apply && (Buffer.byteLength(password, 'utf8') < 16 || Buffer.byteLength(password, 'utf8') > 72)) {
    throw new Error('Apply requires a local-only fixture password of 16–72 UTF-8 bytes.');
  }
  return { apply, connectionString: url.href, password };
}

const CENTER = { lat: 43.2141, lng: 27.9147 }; // Varna, Bulgaria — city centre

const BCRYPT_ROUNDS = 12;

// dlat/dlng are rough offsets from the local QA center.
const MOCK_USERS = [
  { name: 'Alex Rivera',   bio: 'Photographer & coffee addict',        avatar: 10, dlat:  0.000, dlng:  0.000 },
  { name: 'Sam Chen',      bio: 'Tech founder. Ask me about startups.', avatar: 15, dlat:  0.003, dlng: -0.003 },
  { name: 'Jordan Blake',  bio: 'Runner + bookworm. Mostly running.',   avatar: 22, dlat: -0.003, dlng:  0.002 },
  { name: 'Casey Morgan',  bio: 'Local food guide. I know the spots.',  avatar: 33, dlat:  0.005, dlng:  0.001 },
  { name: 'Riley Kim',     bio: 'Artist. Always creating something.',   avatar: 44, dlat: -0.005, dlng: -0.002 },
  { name: 'Taylor Osei',   bio: 'Music producer & weekend hiker.',      avatar: 55, dlat:  0.002, dlng:  0.005 },
  { name: 'Morgan Walsh',  bio: 'Digital nomad. Currently here.',       avatar: 64, dlat: -0.002, dlng: -0.005 },
  { name: 'Drew Solis',    bio: 'Fitness coach. Lets get moving!',      avatar: 76, dlat:  0.007, dlng: -0.001 },
  { name: 'Avery Lopes',   bio: 'Chef and recipe developer.',           avatar: 83, dlat: -0.007, dlng:  0.001 },
  { name: 'Quinn Adeyemi', bio: 'Lawyer by day, DJ by night.',          avatar: 90, dlat:  0.004, dlng: -0.007 },
  { name: 'Skyler Nguyen', bio: '40 countries and counting.',           avatar: 12, dlat: -0.004, dlng:  0.007 },
  { name: 'Reese Tanaka',  bio: 'UX designer. Hot takes welcome.',      avatar: 27, dlat:  0.001, dlng: -0.008 },
  { name: 'Finley Park',   bio: 'Open source and startup ecosystem.',   avatar: 38, dlat: -0.001, dlng:  0.008 },
  { name: 'Blake Hassan',  bio: 'Cyclist and environmentalist.',        avatar: 51, dlat:  0.008, dlng:  0.004 },
  { name: 'Noel Ferreira', bio: 'Comedian. Yes, actually funny.',       avatar: 62, dlat: -0.008, dlng: -0.004 },
];

function emailFor(name) {
  return name.toLowerCase().replace(/\s+/g, '.') + '@mock.g88.dev';
}

function fuzzToR10(h3, lat, lng) {
  const cell = h3.latLngToCell(lat, lng, 10);
  const [fLat, fLng] = h3.cellToLatLng(cell);
  return { lat: fLat, lng: fLng };
}

function computeCells(h3, lat, lng) {
  return {
    r4:  h3.latLngToCell(lat, lng, 4),
    r5:  h3.latLngToCell(lat, lng, 5),
    r6:  h3.latLngToCell(lat, lng, 6),
    r7:  h3.latLngToCell(lat, lng, 7),
    r8:  h3.latLngToCell(lat, lng, 8),
    r9:  h3.latLngToCell(lat, lng, 9),
    r10: h3.latLngToCell(lat, lng, 10),
  };
}

// Stable synthetic IDs distinguish this seeder's users from pre-existing rows.
const FIXTURES = MOCK_USERS.map((user, index) => ({
  ...user,
  email: emailFor(user.name),
  id: 'b6f0a000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  // One legacy account without DOB exercises the required age bootstrap.
  dob: index === MOCK_USERS.length - 1 ? null : '1990-01-01',
}));

function planExisting(rows) {
  const fixtures = new Map(FIXTURES.map((fixture) => [fixture.id, fixture]));
  const present = new Set();
  for (const row of rows) {
    const expected = fixtures.get(row.id);
    if (!expected || expected.email !== row.email || present.has(row.id)) {
      throw new Error('Non-fixture user or conflicting fixture identity found; refusing to seed.');
    }
    present.add(row.id);
  }
  return FIXTURES.filter((fixture) => !present.has(fixture.id));
}

async function assertTarget(client) {
  const { rows } = await client.query(
    "SELECT current_database() AS database, current_user AS role, session_user AS session_role, pg_catalog.shobj_description(oid, 'pg_database') AS marker FROM pg_catalog.pg_database WHERE datname = current_database()",
  );
  const target = rows[0];
  if (!target || target.database !== TARGET || target.role !== TARGET ||
      target.session_role !== TARGET || target.marker !== MARKER) {
    throw new Error('Dedicated database identity/marker check failed.');
  }
}

async function seedTransaction(client, options, { hashPassword, insertFixture }) {
  await client.query(options.apply ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    // Refuse invisible rows instead of letting RLS silently filter the fixture scan.
    await client.query('SET LOCAL row_security = off');
    await client.query('SET LOCAL search_path = pg_catalog, public');
    await assertTarget(client);
    if (options.apply) {
      // Prevent concurrent inserts while the fixture-only check and writes run.
      await client.query('LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE');
    }
    const { rows } = await client.query('SELECT id::text AS id, email::text AS email FROM public.users');
    const pending = planExisting(rows);
    if (options.apply && pending.length) {
      const hash = await hashPassword(options.password);
      for (const fixture of pending) await insertFixture(client, fixture, hash);
    }
    await client.query(options.apply ? 'COMMIT' : 'ROLLBACK');
    return { existing: rows.length, pending: pending.length, inserted: options.apply ? pending.length : 0 };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* closing the client also aborts */ }
    throw error;
  }
}

async function insertFixture(client, fixture, passwordHash) {
  const h3 = require('h3-js');
  const { lat, lng } = fuzzToR10(h3, CENTER.lat + fixture.dlat, CENTER.lng + fixture.dlng);
  const cells = computeCells(h3, lat, lng);
  await client.query(
    'INSERT INTO public.users (id, email, password_hash, display_name, bio, avatar_url, location, location_h3_r4, location_h3_r5, location_h3_r6, location_h3_r7, location_h3_r8, location_h3_r9, location_h3_r10, visibility, verification_level, date_of_birth) VALUES ($1, $2, $3, $4, $5, NULL, ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::date)',
    [fixture.id, fixture.email, passwordHash, fixture.name, fixture.bio,
      lng, lat, cells.r4, cells.r5, cells.r6, cells.r7, cells.r8, cells.r9,
      cells.r10, fixture.dob ? 'public' : 'private', 'none', fixture.dob],
  );
}

async function run() {
  const options = parseOptions(process.env, process.argv.slice(2));
  const { Client } = require('pg');
  const bcrypt = require('bcrypt');
  const client = new Client({
    connectionString: options.connectionString,
    ssl: false,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
    lock_timeout: 5000,
  });
  try {
    await client.connect();
    const result = await seedTransaction(client, options, {
      hashPassword: (password) => bcrypt.hash(password, BCRYPT_ROUNDS),
      insertFixture,
    });
    console.log(JSON.stringify({ mode: options.apply ? 'apply' : 'dry-run', ...result }));
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  run().catch(() => {
    // Never print a DB URL, connection error detail, password or user data.
    console.error('Local QA seed refused or failed. Check dedicated URL, database marker, fixture identities and schema. If the connection failed at commit, verify the result with a dry run.');
    process.exitCode = 1;
  });
}

module.exports = { parseOptions, planExisting, seedTransaction, FIXTURES, TARGET, MARKER };
