// HTTP against the existing integration server; only GET and invalid mutation bodies.
// No login writes, fixtures or valid POST/PATCH payloads. Never print JWTs or records.
require('reflect-metadata');
require('./test-environment.cjs');
const { Pool } = require('pg');
const { JwtService } = require('@nestjs/jwt');
const assert = require('node:assert/strict');
const base = 'http://127.0.0.1:3000/api/finanzas/contratos';
const stale = process.argv.includes('--expect-stale');
async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL,
    options: '-c default_transaction_read_only=on -c timezone=UTC' });
  const checks = [];
  try {
    const identity = (await pool.query(`SELECT current_database() AS database,
      current_schema() AS schema,current_setting('transaction_read_only') AS readonly`)).rows[0];
    assert.equal(identity.database, 'h3ga_finanzas_test');
    assert.equal(identity.schema, 'public');
    assert.equal(identity.readonly, 'on');
    const jwt = new JwtService({ secret: process.env.JWT_SECRET });
    async function check(method, path, token, body, status, message) {
      const res = await fetch(base + path, { method,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10000) });
      const result = await res.json();
      assert.equal(res.status, status, `${method} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g,'<uuid>')} status`);
      if (message) assert.match(String(result.message), message);
      checks.push({ method, route: path.includes('modalidades-apd') ? 'modalidades-apd' : 'contrato', status });
    }
    for (const role of ['administrador', 'administrador financiero', 'asesor']) {
      const actor = (await pool.query(`SELECT u.id FROM public.usuarios u
        JOIN public.roles r ON r.id=u.rol_id WHERE u.activo=true AND r.nombre=$1 LIMIT 1`, [role])).rows[0];
      assert.ok(actor, 'Falta un rol lector');
      const token = jwt.sign({ sub: actor.id }, { expiresIn: '5m' });
      const contract = (await pool.query(`SELECT id FROM public.contratos
        WHERE ($1::boolean OR asesor_id=$2::uuid) LIMIT 1`, [role !== 'asesor', actor.id])).rows[0];
      assert.ok(contract, 'Falta contrato autorizado para lectura');
      await check('GET', `/${contract.id}`, token, null, 200);
      await check('GET', '/uuid-invalido', token, null, 400, /uuid/i);
      if (role === 'asesor') {
        await check('GET', '/modalidades-apd', token, null, stale ? 400 : 403);
        await check('POST', '/modalidades-apd', token, {}, stale ? 404 : 403);
        if (!stale) await check('PATCH', '/modalidades-apd/1', token, {}, 403);
      } else {
        await check('GET', '/modalidades-apd', token, null, stale ? 400 : 200, stale ? /uuid/i : null);
        // Empty body is rejected by ValidationPipe before any persistence.
        await check('POST', '/modalidades-apd', token, {}, stale ? 404 : 400, stale ? /Cannot POST/ : /nombre/);
        if (!stale) {
          await check('PATCH', '/modalidades-apd/1', token, {}, 400, /version/);
          // Catalog IDs are smallint, not UUID. Both UUID and other text must fail ParseIntPipe.
          const invalidIdBody = { version: 'a'.repeat(64), activo: false };
          await check('PATCH', `/modalidades-apd/${contract.id}`, token, invalidIdBody, 400, /numeric/i);
          await check('PATCH', '/modalidades-apd/id-invalido', token, invalidIdBody, 400, /numeric/i);
          await check('POST', '/modalidades-apd/ruta-inexistente', token, {}, 404, /Cannot POST/);
        }
      }
    }
    console.log(JSON.stringify({ server: base, phase: stale ? 'stale reproduced' : 'current compiled routes',
      postgresReads: 'READ ONLY', validMutationRequests: 0, checks }, null, 2));
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e.code || e.message); process.exitCode = 1; });
