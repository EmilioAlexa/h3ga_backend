// Targeted HTTP + PostgreSQL regression. Run after npm run build.
// Explicit opt-in: node test/contract-providers-rollback.cjs --allow-test-rollback
// Only fixture rows are written, inside one transaction that always rolls back.
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomBytes } = require('node:crypto');
const { Pool } = require('pg');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Test } = require('@nestjs/testing');
const { ValidationPipe } = require('@nestjs/common');
const { ConfigService } = require('@nestjs/config');
const { JwtModule, JwtService } = require('@nestjs/jwt');
const { PassportModule } = require('@nestjs/passport');
const request = require('supertest');
const root = path.resolve(__dirname, '..');
const { PrismaClient, Prisma } = require(path.join(root, 'dist/generated/prisma/client.js'));
const { PrismaService } = require(path.join(root, 'dist/database/prisma.service.js'));
const { ContratosController } = require(path.join(root, 'dist/finanzas/contratos/contratos.controller.js'));
const { ContratosService } = require(path.join(root, 'dist/finanzas/contratos/contratos.service.js'));
const { JwtStrategy } = require(path.join(root, 'dist/auth/strategies/jwt.strategy.js'));
const { JwtAuthGuard } = require(path.join(root, 'dist/auth/guards/jwt-auth.guard.js'));
const { RolesGuard } = require(path.join(root, 'dist/roles/guards/roles.guard.js'));
const { canonicalHash } = require(path.join(root, 'dist/finanzas/contratos/contract-correction-plan.js'));
function check(condition, label) { if (!condition) throw new Error(label); }

