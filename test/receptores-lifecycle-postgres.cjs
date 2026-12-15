/** MANUAL ONLY: user-managed isolated migration test; never run automatically.
 * Isolated receiver regression. Test is only read by schema-only pg_dump.
 * Creates and drops its own random local database; never writes to h3ga_finanzas_test.
 * Run after compiling: H3GA_RECEIVER_BUILD_DIR=<compiled root> node test/receptores-lifecycle-postgres.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const pg = require('pg');
const { Client } = pg;
const pools = [];
const originalConnect = pg.Pool.prototype.connect;
pg.Pool.prototype.connect = function(...args) {
  if (!pools.includes(this)) { pools.push(this); this.on('error', () => {}); }
  return originalConnect.apply(this,args);
};
require('./test-environment.cjs');
const source = new URL(process.env.DATABASE_URL);
const name = 'h3ga_receptores_p12_' + randomBytes(8).toString('hex');
assert.match(name, /^h3ga_receptores_p12_[a-f0-9]{16}$/);
assert.equal(source.hostname, 'localhost'); assert.equal(source.port, '5433');
assert.equal(source.pathname, '/h3ga_finanzas_test');
const target = new URL(source); target.pathname = '/' + name; target.searchParams.delete('options');
const maintenance = new URL(source); maintenance.pathname = '/postgres'; maintenance.searchParams.delete('options');
const build = path.resolve(process.env.H3GA_RECEIVER_BUILD_DIR || 'dist');
const pgDump = process.env.H3GA_PG_DUMP || 'D:/Program Files/PostgreSQL/18/bin/pg_dump.exe';
const admin = new Client({ connectionString: maintenance.toString() });
let db, prisma, app, service, cleanupCreated = false;
let checks = 0;
const ok = label => { checks++; console.log('PASS', label); };
const rejected = async (promise, status) => {
  try { await promise; assert.fail('Expected rejection'); }
  catch (error) { assert.equal(error.getStatus?.(), status, error.message); }
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waiting(fragment) {
  for (let i=0; i<100; i++) {
    const { rows } = await db.query("SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query ILIKE $2", [name, '%' + fragment + '%']);
    if (rows.length) return;
    await sleep(20);
  }
  throw new Error('Expected a real PostgreSQL lock wait');
}
(async () => {
  await admin.connect();
  try {
    // No rows, personal data, sequence contents, or business providers are copied.
    const schema = execFileSync(pgDump, ['--schema-only','--no-owner','--no-privileges','--exclude-table=public._prisma_migrations'], {
      encoding:'utf8', windowsHide:true, maxBuffer:32*1024*1024,
      env:{...process.env, PGHOST:source.hostname, PGPORT:source.port, PGUSER:decodeURIComponent(source.username),
        PGPASSWORD:decodeURIComponent(source.password), PGDATABASE:'h3ga_finanzas_test',
        PGOPTIONS:'-c default_transaction_read_only=on'},
    }).split('\n').filter(line => !line.startsWith('\\')).join('\n');
    await admin.query('CREATE DATABASE "' + name + '"'); cleanupCreated = true; console.log('ISOLATED DATABASE:',name);
    db = new Client({ connectionString:target.toString() }); await db.connect();
    assert.equal((await db.query('SELECT current_database() AS db')).rows[0].db, name);
    // Prisma owns the migration ledger, even in the isolated fixture. No manual ledger writes.
    const fixtureRoot = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'h3ga-receiver12-migrations-'));
    const fixtureMigrations = path.join(fixtureRoot,'migrations');
    const baseline = path.join(fixtureMigrations,'0_isolated_test_structure');
    fs.mkdirSync(baseline,{recursive:true});
    fs.writeFileSync(path.join(baseline,'migration.sql'),schema+'\nSET search_path=public;\n');
    fs.copyFileSync('prisma/migrations/migration_lock.toml',path.join(fixtureMigrations,'migration_lock.toml'));
    const migrationName = '20261213120000_historial_receptores_dispersion';
    const official = path.resolve('prisma/migrations',migrationName);
    const fixtureConfig = path.join(fixtureRoot,'prisma.config.cjs');
    fs.writeFileSync(fixtureConfig,'module.exports='+JSON.stringify({schema:path.resolve('prisma/schema.prisma'),migrations:{path:fixtureMigrations}})+';module.exports.datasource={url:process.env.DATABASE_URL};');
    // Install the empty structural baseline first; test missing-audit behavior before applying the new migration.
    const migrate = () => execFileSync(process.execPath,[path.resolve('node_modules/prisma/build/index.js'),'migrate','deploy','--config',fixtureConfig],{encoding:'utf8',windowsHide:true,env:{...process.env,DATABASE_URL:target.toString()},maxBuffer:4*1024*1024});
    migrate();
    ok('Prisma Migrate installs the empty structural baseline without copying rows or editing its ledger');

    await db.query('SET search_path = public');
    const roles = {};
    for (const role of ['administrador','administrador financiero','asesor']) {
      roles[role] = (await db.query('INSERT INTO roles(nombre) VALUES($1) RETURNING id',[role])).rows[0].id;
    }
    const users = {};
    for (const [role,roleId] of Object.entries(roles)) {
      users[role] = (await db.query('INSERT INTO usuarios(rol_id,nombre,apellido_paterno,correo_electronico) VALUES($1,$2,$3,$4) RETURNING id',
        [roleId,'Synthetic','Fixture',role.replaceAll(' ','-')+'@example.invalid'])).rows[0].id;
    }
    const actor = role => ({ id:users[role], activo:true, roles:{nombre:role} });
    const concept = {};
    for (const [label,type] of [['Asesor','usuario'],['Director','externo'],['Otro','externo']]) {
      concept[label]=(await db.query('INSERT INTO conceptos_dispersion(nombre,tipo_destino) VALUES($1,$2) RETURNING id',[label,type])).rows[0].id;
    }
    const states = {};
    for (const state of ['Pendiente','Pendiente de dispersión','Dispersada','Cancelada','Estado futuro']) {
      states[state]=(await db.query('INSERT INTO estados_comisiones(nombre) VALUES($1) RETURNING id',[state])).rows[0].id;
    }
    const contractState=(await db.query("INSERT INTO estados_contratos(nombre,orden) VALUES('Activo',1) RETURNING id")).rows[0].id;
    const serviceId=(await db.query("INSERT INTO servicios(nombre,codigo_folio) VALUES('Servicio sintético','M40') RETURNING id")).rows[0].id;
    const clientId=(await db.query("INSERT INTO clientes(nombre,apellido_paterno) VALUES('Cliente','Sintético') RETURNING id")).rows[0].id;
    const contractId=(await db.query("INSERT INTO contratos(cliente_id,servicio_id,asesor_id,folio,fecha_contrato,estado_contrato_id) VALUES($1,$2,$3,'FIXTURE-P11',DATE '2026-12-13',$4) RETURNING id",[clientId,serviceId,users.asesor,contractState])).rows[0].id;
    const makeReceiver = async (active,extra={}) => {
      const row={concepto_id:concept.Director,usuario_id:null,nombre_externo:'Synthetic-'+randomUUID(),...extra};
      return (await db.query('INSERT INTO receptores_dispersion(concepto_id,usuario_id,nombre_externo,activo) VALUES($1,$2,$3,$4) RETURNING *',
        [row.concepto_id,row.usuario_id,row.nombre_externo,active])).rows[0];
    };
    const makeCommission=async (receiver,state='Pendiente de dispersión',connection=db) => {
      const pay=(await connection.query('INSERT INTO pagos(contrato_id,monto) VALUES($1,100) RETURNING id',[contractId])).rows[0].id;
      return (await connection.query("INSERT INTO comisiones(pago_id,monto_base,monto_comision,estado_id,concepto_id,tipo_calculo,valor_aplicado,receptor_dispersion_id,receptor_nombre_snapshot) VALUES($1,100,10,$2,$3,'porcentaje',10,$4,'Snapshot sintético inmutable') RETURNING *",[pay,states[state],receiver.concepto_id,receiver.id])).rows[0];
    };
    const linked=async receiver=>(await db.query('SELECT * FROM receptores_dispersion WHERE id=$1',[receiver.id])).rows[0];
    process.env.DATABASE_URL=target.toString();
    process.env.CONTRACT_STORAGE_PROVIDER='local'; process.env.DOCUMENT_STORAGE_PROVIDER='local';
    process.env.CONTRACT_LOCAL_STORAGE_PATH=path.join(require('node:os').tmpdir(),name,'contracts');
    process.env.LOCAL_STORAGE_PATH=path.join(require('node:os').tmpdir(),name,'evidence');
    if (!fs.existsSync(path.join(build,'node_modules'))) fs.symlinkSync(path.join(process.cwd(),'node_modules'),path.join(build,'node_modules'),'junction');
    require('reflect-metadata');
    const {PrismaService}=require(path.join(build,'database/prisma.service.js'));
    const {ComisionesService}=require(path.join(build,'finanzas/comisiones/comisiones.service.js'));
    prisma=new PrismaService(); await prisma.$connect();
    service=new ComisionesService(prisma,{}, {getOrThrow:()=>10});
    // Gate is checked before a mutation if audit has not been authorized/deployed.
    const gated=await makeReceiver(true);
    await rejected(service.editReceptor(gated.id,{nombre_externo:'Corrección'},actor('administrador')),409);
    await db.query('UPDATE receptores_dispersion SET activo=false WHERE id=$1',[gated.id]);
    await rejected(service.reactivateReceptor(gated.id,actor('administrador financiero')),409);
    await rejected(service.deleteReceptor(gated.id,actor('administrador')),409);
    assert.ok(await linked(gated)); ok('audit-unavailable gate for all three operations');
    const fixtureOfficial=path.join(fixtureMigrations,migrationName);
    fs.mkdirSync(fixtureOfficial);
    // Temporary byte-identical test copy; the repository maintains a single official SQL source.
    fs.copyFileSync(path.join(official,'migration.sql'),path.join(fixtureOfficial,'migration.sql'));
    assert.deepEqual(fs.readFileSync(path.join(fixtureOfficial,'migration.sql')),fs.readFileSync(path.join(official,'migration.sql')));
    const migrationOutput=migrate();
    assert.ok(migrationOutput.includes(migrationName));
    assert.equal((await db.query('SELECT count(*)::int n FROM _prisma_migrations WHERE migration_name=$1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL',[migrationName])).rows[0].n,1);
    assert.equal((await db.query("SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='historial_receptores_dispersion' AND column_name='motivo'")).rows[0].is_nullable,'YES');
    ok('official audit migration deployed by Prisma with optional motive in the isolated database');


    // Full application and real JWT/role guards. No guard override or HTTP mock.
    const {NestFactory}=require('@nestjs/core'); const {ValidationPipe}=require('@nestjs/common');
    const {AppModule}=require(path.join(build,'app.module.js'));
    app=await NestFactory.create(AppModule,{logger:false}); app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
    await app.listen(0,'127.0.0.1');
    const base=await app.getUrl();
    const {JwtService}=require('@nestjs/jwt'); const jwt=new JwtService({secret:process.env.JWT_SECRET});
    const tokens=Object.fromEntries(Object.entries(users).map(([role,id])=>[role,jwt.sign({sub:id},{expiresIn:'15m'})]));
    async function http(method,uri,role,body) {
      const response=await fetch(base+'/api/finanzas/'+uri,{method,headers:{Authorization:'Bearer '+tokens[role],...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
      return {status:response.status,body:await response.json()};
    }
    for (const role of ['administrador','administrador financiero']) {
      const receiver=await makeReceiver(true);
      let response=await http('PATCH','receptores-dispersion/'+receiver.id,role,{nombre_externo:'Corregido-'+role});
      assert.equal(response.status,200,JSON.stringify(response.body)); assert.equal(response.body.id,receiver.id);
      assert.equal((await http('PATCH','receptores-dispersion/'+receiver.id,role,{nombre_externo:'Otro',usuario_id:users.asesor})).status,400);
      assert.equal((await http('DELETE','receptores-dispersion/'+receiver.id,role)).status,409);
      assert.equal((await http('PATCH','receptores-dispersion/'+receiver.id+'/reactivar',role)).status,409);
      assert.equal((await http('PATCH','receptores-dispersion/'+receiver.id+'/desactivar',role)).status,200);
      assert.equal((await http('PATCH','receptores-dispersion/'+receiver.id,role,{nombre_externo:'No editar inactivo'})).status,409);
      assert.equal((await http('PATCH','receptores-dispersion/'+receiver.id+'/reactivar',role)).status,200);
      assert.equal((await http('PATCH','receptores-dispersion/'+receiver.id+'/desactivar',role)).status,200);
      assert.equal((await http('DELETE','receptores-dispersion/'+receiver.id,role)).status,200);
      assert.equal((await http('DELETE','receptores-dispersion/'+receiver.id,role)).status,404);
      const audits=(await db.query('SELECT operacion,anterior,posterior,actor_id,motivo FROM historial_receptores_dispersion WHERE receptor_id=$1 ORDER BY fecha,id',[receiver.id])).rows;
      assert.equal(audits.length,3); assert.ok(audits.every(a=>a.actor_id===users[role] && a.motivo===null));
      const editAudit=audits.find(a=>a.operacion==='editar');
      assert.equal(editAudit.anterior.nombre_externo,receiver.nombre_externo);
      assert.equal(editAudit.posterior.nombre_externo,'Corregido-'+role);
      assert.ok(audits.some(a=>a.operacion==='eliminar' && a.posterior===null));
      assert.equal(await linked(receiver),undefined);
      ok('real authenticated PATCH/edit/reactivate/DELETE and surviving audit: '+role);
    }
    const forbidden=await makeReceiver(false);
    for (const [method,uri,body] of [['PATCH','receptores-dispersion/'+forbidden.id,{nombre_externo:'Imposible'}],['PATCH','receptores-dispersion/'+forbidden.id+'/reactivar'],['DELETE','receptores-dispersion/'+forbidden.id]]) {
      assert.equal((await http(method,uri,'asesor',body)).status,403);
    }
    ok('real advisor JWT denied by all three route guards');
    const edit=await makeReceiver(true); const duplicate=await makeReceiver(true);
    await rejected(service.editReceptor(edit.id,{nombre_externo:duplicate.nombre_externo},actor('administrador')),409);
    assert.equal((await linked(edit)).nombre_externo,edit.nombre_externo); ok('real unique index duplicate rolls back');
    await rejected(service.deleteReceptor(edit.id,actor('administrador')),409);
    await rejected(service.reactivateReceptor(edit.id,actor('administrador')),409);
    await rejected(service.editReceptor(forbidden.id,{nombre_externo:'x'},actor('administrador')),409);
    ok('active/inactive preconditions are enforced');

    for (const state of Object.keys(states)) {
      const receiver=await makeReceiver(false); const commission=await makeCommission(receiver,state);
      await rejected(service.deleteReceptor(receiver.id,actor('administrador')),409);
      const after=(await db.query('SELECT * FROM comisiones WHERE id=$1',[commission.id])).rows[0];
      assert.deepEqual(after,commission); assert.ok(await linked(receiver));
      if (!['Dispersada','Cancelada'].includes(state)) await rejected(service.reactivateReceptor(receiver.id,actor('administrador')),409);
      else { await service.reactivateReceptor(receiver.id,actor('administrador')); assert.deepEqual((await db.query('SELECT * FROM comisiones WHERE id=$1',[commission.id])).rows[0],commission); }
      ok('all-state deletion protection, reactivation policy and untouched snapshot: '+state);
    }
    const configReceiver=await makeReceiver(false);
    await db.query("INSERT INTO contrato_dispersion_detalle(contrato_id,concepto_id,tipo_calculo,valor,receptor_dispersion_id,activo) VALUES($1,$2,'porcentaje',5,$3,false)",[contractId,concept.Director,configReceiver.id]);
    await rejected(service.deleteReceptor(configReceiver.id,actor('administrador')),409);
    await service.reactivateReceptor(configReceiver.id,actor('administrador'));
    assert.equal((await db.query('SELECT activo FROM contrato_dispersion_detalle WHERE receptor_dispersion_id=$1',[configReceiver.id])).rows[0].activo,false);
    await rejected(service.editReceptor(configReceiver.id,{nombre_externo:'No cambia'},actor('administrador')),409);
    ok('inactive contractual reference blocks deletion/edit and remains inactive on reactivation');
    const hist=await makeReceiver(false);
    await db.query("INSERT INTO historial_configuracion_dispersion(contrato_id,cambiado_por,accion,configuracion_nueva) VALUES($1,$2,'actualizar',$3::jsonb)",[contractId,users.administrador,JSON.stringify([{receptor_dispersion_id:hist.id}])]);
    await rejected(service.deleteReceptor(hist.id,actor('administrador')),409); ok('JSON contractual history blocks deletion');
    const linkedReceiver=await makeReceiver(false,{concepto_id:concept.Asesor,usuario_id:users.asesor,nombre_externo:null});
    await db.query('UPDATE usuarios SET activo=false WHERE id=$1',[users.asesor]);
    await rejected(service.reactivateReceptor(linkedReceiver.id,actor('administrador')),409);
    await db.query('UPDATE usuarios SET activo=true WHERE id=$1',[users.asesor]);
    await service.reactivateReceptor(linkedReceiver.id,actor('administrador'));
    await rejected(service.editReceptor(linkedReceiver.id,{nombre_externo:'No sustituir'},actor('administrador')),409);
    assert.equal((await linked(linkedReceiver)).usuario_id,users.asesor); ok('linked user active check and identity preservation');
    const invalidConcept=await makeReceiver(false,{concepto_id:concept.Otro});
    await db.query('UPDATE conceptos_dispersion SET activo=false WHERE id=$1',[concept.Otro]);
    await rejected(service.reactivateReceptor(invalidConcept.id,actor('administrador')),409);
    await db.query('UPDATE conceptos_dispersion SET activo=true WHERE id=$1',[concept.Otro]); ok('inactive concept blocks reactivation');

    const cutState=(await db.query("INSERT INTO estados_corte(nombre) VALUES('Fixture') RETURNING id")).rows[0].id;
    const cut=(await db.query("INSERT INTO cortes_financieros(fecha_inicio,fecha_fin,estado_id,creado_por) VALUES('2026-12-04T05:00:00Z','2026-12-11T04:59:59.999Z',$1,$2) RETURNING id",[cutState,users.administrador])).rows[0].id;
    const payrollState=(await db.query("INSERT INTO estados_prenomina(nombre) VALUES('Fixture') RETURNING id")).rows[0].id;
    const payroll=(await db.query('INSERT INTO prenomina(corte_id,estado_id,creado_por) VALUES($1,$2,$3) RETURNING id',[cut,payrollState,users.administrador])).rows[0].id;
    const payrollReceiver=await makeReceiver(false);
    const detail=(await db.query("INSERT INTO detalle_prenomina(prenomina_id,receptor_dispersion_id,receptor_nombre_snapshot) VALUES($1,$2,'Snapshot prenómina') RETURNING *",[payroll,payrollReceiver.id])).rows[0];
    await rejected(service.deleteReceptor(payrollReceiver.id,actor('administrador')),409);
    assert.deepEqual((await db.query('SELECT * FROM detalle_prenomina WHERE id=$1',[detail.id])).rows[0],detail); ok('real payroll FK and snapshot remain unchanged');
    const transferReceiver=await makeReceiver(false);const transferred=await makeCommission(transferReceiver,'Dispersada');
    const transfer=(await db.query("INSERT INTO dispersiones_comision(comision_id,idempotency_key,referencia_transferencia,confirmado_por,comprobante_path,comprobante_sha256,comprobante_tamano_bytes) VALUES($1,$2,'SYNTHETIC-ONLY',$3,'synthetic/no-file.pdf',$4,1) RETURNING *",[transferred.id,randomUUID(),users.administrador,'a'.repeat(64)])).rows[0];
    await rejected(service.deleteReceptor(transferReceiver.id,actor('administrador')),409);
    assert.deepEqual((await db.query('SELECT * FROM dispersiones_comision WHERE id=$1',[transfer.id])).rows[0],transfer); ok('transfer evidence metadata remains unchanged');

    const newFk=await makeReceiver(false);
    await db.query('CREATE TABLE fixture_receiver_reference(id uuid PRIMARY KEY, receptor_id uuid REFERENCES receptores_dispersion(id) ON DELETE NO ACTION)');
    await db.query('INSERT INTO fixture_receiver_reference VALUES($1,$2)',[randomUUID(),newFk.id]);
    await rejected(service.deleteReceptor(newFk.id,actor('administrador')),409);
    assert.ok(await linked(newFk));
    await db.query('DROP TABLE fixture_receiver_reference'); ok('additional unknown FK fails closed without detaching references');

    // Force the real audit INSERT to fail AFTER the mutation; all three operations roll back.
    await db.query("CREATE FUNCTION receiver_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$; CREATE TRIGGER receiver_audit_failure BEFORE INSERT ON historial_receptores_dispersion FOR EACH ROW EXECUTE FUNCTION receiver_audit_failure()");
    for (const op of ['editar','reactivar','eliminar']) {
      const receiver=await makeReceiver(op==='editar');
      const call=op==='editar' ? service.editReceptor(receiver.id,{nombre_externo:'Rollback'},actor('administrador')) : op==='reactivar' ? service.reactivateReceptor(receiver.id,actor('administrador')) : service.deleteReceptor(receiver.id,actor('administrador'));
      await assert.rejects(call); assert.deepEqual(await linked(receiver),receiver);
      assert.equal((await db.query('SELECT count(*)::int n FROM historial_receptores_dispersion WHERE receptor_id=$1',[receiver.id])).rows[0].n,0);
      ok('real rollback after audit failure: '+op);
    }
    await db.query('DROP TRIGGER receiver_audit_failure ON historial_receptores_dispersion; DROP FUNCTION receiver_audit_failure()');

    const double=await makeReceiver(false);
    const results=await Promise.allSettled([service.deleteReceptor(double.id,actor('administrador')),service.deleteReceptor(double.id,actor('administrador financiero'))]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(results.find(r=>r.status==='rejected').reason.getStatus(),404);
    assert.equal((await db.query('SELECT count(*)::int n FROM historial_receptores_dispersion WHERE receptor_id=$1',[double.id])).rows[0].n,1); ok('two concurrent deletes: one success, one 404, one persistent audit');
    const doubleReactivate=await makeReceiver(false);
    const reactivations=await Promise.allSettled([service.reactivateReceptor(doubleReactivate.id,actor('administrador')),service.reactivateReceptor(doubleReactivate.id,actor('administrador financiero'))]);
    assert.equal(reactivations.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(reactivations.find(r=>r.status==='rejected').reason.getStatus(),409); ok('two concurrent reactivations serialize on the same UUID');

    const competing=await makeReceiver(false); const connection=new Client({connectionString:target.toString()}); await connection.connect();
    try {
      await connection.query('BEGIN'); const commission=await makeCommission(competing,'Pendiente de dispersión',connection);
      const deletion=service.deleteReceptor(competing.id,actor('administrador')).then(()=>({status:200}),e=>({status:e.getStatus()}));
      await waiting('receptores_dispersion'); await connection.query('COMMIT');
      assert.equal((await deletion).status,409); assert.ok(await linked(competing));
      assert.deepEqual((await db.query('SELECT * FROM comisiones WHERE id=$1',[commission.id])).rows[0],commission);
      ok('concurrent commission insert wins: DELETE waits and then blocks, despite legacy SET NULL');
    } finally {await connection.query('ROLLBACK'); await connection.end();}

    const removed=await makeReceiver(false);
    let release, entered;
    const enteredPromise=new Promise(resolve=>entered=resolve); const releasePromise=new Promise(resolve=>release=resolve);
    const scheduledPrisma={ $transaction: fn=>prisma.$transaction(tx=>fn(new Proxy(tx,{get(obj,key){
      if(key==='$executeRaw') return async sql=>{if(sql.sql.includes('INSERT INTO public.historial_receptores_dispersion')){entered();await releasePromise;}return obj.$executeRaw(sql);};
      const value=obj[key];return typeof value==='function'?value.bind(obj):value;
    }})),{timeout:15000}) };
    const scheduledService=new ComisionesService(scheduledPrisma,{}, {getOrThrow:()=>10});
    const deletion=scheduledService.deleteReceptor(removed.id,actor('administrador'));
    await enteredPromise;
    const insertConnection=new Client({connectionString:target.toString()});await insertConnection.connect();
    try {
      await insertConnection.query('BEGIN');
      const insertion=makeCommission(removed,'Pendiente de dispersión',insertConnection).then(()=>({code:'success'}),error=>({code:error.code}));
      await waiting('INSERT INTO comisiones'); release(); await deletion;
      assert.equal((await insertion).code,'23503'); await insertConnection.query('ROLLBACK');
      assert.equal(await linked(removed),undefined);
      assert.equal((await db.query('SELECT count(*)::int n FROM comisiones WHERE receptor_dispersion_id=$1',[removed.id])).rows[0].n,0);
      assert.equal((await db.query('SELECT count(*)::int n FROM historial_receptores_dispersion WHERE receptor_id=$1',[removed.id])).rows[0].n,1);
      ok('DELETE wins: concurrent FK insert is rejected; no detached commission is created');
    } finally {release();await insertConnection.query('ROLLBACK');await insertConnection.end();}
    console.log('POSTGRESQL REAL:',checks,'checks; schema-only copy, synthetic isolated data, Test unchanged by this script.');
  } catch(error) {
    console.error('ISOLATED TEST FAILURE:',error.message);
    throw error;
  } finally {
    if(app) await app.close(); if(prisma) await prisma.$disconnect(); if(db) await db.end();
    await Promise.allSettled(pools.map(pool => pool.end()));
    try { if(cleanupCreated) await admin.query('DROP DATABASE "'+name+'"'); }
    finally { await admin.end(); }
    console.log('Isolated database cleanup completed.');
  }
})().catch(error=>{console.error(error.stack || error.message);process.exitCode=1;});
