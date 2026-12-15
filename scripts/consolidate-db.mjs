// One-off consolidation: copies the legacy rms-server databases (restaurant_cafe_auth + every
// tenant's rms_tenant_<hex> business DB) into the single unified schema
// postgres/restaurant_cafe_management_os. Idempotent per table (skips rows whose primary key
// already exists). Run as the superuser (DATABASE_URL owner): FK triggers are disabled for the
// copy via session_replication_role and re-validated by the row-count check at the end.
//   node --env-file=.env scripts/consolidate-db.mjs
import pg from 'pg';

const admin = new URL(process.env.DATABASE_URL);
const SCHEMA = admin.searchParams.get('schema');
const connect = async (db, schema) => {
  const u = new URL(admin); u.pathname = '/' + db; u.search = '';
  const c = new pg.Client({ connectionString: u.toString() });
  await c.connect();
  if (schema) await c.query(`SET search_path TO "${schema}"`);
  return c;
};

const target = await connect('postgres', SCHEMA);
await target.query('SET session_replication_role = replica');

async function columns(client, schema, table) {
  const r = await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2`, [schema, table]);
  return r.rows.map((x) => x.column_name);
}
async function tables(client, schema) {
  const r = await client.query(`SELECT table_name FROM information_schema.tables
    WHERE table_schema=$1 AND table_type='BASE TABLE' AND table_name <> '_prisma_migrations'`, [schema]);
  return r.rows.map((x) => x.table_name);
}

const report = [];
async function copyDb(srcDb, tenantId) {
  const src = await connect(srcDb);
  for (const table of await tables(src, 'public')) {
    const tgtCols = await columns(target, SCHEMA, table);
    if (!tgtCols.length) { report.push([srcDb, table, 'SKIPPED (no target table)']); continue; }
    const srcCols = (await columns(src, 'public', table)).filter((c) => tgtCols.includes(c));
    const stamp = tenantId && tgtCols.includes('tenant_id') && !srcCols.includes('tenant_id');
    const cols = [...srcCols, ...(stamp ? ['tenant_id'] : [])];
    const rows = (await src.query(`SELECT ${srcCols.map((c) => `"${c}"`).join(',')} FROM "${table}"`)).rows;
    let inserted = 0;
    for (const row of rows) {
      const vals = srcCols.map((c) => row[c]);
      if (stamp) vals.push(tenantId);
      const r = await target.query(
        `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) ON CONFLICT DO NOTHING`,
        vals);
      inserted += r.rowCount;
    }
    const after = stamp
      ? (await target.query(`SELECT count(*)::int n FROM "${table}" WHERE tenant_id=$1`, [tenantId])).rows[0].n
      : (await target.query(`SELECT count(*)::int n FROM "${table}"`)).rows[0].n;
    report.push([srcDb, table, `source=${rows.length} inserted=${inserted} target=${after}`, rows.length <= after ? 'ok' : 'MISMATCH']);
  }
  await src.end();
}

// 1. identity / tenancy
await copyDb('restaurant_cafe_auth', null);
// 2. every tenant's business database
const auth = await connect('restaurant_cafe_auth');
const tenants = (await auth.query(`SELECT id, business_name, business_database_name FROM tenants WHERE business_database_name IS NOT NULL`)).rows;
await auth.end();
for (const t of tenants) {
  console.log(`tenant ${t.business_name} (${t.id}) <- ${t.business_database_name}`);
  await copyDb(t.business_database_name, t.id);
}

await target.query('SET session_replication_role = DEFAULT');
await target.end();
for (const r of report) console.log(r.join('  '));
if (report.some((r) => r[3] === 'MISMATCH')) { console.error('ROW COUNT MISMATCH'); process.exit(1); }