async function main() {
  check(process.argv.length === 3 && process.argv[2] === '--allow-test-rollback', 'Se requiere --allow-test-rollback; sin esa opción no se accede a PostgreSQL.');
  const cfg = require('dotenv').parse(fs.readFileSync(path.join(root, '.env.test')));
  const url = new URL(cfg.DATABASE_URL);
  check(url.hostname === 'localhost' && url.port === '5433' && url.pathname === '/h3ga_finanzas_test' &&
    (url.searchParams.get('schema') || 'public') === 'public', 'Destino distinto de PostgreSQL Test autorizado.');
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4, options: '-c timezone=UTC' });
  const db = new PrismaClient({ adapter: new PrismaPg(pool) });
  const fixtureId = randomUUID(), prefix = `APDVOID-${randomUUID()}`;
  const fixtureIds = new Set(), checks = [];
  let app, rollbackConfirmed = false;
  const rollback = new Error('ROLLBACK_EXPECTED');
  try {
    const identity = (await db.$queryRaw`SELECT current_database() AS name,current_schema() AS schema`)[0];
    check(identity.name === 'h3ga_finanzas_test' && identity.schema === 'public', 'Identidad efectiva de Test incorrecta.');
    const before = await db.proveedores.findMany({ orderBy: { id: 'asc' } });
    const sequenceName = (await db.$queryRaw`SELECT pg_get_serial_sequence('public.proveedores','id') AS name`)[0].name;
    check(sequenceName === 'public.proveedores_id_seq', 'Secuencia inesperada: reauditar antes de probar.');
    const sequenceBefore = (await db.$queryRaw`SELECT last_value::text AS value,is_called FROM public.proveedores_id_seq`)[0];
    const actors = {};
    for (const role of ['administrador', 'administrador financiero']) {
      actors[role] = await db.usuarios.findFirst({ where: { activo: true, roles: { is: { nombre: role } } }, select: { id: true } });
      check(actors[role], 'Falta un rol administrativo activo real para la prueba.');
    }
    const base = await db.contratos.findFirst({ where: { servicios: { is: { codigo_folio: 'APD' } },
      usuarios: { is: { activo: true, roles: { is: { nombre: 'asesor' } } } } },
      select: { cliente_id: true, servicio_id: true, asesor_id: true } });
    check(base, 'Falta referencia APD y Asesor activo para la fixture aislada.');
    const active = await db.estados_contratos.findUnique({ where: { nombre: 'Activo' }, select: { id: true } });
    check(active, 'Falta estado contractual Activo.');
    const probeKey = `contratos:proveedor:${(prefix + '-A').toLowerCase()}`;
    const canAcquire = async () => {
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN READ ONLY');
        return (await connection.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired', [probeKey])).rows[0].acquired;
      } finally { await connection.query('ROLLBACK'); connection.release(); }
    };
    let problem;
    try {
      await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
        await tx.contratos.create({ data: { ...base, id: fixtureId, folio: `APDVOID-${fixtureId}`,
          fecha_contrato: new Date('2026-12-10T00:00:00Z'), estado_contrato_id: active.id, seguimiento_apd: { create: {} } }, select: { id: true } });
        // Real delegates/SQL. Savepoints preserve each handler's transaction boundary
        // while the outer rollback prevents any test data from being committed.
        let savepoint = 0;
        const providers = new Proxy(tx.proveedores, { get(delegate, property) {
          const value = delegate[property];
          if (property === 'create') return async args => {
            check(args.data.nombre.startsWith(prefix), 'Alta fuera de las fixtures prohibida.');
            const row = await delegate.create(args); fixtureIds.add(row.id); return row;
          };
          if (property === 'update') return async args => {
            check(fixtureIds.has(args.where.id), 'Edición de proveedor empresarial prohibida.');
            return delegate.update(args);
          };
          if (['delete', 'deleteMany', 'updateMany', 'upsert'].includes(property)) return () => { throw new Error('Operación fuera del ensayo prohibida.'); };
          return typeof value === 'function' ? value.bind(delegate) : value;
        }});
        let bound;
        bound = new Proxy(tx, { get(client, property) {
          if (property === 'proveedores') return providers;
          if (property === '$transaction') return async callback => {
            const name = `provider_http_${++savepoint}`;
            await tx.$executeRaw(Prisma.sql`SAVEPOINT ${Prisma.raw(name)}`);
            try {
              const result = await callback(bound);
              await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT ${Prisma.raw(name)}`); return result;
            } catch (error) {
              await tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT ${Prisma.raw(name)}`);
              await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT ${Prisma.raw(name)}`); throw error;
            }
          };
          const value = client[property]; return typeof value === 'function' ? value.bind(client) : value;
        }});
        const secret = randomBytes(32).toString('hex');
        const module = await Test.createTestingModule({
          imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({ secret, signOptions: { expiresIn: '2m' } })],
          controllers: [ContratosController],
          providers: [{ provide: ContratosService, useValue: new ContratosService(bound) },
            { provide: PrismaService, useValue: bound }, { provide: ConfigService, useValue: { getOrThrow: () => secret } },
            JwtStrategy, JwtAuthGuard, RolesGuard],
        }).compile();
        app = module.createNestApplication({ logger: false }); app.setGlobalPrefix('api');
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
        await app.listen(0, '127.0.0.1');
        const jwt = app.get(JwtService), admin = await jwt.signAsync({ sub: actors.administrador.id }),
          finance = await jwt.signAsync({ sub: actors['administrador financiero'].id }), advisor = await jwt.signAsync({ sub: base.asesor_id });
        const catalog = '/api/finanzas/contratos/proveedores-apd', followup = `/api/finanzas/contratos/${fixtureId}/seguimiento`;
        async function http(method, urlPath, token, body, status) {
          let call = request(app.getHttpServer())[method](urlPath);
          if (token) call = call.set('Authorization', `Bearer ${token}`);
          if (body) call = call.send(body);
          const response = await call;
          checks.push(`${method.toUpperCase()} ${urlPath.replace(fixtureId, ':contrato').replace(/\/\d+$/, '/:proveedor')} ${response.status}`);
          check(response.status === status, `HTTP ${method.toUpperCase()} ${urlPath.replace(fixtureId, ':contrato').replace(/\/\d+$/, '/:proveedor')} inesperado: ${response.status}, esperado ${status}; ${JSON.stringify(response.body.message ?? 'sin detalle')}`);
          return response.body;
        }
        await http('post', catalog, null, { nombre: prefix + '-A' }, 401);
        await http('post', catalog, advisor, { nombre: prefix + '-A' }, 403);
        let a = await http('post', catalog, admin, { nombre: prefix + '-A' }, 201);
        let b = await http('post', catalog, finance, { nombre: prefix + '-B' }, 201);
        check(fixtureIds.has(a.id) && fixtureIds.has(b.id), 'IDs de ensayo no registrados.');
        const held = await tx.$queryRaw`SELECT count(*)::int AS total FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory' AND granted`;
        check(held[0].total > 0, 'El advisory lock desapareció.');
        check(await canAcquire() === false, 'Otra conexión pudo tomar el bloqueo de unicidad.');
        const stale = a.version;
        a = await http('patch', `${catalog}/${a.id}`, admin, { version: a.version, nombre: prefix + '-renombrado' }, 200);
        await http('post', catalog, finance, { nombre: a.nombre.toLowerCase() }, 409);
        await http('patch', `${catalog}/${a.id}`, finance, { version: stale, activo: false }, 409);
        a = await http('patch', `${catalog}/${a.id}`, finance, { version: a.version, descripcion: 'Ensayo reversible de proveedor APD' }, 200);
        a = await http('patch', `${catalog}/${a.id}`, finance, { version: a.version, activo: false }, 200);
        check(a.activo === false, 'No se desactivó la fixture.');
        const own = await http('get', followup, advisor, null, 200);
        check(own.campos_editables.length === 0, 'El Asesor obtuvo escritura.');
        await http('patch', followup, advisor, {}, 403);
        let state = await http('get', followup, admin, null, 200);
        await http('patch', followup, admin, { version: state.version, solicitud_id: randomUUID(), motivo: 'Ensayo reversible', proveedor_id: a.id }, 400);
        state = await http('patch', followup, finance, { version: state.version, solicitud_id: randomUUID(), motivo: 'Ensayo reversible', proveedor_id: b.id }, 200);
        check(state.proveedor_actual.id === b.id, 'No se asignó el proveedor activo.');
        b = await http('patch', `${catalog}/${b.id}`, finance, { version: b.version, nombre: prefix + '-B-editado' }, 200);
        b = await http('patch', `${catalog}/${b.id}`, admin, { version: b.version, activo: false }, 200);
        state = await http('get', followup, admin, null, 200);
        check(state.proveedor_actual.id === b.id && state.proveedor_actual.activo === false, 'Se perdió la relación histórica inactiva.');
        a = await http('patch', `${catalog}/${a.id}`, admin, { version: a.version, activo: true }, 200);
        state = await http('patch', followup, admin, { version: state.version, solicitud_id: randomUUID(), motivo: 'Ensayo reversible', proveedor_id: a.id }, 200);
        check(state.proveedor_actual.id === a.id, 'No se asignó el proveedor reactivado.');
        const audits = await tx.$queryRaw(Prisma.sql`SELECT count(*)::int AS total FROM public.historial_correcciones_contrato WHERE contrato_id=${fixtureId}::uuid`);
        check(audits[0].total === 2, 'Auditoría de asignaciones inesperada.');
        await app.close(); app = null; throw rollback;
      }, { maxWait: 10000, timeout: 60000 });
    } catch (error) { if (error === rollback) rollbackConfirmed = true; else problem = error; }
    finally { if (app) { await app.close(); app = null; } }
    const after = await db.proveedores.findMany({ orderBy: { id: 'asc' } });
    const oldIds = new Set(before.map(row => row.id));
    check(canonicalHash(before) === canonicalHash(after.filter(row => oldIds.has(row.id))), 'Cambió un proveedor empresarial; revisar concurrencia externa.');
    check(!after.some(row => fixtureIds.has(row.id) || row.nombre.startsWith(prefix)), 'Quedó un proveedor del ensayo.');
    check(await db.contratos.count({ where: { id: fixtureId } }) === 0, 'Quedó el contrato de ensayo.');
    check(await db.seguimiento_apd.count({ where: { contrato_id: fixtureId } }) === 0, 'Quedó el seguimiento de ensayo.');
    const leftover = await db.$queryRaw(Prisma.sql`SELECT count(*)::int AS total FROM public.historial_correcciones_contrato WHERE contrato_id=${fixtureId}::uuid`);
    check(leftover[0].total === 0, 'Quedó auditoría del ensayo.');
    check(await canAcquire() === true, 'El advisory lock no se liberó al revertir.');
    if (problem) {
      console.error(JSON.stringify({httpChecksCompleted: checks, reversibleTransactionRolledBack:true, fixtureRowsRemaining:0, originalProvidersUnchanged:true}));
      throw problem;
    }
    check(rollbackConfirmed, 'No se confirmó el rollback externo.');
    const sequenceAfter = (await db.$queryRaw`SELECT last_value::text AS value,is_called FROM public.proveedores_id_seq`)[0];
    const used = row => BigInt(row.value) - (row.is_called ? 0n : 1n);
    console.log(JSON.stringify({ target: 'localhost:5433/h3ga_finanzas_test/public',
      transport: 'HTTP NestJS aislado en loopback; controllers, services, guards y Prisma reales',
      checks, advisoryLockHeldAcrossConnections: true, advisoryLockReleasedOnRollback: true,
      rollbackConfirmed, fixtureProvidersCreated: fixtureIds.size, testRowsRemaining: 0,
      originalProvidersUnchanged: true, providerSequenceAdvanceObserved: String(used(sequenceAfter) - used(sequenceBefore)),
      providerSequenceReset: false, migrationsExecuted: false }, null, 2));
  } finally { await db.$disconnect(); await pool.end(); }
}
main().catch(error => {
  // Never print connection strings, JWTs or database row contents.
  console.error('Comprobación APD fallida:', error.code || (error.name === 'Error' ? error.message : error.name));
  process.exitCode = 1;
});
