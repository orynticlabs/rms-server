// Temporary E2E verification probe (read-only, runs as restro_app under RLS). Deleted before commit.
import pg from 'pg';
const url = new URL(process.env.RUNTIME_DATABASE_URL); url.searchParams.delete('schema');
const c = new pg.Client({ connectionString: url.toString() }); await c.connect();
await c.query('SET search_path = restaurant_cafe_management_os');
await c.query('BEGIN');
await c.query(`select set_config('app.tenant_id','9c18daaf-aafb-4025-887b-7eb45b357b3b',true), set_config('app.outlet_id','72eda857-1726-4a26-9c69-530e998b5bba',true)`);
const r = await c.query(process.argv[2]);
console.log(JSON.stringify(r.rows, null, 0));
await c.query('ROLLBACK'); await c.end();
