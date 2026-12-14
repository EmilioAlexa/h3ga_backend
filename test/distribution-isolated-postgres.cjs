/** Automated PostgreSQL/HTTP regression for Comisiones. No migrations.
 * Test is only read by pg_dump --schema-only; all fixtures use a separate disposable database.
 * H3GA_DISTRIBUTION_BUILD_DIR points to compiled NestJS.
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
const name = 'h3ga_distribution_p2_' + randomBytes(8).toString('hex');
assert.match(name, /^h3ga_distribution_p2_[a-f0-9]{16}$/);
assert.equal(source.hostname, 'localhost'); assert.equal(source.port, '5433');
assert.equal(source.pathname, '/h3ga_finanzas_test');
const target = new URL(source); target.pathname = '/' + name; target.searchParams.delete('options');
const maintenance = new URL(source); maintenance.pathname = '/postgres'; maintenance.searchParams.delete('options');
const build = path.resolve(process.env.H3GA_DISTRIBUTION_BUILD_DIR || 'dist');
const pgDump = process.env.H3GA_PG_DUMP || 'D:/Program Files/PostgreSQL/18/bin/pg_dump.exe';
const admin = new Client({ connectionString: maintenance.toString() });
let db, prisma, app, readApp, cleanupCreated = false;
let checks = 0;
const ok = label => { checks++; console.log('PASS', label); };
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
    // Restore schema-only as an empty fixture. No migrations or Test writes.
    await db.query(schema);
    await db.query('SET search_path=public');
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
    const contractId=(await db.query("INSERT INTO contratos(cliente_id,servicio_id,asesor_id,folio,fecha_contrato,estado_contrato_id) VALUES($1,$2,$3,'FIXTURE-P2',DATE '2026-12-13',$4) RETURNING id",[clientId,serviceId,users.asesor,contractState])).rows[0].id;
    const validatedId=(await db.query("INSERT INTO estados_pago(nombre,orden) VALUES('Validado',1) RETURNING id")).rows[0].id;
    const receiverId=(await db.query('INSERT INTO receptores_dispersion(concepto_id,usuario_id) VALUES($1,$2) RETURNING id',[concept.Asesor,users.asesor])).rows[0].id;
    const makePayment=async ({valid=true,lines=true}={})=>{
      const payment=(await db.query('INSERT INTO pagos(contrato_id,monto,estado_pago_id) VALUES($1,100,$2) RETURNING id',[contractId,valid?validatedId:null])).rows[0].id;
      const commissions=[];
      if(lines) for(const [conceptId,amount,receptor] of [[concept.Asesor,'12.50',receiverId],[concept.Director,'87.50',null]]) {
        commissions.push((await db.query("INSERT INTO comisiones(pago_id,monto_base,monto_comision,estado_id,concepto_id,tipo_calculo,valor_aplicado,receptor_dispersion_id,receptor_nombre_snapshot) VALUES($1,100,$2,$3,$4,'porcentaje',$2,$5,'Synthetic snapshot') RETURNING id",[payment,amount,states['Pendiente de dispersión'],conceptId,receptor])).rows[0].id);
      }
      return {payment,commissions};
    };
    process.env.DATABASE_URL=target.toString();
    const storageRoot=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'h3ga-p2-storage-'));
    process.env.LOCAL_STORAGE_PATH=storageRoot;
    process.env.CONTRACT_LOCAL_STORAGE_PATH=path.join(storageRoot,'contracts');
    process.env.CONTRACT_STORAGE_PROVIDER='local';
    process.env.DOCUMENT_STORAGE_PROVIDER='local';
    process.env.MAX_FILE_SIZE_MB='1';
    process.env.THROTTLE_GENERAL_LIMIT='500';
    if(!fs.existsSync(path.join(build,'node_modules'))) fs.symlinkSync(path.join(process.cwd(),'node_modules'),path.join(build,'node_modules'),'junction');
    require('reflect-metadata');
    const {NestFactory}=require('@nestjs/core');
    const {ValidationPipe}=require('@nestjs/common');
    const {AppModule}=require(path.join(build,'app.module.js'));
    const {PrismaService}=require(path.join(build,'database/prisma.service.js'));
    const {ComisionesService}=require(path.join(build,'finanzas/comisiones/comisiones.service.js'));
    const {JwtService}=require('@nestjs/jwt');
    const jwt=new JwtService({secret:process.env.JWT_SECRET});
    const tokens=Object.fromEntries(Object.entries(users).map(([role,id])=>[role,jwt.sign({sub:id},{expiresIn:'15m'})]));
    async function startApp(){
      const instance=await NestFactory.create(AppModule,{logger:false});
      instance.setGlobalPrefix('api');
      instance.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
      await instance.listen(0,'127.0.0.1');
      return instance;
    }
    app=await startApp();
    prisma=app.get(PrismaService);
    const base=await app.getUrl();
    const adminRole='administrador', financeRole='administrador financiero';
    const http=async (method,uri,role=adminRole,body,origin=base)=>{
      const multipart=body instanceof FormData;
      const res=await fetch(origin+'/api/finanzas/'+uri,{method,
        headers:{...(role?{Authorization:'Bearer '+tokens[role]}:{}),...(body&&!multipart?{'Content-Type':'application/json'}:{})},
        body:multipart?body:body===undefined?undefined:JSON.stringify(body)});
      const json=res.headers.get('content-type')?.includes('application/json');
      return {status:res.status,body:json?await res.json():Buffer.from(await res.arrayBuffer()), headers:res.headers};
    };
    const preview=(fixture,role,origin)=>http('GET','pagos/'+fixture.payment+'/distribucion/confirmacion',role,undefined,origin);
    const confirm=(fixture,ids,general,role=adminRole,key=randomUUID(),version)=>http('POST','pagos/'+fixture.payment+'/distribucion/confirmar',role,{comision_ids:ids,general,solicitud_id:key,version_distribucion:version});
    const syntheticPdf=Buffer.from('%PDF-1.4\nSynthetic evidence, no transaction\n%%EOF');
    const transfer=(commission,key,ref='SYNTHETIC',role=adminRole,bytes=syntheticPdf,mime='application/pdf',version)=>{
      const form=new FormData();
      form.append('idempotency_key',key);form.append('referencia_transferencia',ref);
      if(version)form.append('version_linea',version);
      if(bytes!==null) form.append('file',new Blob([bytes],{type:mime}),'fixture.pdf');
      return http('PUT','comisiones/'+commission+'/dispersar',role,form);
    };
    const auditCount=async f=>(await db.query('SELECT count(*)::int n FROM historial_estados_comisiones h JOIN comisiones c ON c.id=h.comision_id WHERE c.pago_id=$1',[f.payment])).rows[0].n;
    const finances=async f=>(await db.query('SELECT id,monto_base,monto_comision,valor_aplicado,receptor_dispersion_id,receptor_nombre_snapshot FROM comisiones WHERE pago_id=$1 ORDER BY id',[f.payment])).rows;
    const transfers=async f=>(await db.query('SELECT count(*)::int n FROM dispersiones_comision d JOIN comisiones c ON c.id=d.comision_id WHERE c.pago_id=$1',[f.payment])).rows[0].n;

    const initial=await makePayment(), before=await finances(initial);
    let result=await preview(initial,financeRole);
    assert.equal(result.status,200);assert.equal(result.body.conceptos.length,2);
    assert.equal(result.body.conceptos.find(r=>r.id===initial.commissions[0]).bloqueo_transferencia,null);
    assert.ok(result.body.conceptos.find(r=>r.id===initial.commissions[1]).bloqueo_transferencia);
    assert.equal(await auditCount(initial),0);assert.deepEqual(await finances(initial),before);
    const readonly=new URL(target);readonly.searchParams.set('options','-c default_transaction_read_only=on');
    process.env.DATABASE_URL=readonly.toString();
    readApp=await startApp();
    assert.equal((await readApp.get(PrismaService).$queryRawUnsafe("SELECT current_setting('transaction_read_only') AS value"))[0].value,'on');
    const ro=await preview(initial,financeRole,await readApp.getUrl());
    assert.equal(ro.status,200);assert.deepEqual(ro.body,result.body);
    assert.equal((await preview({...initial,payment:randomUUID()},adminRole,await readApp.getUrl())).status,404);
    assert.equal((await preview(initial,'asesor',await readApp.getUrl())).status,403);
    assert.equal((await preview(initial,null,await readApp.getUrl())).status,401);
    assert.deepEqual((await preview(await makePayment({lines:false}),adminRole,await readApp.getUrl())).body.conceptos,[]);
    const unvalidated=await makePayment({valid:false});
    assert.ok((await preview(unvalidated,adminRole,await readApp.getUrl())).body.conceptos.every(r=>r.bloqueo==='Pago no validado'));
    process.env.DATABASE_URL=target.toString();
    ok('HTTP GET normal/read-only: exact Decimal, zero writes, 401/403/404, empty/blocked cases');

    const key=randomUUID();
    assert.equal((await confirm(initial,[initial.commissions[0]],false,financeRole,key)).status,201);
    result=await preview(initial,financeRole);
    assert.equal(result.body.conceptos.find(r=>r.id===initial.commissions[0]).confirmacion_solicitud_id,key);
    assert.equal((await confirm(initial,initial.commissions,true)).status,409);
    assert.equal((await confirm(initial,[initial.commissions[1]],true)).status,201);
    assert.equal((await preview(initial)).body.conceptos.filter(r=>r.bloqueo==='Ya dispersada').length,2);
    assert.equal(await auditCount(initial),2);assert.equal(await transfers(initial),0);
    assert.deepEqual(await finances(initial),before);
    assert.equal((await confirm(initial,[initial.commissions[0]],false,'asesor')).status,403);
    assert.equal((await confirm(initial,[],true)).status,400);
    ok('individual/general, stale selection, recognized lost response and no bank record or money changes');

    for(const general of [false,true]){
      const fixture=await makePayment(), original=await finances(fixture);
      const results=await Promise.all([
        confirm(fixture,[fixture.commissions[0]],false),
        confirm(fixture,general?fixture.commissions:[fixture.commissions[0]],general,financeRole),
      ]);
      assert.deepEqual(results.map(x=>x.status).sort(),[201,409]);
      assert.equal(await auditCount(fixture),results[1].status===201&&general?2:1);
      assert.deepEqual(await finances(fixture),original);
    }
    ok('concurrent individual/individual and individual/general: one winner and no doubled audits');

    const blocked=await makePayment();
    const cutState=(await db.query("INSERT INTO estados_corte(nombre) VALUES('Fixture') RETURNING id")).rows[0].id;
    const cut=(await db.query("INSERT INTO cortes_financieros(fecha_inicio,fecha_fin,estado_id,creado_por) VALUES('2026-12-04T05:00:00Z','2026-12-11T04:59:59.999Z',$1,$2) RETURNING id",[cutState,users.administrador])).rows[0].id;
    await db.query('INSERT INTO cortes_pagos_reservados(pago_id,corte_id) VALUES($1,$2)',[blocked.payment,cut]);
    assert.ok((await preview(blocked)).body.conceptos.every(r=>r.bloqueo==='Pago reservado en un corte'));
    assert.equal((await confirm(blocked,blocked.commissions,true)).status,409);
    assert.equal(await auditCount(blocked),0);
    ok('cut reservation blocks the whole administrative confirmation');
    const waitingPayment=await makePayment();
    const writer=new Client({connectionString:target.toString()});
    await writer.connect();
    try {
      await writer.query('BEGIN');
      await writer.query('INSERT INTO cortes_pagos_reservados(pago_id,corte_id) VALUES($1,$2)',[waitingPayment.payment,cut]);
      const confirmation=confirm(waitingPayment,waitingPayment.commissions,true);
      let blockedOnPayment=false;
      for(let i=0;i<100;i++){
        const locks=await db.query("SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%FROM%pagos%FOR UPDATE%'",[name]);
        if(locks.rowCount){blockedOnPayment=true;break;}
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      assert.ok(blockedOnPayment,'Expected the confirmation to wait for the new reservation');
      await writer.query('COMMIT');
      assert.equal((await confirmation).status,409);
      assert.equal(await auditCount(waitingPayment),0);
      ok('reservation committed during the payment lock wait blocks the subsequent confirmation');
    } finally {
      await writer.query('ROLLBACK');
      await writer.end();
    }


    const transferFixture=await makePayment(), id=transferFixture.commissions[0], idem=randomUUID();
    for (const [bytes,mime,status] of [[null,'application/pdf',400],[Buffer.alloc(0),'application/pdf',400],[Buffer.from('plain'),'text/plain',400],[Buffer.alloc(1024*1024+1),'application/pdf',413]]) {
      assert.equal((await transfer(id,randomUUID(),'SYNTHETIC',adminRole,bytes,mime)).status,status);
    }
    assert.equal((await transfer(id,randomUUID(),'SYNTHETIC','asesor')).status,403);
    assert.equal((await transfer(transferFixture.commissions[1],randomUUID())).status,409);
    await db.query('UPDATE receptores_dispersion SET activo=false WHERE id=$1',[receiverId]);
    assert.ok((await preview(transferFixture)).body.conceptos.find(r=>r.id===id).bloqueo_transferencia);
    assert.equal((await transfer(id,randomUUID())).status,409);
    await db.query('UPDATE receptores_dispersion SET activo=true WHERE id=$1',[receiverId]);
    assert.equal(await transfers(transferFixture),0);
    ok('transfer authorization, concept, inactive receiver, invalid/empty/oversized multipart');

    const identical=await Promise.all([transfer(id,idem),transfer(id,idem)]);
    assert.deepEqual(identical.map(x=>x.status),[200,200]);assert.equal(identical[0].body.id,identical[1].body.id);
    const receipt=identical[0].body;
    assert.equal((await transfer(id,idem)).body.id,receipt.id);
    assert.equal((await transfer(id,idem,'DIFFERENT')).status,409);
    assert.equal((await transfer(id,randomUUID())).status,409);
    assert.equal(await auditCount(transferFixture),1);assert.equal(await transfers(transferFixture),1);
    result=await preview(transferFixture);
    const metadata=result.body.conceptos.find(row=>row.id===id).transferencia;
    assert.equal(metadata.solicitud_id,idem);assert.equal(metadata.referencia,'SYNTHETIC');
    assert.equal(metadata.comprobante_path,undefined);
    const privateEndpoint='dispersiones-comision/'+receipt.id+'/comprobante';
    assert.equal((await http('GET',privateEndpoint,'asesor')).status,403);
    assert.equal((await http('GET',privateEndpoint,null)).status,401);
    assert.equal((await http('GET','dispersiones-comision/'+randomUUID()+'/comprobante')).status,404);
    const download=await http('GET',privateEndpoint,financeRole);
    assert.equal(download.status,200);assert.equal(download.headers.get('cache-control'),'private, no-store');
    assert.deepEqual(download.body,syntheticPdf);
    ok('same-key concurrency/replay, exact receipt, private metadata, authorized proof and lost-response reconciliation');

    const two=await makePayment();
    const competing=await Promise.all([transfer(two.commissions[0],randomUUID()),transfer(two.commissions[0],randomUUID(),'SYNTHETIC-2',financeRole)]);
    assert.deepEqual(competing.map(x=>x.status).sort(),[200,409]);
    assert.equal(await transfers(two),1);assert.equal(await auditCount(two),1);
    const mixed=await makePayment();
    const mixedResults=await Promise.all([transfer(mixed.commissions[0],randomUUID()),confirm(mixed,mixed.commissions,true,financeRole)]);
    assert.equal(mixedResults.filter(x=>x.status<300).length,1);
    assert.ok(mixedResults.some(x=>x.status===409));
    assert.equal(await transfers(mixed),mixedResults[0].status===200?1:0);
    assert.equal(await auditCount(mixed),mixedResults[0].status===200?1:2);
    ok('two independent transfer keys and administrative/transfer collision serialize without duplicates');

    await db.query("CREATE FUNCTION fixture_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$; CREATE TRIGGER fixture_audit_fail BEFORE INSERT ON historial_estados_comisiones FOR EACH ROW EXECUTE FUNCTION fixture_audit_fail()");
    const roll=await makePayment(), original=await finances(roll);
    const listFiles=()=>fs.readdirSync(storageRoot,{recursive:true}).sort();
    const files=listFiles();
    assert.equal((await confirm(roll,roll.commissions,true)).status,500);
    assert.equal((await transfer(roll.commissions[0],randomUUID())).status,500);
    assert.equal(await auditCount(roll),0);assert.equal(await transfers(roll),0);
    assert.deepEqual(await finances(roll),original);
    assert.ok((await preview(roll)).body.conceptos.every(row=>row.bloqueo===null));
    assert.deepEqual(listFiles(),files);
    await db.query('DROP TRIGGER fixture_audit_fail ON historial_estados_comisiones; DROP FUNCTION fixture_audit_fail()');
    const service=new ComisionesService(prisma,{save:async()=>{throw new Error('synthetic storage failure');}}, {getOrThrow:()=>1});
    await assert.rejects(service.disperse(roll.commissions[0],{idempotency_key:randomUUID(),referencia_transferencia:'SYNTHETIC'},
      {buffer:syntheticPdf,size:syntheticPdf.length,originalname:'test.pdf',mimetype:'application/pdf'},actor(adminRole)),/synthetic storage failure/);
    assert.equal(await transfers(roll),0);assert.equal(await auditCount(roll),0);
    ok('real rollback after audit failure and private file compensation; storage failure leaves commission unchanged');

    const proofRow=(await db.query('SELECT comprobante_path FROM dispersiones_comision WHERE id=$1',[receipt.id])).rows[0];
    const file=path.resolve(storageRoot,proofRow.comprobante_path);
    assert.ok(file.startsWith(storageRoot+path.sep));fs.unlinkSync(file);
    assert.equal((await http('GET',privateEndpoint)).status,404);
    ok('document row with missing storage object returns 404');
    const serialization=await makePayment();
    await db.query("CREATE FUNCTION fixture_serialization_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic serialization conflict' USING ERRCODE='40001'; END $$; CREATE TRIGGER fixture_serialization_fail BEFORE UPDATE ON comisiones FOR EACH ROW EXECUTE FUNCTION fixture_serialization_fail()");
    assert.equal((await confirm(serialization,serialization.commissions,true)).status,409);
    assert.equal((await transfer(serialization.commissions[0],randomUUID())).status,409);
    assert.equal(await auditCount(serialization),0);
    assert.equal(await transfers(serialization),0);
    ok('real PostgreSQL SQLSTATE 40001 maps to 409 and rolls back both paths');

    await db.query('DROP TRIGGER fixture_serialization_fail ON comisiones; DROP FUNCTION fixture_serialization_fail()');

    // Part 2.1 uses an APD contract, which does not require IMSS.
    await db.query("UPDATE servicios SET codigo_folio='APD' WHERE id=$1",[serviceId]);
    const company=(await db.query("INSERT INTO conceptos_dispersion(nombre,tipo_destino,es_remanente) VALUES('Empresa','empresa',true) RETURNING id")).rows[0].id;
    const manager=(await db.query("INSERT INTO conceptos_dispersion(nombre,tipo_destino) VALUES('Gerente','externo') RETURNING id")).rows[0].id;
    const makeManual=async label=>(await db.query('INSERT INTO receptores_dispersion(concepto_id,nombre_externo) VALUES($1,$2) RETURNING id',[concept.Director,label])).rows[0].id;
    const directorA=await makeManual('Synthetic Director A');
    const directorB=await makeManual('Synthetic Director B');
    const inactiveDirector=await makeManual('Synthetic inactive Director');
    await db.query('UPDATE receptores_dispersion SET activo=false WHERE id=$1',[inactiveDirector]);
    const configuration=(dir='68', mgr='10', recipient=directorA)=>[
      {concepto_id:concept.Director,valor:dir,receptor_dispersion_id:recipient},
      {concepto_id:manager,valor:mgr},
    ];
    const save=(fixture,lines,role=adminRole,key=randomUUID(),contract=contractId)=>
      http('PUT','contratos/'+contract+'/comisiones',role,{configuracion:lines,
        ...(fixture?{pago_id:fixture.payment,solicitud_id:key}:{})});
    const asRows=async f=>(await db.query("SELECT c.*,e.nombre AS estado FROM comisiones c JOIN estados_comisiones e ON e.id=c.estado_id WHERE c.pago_id=$1 ORDER BY c.concepto_id",[f.payment])).rows;
    const auditFor=async key=>(await db.query("SELECT * FROM historial_configuracion_dispersion WHERE configuracion_nueva ->> 'solicitud_id' = $1",[key])).rows;
    const makeCompanyPayment=async (valid=true,amount='3500.00')=>{
      const fixture=await makePayment({lines:false,valid});
      await db.query('UPDATE pagos SET monto=$1 WHERE id=$2',[amount,fixture.payment]);
      if(valid){
        const init=(await db.query("INSERT INTO comisiones(pago_id,monto_base,monto_comision,estado_id,concepto_id,tipo_calculo,valor_aplicado) VALUES($1,$2,$2,$3,$4,'porcentaje',100) RETURNING id",[fixture.payment,amount,states['Pendiente de dispersión'],company])).rows[0].id;
        fixture.commissions=[init];
        await db.query("INSERT INTO historial_estados_comisiones(comision_id,estado_nuevo_id,cambiado_por,comentario) VALUES($1,$2,$3,'Fixtures pending')",[init,states['Pendiente de dispersión'],users.administrador]);
      }
      return fixture;
    };
    const chosen=await makeCompanyPayment();
    const neighboring=await makeCompanyPayment();
    const neighboringBefore=await asRows(neighboring);
    const intent=randomUUID();
    const saved=await save(chosen,configuration(),financeRole,intent);
    assert.equal(saved.status,200,JSON.stringify(saved.body));
    assert.equal(saved.body.aplicacion_pago.estado,'actualizado');
    const first=await asRows(chosen);
    const byId=id=>first.find(line=>line.concepto_id===id);
    assert.equal(byId(concept.Director).monto_comision,'2380.00');
    assert.equal(byId(manager).monto_comision,'350.00');
    assert.equal(byId(company).monto_comision,'770.00');
    assert.equal(byId(company).id,chosen.commissions[0]);
    assert.ok(first.every(x=>x.monto_base==='3500.00'));
    assert.equal((await db.query('SELECT sum(monto_comision)::text total FROM comisiones WHERE pago_id=$1',[chosen.payment])).rows[0].total,'3500.00');
    assert.deepEqual(await asRows(neighboring),neighboringBefore);
    assert.deepEqual((await save(chosen,configuration(),financeRole,intent)).body,saved.body);
    assert.equal((await auditFor(intent)).length,1);
    assert.equal((await save(chosen,configuration('67'),financeRole,intent)).status,409);
    assert.equal((await save(chosen,configuration('68','10',inactiveDirector))).status,400);
    assert.equal((await save(chosen,configuration('100','10'))).status,400);
    assert.equal((await save(chosen,configuration(),'asesor')).status,403);
    assert.equal((await save({payment:randomUUID()},configuration())).status,404);
    assert.deepEqual(await asRows(chosen),first);
    ok('2.1 Empresa 100% splits into 2380/350/770; exact Decimal total, same Empresa UUID, only selected payment; roles and replay');

    const stalePreview=(await preview(chosen)).body;
    assert.ok(stalePreview.version_distribucion);
    const secondKey=randomUUID();
    assert.equal((await save(chosen,configuration('60','12',directorB),adminRole,secondKey)).body.aplicacion_pago.estado,'actualizado');
    assert.equal((await confirm(chosen,first.map(line=>line.id),true,adminRole,randomUUID(),stalePreview.version_distribucion)).status,409);
    const second=await asRows(chosen);
    const director=second.find(line=>line.concepto_id===concept.Director);
    assert.equal(director.id,byId(concept.Director).id);
    assert.equal(director.receptor_dispersion_id,directorB);
    assert.equal(director.receptor_nombre_snapshot,'Synthetic Director B');
    const noChange=await save(chosen,configuration('60','12',directorB));
    assert.equal(noChange.body.aplicacion_pago.estado,'sin_cambios');
    assert.deepEqual(await asRows(chosen),second);
    const removalKey=randomUUID();
    assert.equal((await save(chosen,[configuration('60','12',directorB)[0]],adminRole,removalKey)).body.aplicacion_pago.estado,'actualizado');
    const removedAudit=(await auditFor(removalKey))[0].configuracion_anterior.find(line=>line.concepto_id===manager);
    assert.equal(removedAudit.id,byId(manager).id);
    assert.ok(removedAudit.historial_estados_comisiones.length>=1);
    assert.ok((await asRows(chosen)).every(line=>line.concepto_id!==manager));
    ok('2.1 preserved UUID for percentage/receiver edits, no-op save, archived original row and pending events on removal');

    const partial=await makePayment();
    const all=await makePayment();
    const documented=await makePayment();
    assert.equal((await confirm(partial,[partial.commissions[0]],false)).status,201);
    assert.equal((await confirm(all,all.commissions,true)).status,201);
    assert.equal((await transfer(documented.commissions[0],randomUUID())).status,200);
    for(const held of [partial,all,documented,blocked]){
      const historical=await asRows(held);
      const countBefore=await auditCount(held);
      const outcome=(await save(held,configuration('68','10'))).body.aplicacion_pago;
      assert.equal(outcome.estado,'solo_futuros');assert.ok(outcome.motivo);
      assert.equal(await auditCount(held),countBefore);
      assert.deepEqual(await asRows(held),historical);
    }
    const unvalidatedOutcome=await save(unvalidated,configuration());
    assert.equal(unvalidatedOutcome.body.aplicacion_pago.estado,'solo_futuros');
    assert.equal((await asRows(unvalidated)).length,2);
    const payrollFixture=await makeCompanyPayment();
    const payrollState=(await db.query("INSERT INTO estados_prenomina(nombre) VALUES('Fixture P21') RETURNING id")).rows[0].id;
    const payroll=(await db.query('INSERT INTO prenomina(corte_id,estado_id,creado_por) VALUES($1,$2,$3) RETURNING id',[cut,payrollState,users.administrador])).rows[0].id;
    const detail=(await db.query('INSERT INTO detalle_prenomina(prenomina_id,receptor_dispersion_id) VALUES($1,$2) RETURNING id',[payroll,directorA])).rows[0].id;
    await db.query('UPDATE comisiones SET detalle_prenomina_id=$1 WHERE id=$2',[detail,payrollFixture.commissions[0]]);
    const payrollBefore=await asRows(payrollFixture);
    assert.match((await save(payrollFixture,configuration())).body.aplicacion_pago.motivo,/prenomina|prenómina/);
    assert.deepEqual(await asRows(payrollFixture),payrollBefore);
    const future=await makePayment({lines:false});
    const serviceForFuture=app.get(ComisionesService);
    await prisma.$transaction(tx=>serviceForFuture.generateForValidatedPayment(tx,future.payment,users.administrador));
    assert.deepEqual((await asRows(future)).map(line=>line.monto_comision).sort(),['10.00','22.00','68.00']);
    ok('2.1 future-only for partial/total dispersion, transfer, cut, payroll and non-validated; future uses saved configuration');

    const concurrent=await makeCompanyPayment();
    const concurrentResults=await Promise.all([
      save(concurrent,configuration('61','11'),adminRole),
      save(concurrent,configuration('64','13',directorB),financeRole),
    ]);
    assert.ok(concurrentResults.every(r=>r.status===200 && r.body.aplicacion_pago.estado==='actualizado'));
    const concurrentRows=await asRows(concurrent);
    const finalPercentages=concurrentRows.map(line=>line.valor_aplicado).sort().join('|');
    assert.ok(['11.00|28.00|61.00','13.00|23.00|64.00'].includes(finalPercentages));
    const transferRace=await makePayment();
    const transferBefore=(await preview(transferRace)).body.conceptos.find(line=>line.id===transferRace.commissions[0]);
    assert.equal((await save(transferRace,[{concepto_id:concept.Asesor,valor:'30',receptor_dispersion_id:receiverId}])).body.aplicacion_pago.estado,'actualizado');
    const transferAfter=(await preview(transferRace)).body.conceptos.find(line=>line.id===transferRace.commissions[0]);
    assert.equal(transferAfter.importe,'30.00');
    assert.equal((await transfer(transferRace.commissions[0],randomUUID(),'SYNTHETIC',adminRole,syntheticPdf,'application/pdf',transferBefore.version_linea)).status,409);
    assert.equal((await transfer(transferRace.commissions[0],randomUUID(),'SYNTHETIC',adminRole,syntheticPdf,'application/pdf',transferAfter.version_linea)).status,200);
    ok('2.1 changed amount with same UUID rejects stale administrative and transfer previews');
    const racing=await makeCompanyPayment();
    const [reconfigure,confirmation]=await Promise.all([
      save(racing,configuration('68','10'),financeRole),
      confirm(racing,racing.commissions,true),
    ]);
    assert.equal(reconfigure.status,200);
    if(confirmation.status===201) {
      assert.equal(reconfigure.body.aplicacion_pago.estado,'solo_futuros');
      assert.equal((await asRows(racing))[0].monto_comision,'3500.00');
    } else {
      assert.equal(confirmation.status,409);
      assert.equal(reconfigure.body.aplicacion_pago.estado,'actualizado');
    }
    ok('2.1 concurrent configuration saves serialize and confirmation cannot approve stale distribution');

    const rollbackFixture=await makeCompanyPayment();
    const rollbackBefore=await asRows(rollbackFixture);
    const beforeConfig=(await http('GET','contratos/'+contractId+'/comisiones')).body;
    const failedKey=randomUUID();
    await db.query("CREATE FUNCTION fixture_config_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.accion='reconfigurar_pago' THEN RAISE EXCEPTION 'synthetic config audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fixture_config_audit_fail BEFORE INSERT ON historial_configuracion_dispersion FOR EACH ROW EXECUTE FUNCTION fixture_config_audit_fail()");
    assert.equal((await save(rollbackFixture,configuration('70','10'),adminRole,failedKey)).status,500);
    assert.deepEqual(await asRows(rollbackFixture),rollbackBefore);
    assert.deepEqual((await http('GET','contratos/'+contractId+'/comisiones')).body,beforeConfig);
    assert.equal((await auditFor(failedKey)).length,0);
    assert.equal(await auditCount(rollbackFixture),1);
    ok('2.1 failed final audit rolls back both configuration and selected payment with all events intact');
    await db.query('DROP TRIGGER fixture_config_audit_fail ON historial_configuracion_dispersion; DROP FUNCTION fixture_config_audit_fail()');

    // Same M40R snapshot and already-saved configuration as the reported case, with synthetic IDs.
    await db.query("UPDATE servicios SET codigo_folio='M40R' WHERE id=$1",[serviceId]);
    const imssId=(await db.query("INSERT INTO conceptos_dispersion(nombre,tipo_destino) VALUES('IMSS','externo') RETURNING id")).rows[0].id;
    const oldDistribution=await makeCompanyPayment(true,'10000.00');
    await db.query("UPDATE comisiones SET monto_comision=7000,valor_aplicado=70 WHERE id=$1",[oldDistribution.commissions[0]]);
    for (const [conceptId, monto, porcentaje, assignedReceiver] of [
      [concept.Asesor, '500.00', '5.00', receiverId], [imssId, '2500.00', '25.00', null],
    ]) {
      await db.query("INSERT INTO comisiones(pago_id,monto_base,monto_comision,estado_id,concepto_id,tipo_calculo,valor_aplicado,receptor_dispersion_id) VALUES($1,10000,$2,$3,$4,'porcentaje',$5,$6)",
        [oldDistribution.payment,monto,states['Pendiente de dispersión'],conceptId,porcentaje,assignedReceiver]);
    }
    const putConfiguration = (lines, role=adminRole) =>
      http('PUT','contratos/'+contractId+'/comisiones',role,{configuracion:lines});
    const baseLines = [
      {concepto_id:concept.Asesor,valor:'20',receptor_dispersion_id:receiverId},
      {concepto_id:imssId,valor:'25'},
      {concepto_id:concept.Director,valor:'20'},
    ];
    const finalLines = [...baseLines,{concepto_id:manager,valor:'35'}];
    const unmodified=await asRows(oldDistribution);
    assert.equal((await putConfiguration(baseLines)).status,200);
    assert.equal((await putConfiguration([...baseLines,{concepto_id:manager,valor:'30'}],financeRole)).status,200);
    assert.equal((await putConfiguration(finalLines)).status,200);
    assert.equal((await putConfiguration(baseLines,financeRole)).status,200);
    assert.equal((await putConfiguration(finalLines)).status,200);
    assert.equal((await putConfiguration([...finalLines,finalLines[0]])).status,400);
    assert.deepEqual(await asRows(oldDistribution),unmodified);
    ok('2.2 add/edit/remove without pago_id; duplicate DTO rejected and historical payment unchanged');

    const key22=randomUUID();
    const reconcile=await save(oldDistribution,finalLines,financeRole,key22);
    assert.equal(reconcile.status,200);
    assert.equal(reconcile.body.aplicacion_pago.estado,'actualizado');
    const amounts=new Map((await asRows(oldDistribution)).map(line=>[line.concepto_id,line.monto_comision]));
    assert.deepEqual(amounts,new Map([
      [concept.Asesor,'2000.00'],[imssId,'2500.00'],[concept.Director,'2000.00'],[manager,'3500.00'],
    ]));
    assert.equal((await db.query('SELECT sum(monto_comision)::text total FROM comisiones WHERE pago_id=$1',[oldDistribution.payment])).rows[0].total,'10000.00');
    assert.deepEqual((await save(oldDistribution,finalLines,financeRole,key22)).body,reconcile.body);
    assert.equal((await auditFor(key22)).length,1);
    assert.equal((await save(oldDistribution,finalLines)).body.aplicacion_pago.estado,'sin_cambios');
    ok('2.2 identical M40R contract configuration reconciles only the pending stale payment, then is idempotent');
    console.log('POSTGRESQL REAL:',checks,'groups; synthetic data and local storage only.');
  } finally {
    if(readApp) await readApp.close();
    if(app) await app.close();
    if(db) await db.end();
    await Promise.allSettled(pools.map(pool=>pool.end()));
    try{if(cleanupCreated)await admin.query('DROP DATABASE "'+name+'"');}
    finally{await admin.end();}
    console.log('Isolated database cleanup completed.');
  }
})().catch(error=>{console.error(error.stack||error.message);process.exitCode=1;});
