import pg from 'pg';
const u = new URL(process.env.DATABASE_URL); u.searchParams.delete('schema'); u.pathname = '/' + process.argv[2];
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
const r = await c.query(process.argv[3]); console.log(JSON.stringify(r.rows)); await c.end();
