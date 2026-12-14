/** Automated PostgreSQL/HTTP regression for Contratos, Pagos y Evidencias. No migrations.
 * Test is only read by pg_dump --schema-only; all fixtures use a separate disposable database.
 * H3GA_PARTE3_BUILD_DIR points to compiled NestJS.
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
const name = 'h3ga_pagos_p3_' + randomBytes(8).toString('hex');
assert.match(name, /^h3ga_pagos_p3_[a-f0-9]{16}$/);
assert.equal(source.hostname, 'localhost'); assert.equal(source.port, '5433');
assert.equal(source.pathname, '/h3ga_finanzas_test');
const target = new URL(source); target.pathname = '/' + name; target.searchParams.delete('options');
const maintenance = new URL(source); maintenance.pathname = '/postgres'; maintenance.searchParams.delete('options');
const build = path.resolve(process.env.H3GA_PARTE3_BUILD_DIR || 'dist');
const pgDump = process.env.H3GA_PG_DUMP || 'D:/Program Files/PostgreSQL/18/bin/pg_dump.exe';
const admin = new Client({ connectionString: maintenance.toString() });
let db, app, cleanupCreated = false;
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
    await db.query("INSERT INTO estados_comisiones(nombre) VALUES ('Pendiente de dispersión')");
    const contractState=(await db.query("INSERT INTO estados_contratos(nombre,orden) VALUES('Activo',1) RETURNING id")).rows[0].id;
    const serviceId=(await db.query("INSERT INTO servicios(nombre,codigo_folio) VALUES('Servicio sintético','M40') RETURNING id")).rows[0].id;
    const clientId=(await db.query("INSERT INTO clientes(nombre,apellido_paterno) VALUES('Cliente','Sintético') RETURNING id")).rows[0].id;
    const contractId=(await db.query("INSERT INTO contratos(cliente_id,servicio_id,asesor_id,folio,fecha_contrato,estado_contrato_id) VALUES($1,$2,$3,'FIXTURE-P3',DATE '2026-12-13',$4) RETURNING id",[clientId,serviceId,users.asesor,contractState])).rows[0].id;
    await db.query("INSERT INTO estados_pago(nombre,orden) VALUES('Validado',1)");
    process.env.DATABASE_URL=target.toString();
    const storageRoot=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'h3ga-p3-storage-'));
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
    const base=await app.getUrl();

    const http=async (method,uri,role='administrador',body)=>{
      const multipart=body instanceof FormData;
      const res=await fetch(base+'/api/finanzas/'+uri,{method,
        headers:{...(role?{Authorization:'Bearer '+tokens[role]}:{}),...(body&&!multipart?{'Content-Type':'application/json'}:{})},
        body:multipart?body:body===undefined?undefined:JSON.stringify(body)});
      return {status:res.status,body:res.headers.get('content-type')?.includes('application/json')?await res.json():Buffer.from(await res.arrayBuffer())};
    };

    const adminRole='administrador', financeRole='administrador financiero';
    const { StorageService } = require(path.join(build, 'finanzas/evidencias/storage/storage.service.js'));
    const storage = app.get(StorageService);
    const saveObject=storage.save.bind(storage);
    const finalState=await db.query("INSERT INTO estados_contratos(nombre,orden) VALUES ('Finalizado',2),('Cancelado',3) RETURNING id,nombre");
    const statesContract=Object.fromEntries(finalState.rows.map(s=>[s.nombre,s.id]));
    for (const label of ['Pendiente','Cubierto','Vencido','Cancelado']) await db.query("INSERT INTO estados_pago_programado(nombre) VALUES ($1) ON CONFLICT DO NOTHING",[label]);
    for (const label of ['Pendiente de revisión financiera','Pendiente de autorización','Rechazado']) await db.query("INSERT INTO estados_pago(nombre,orden) VALUES($1, 1)",[label]);
    await db.query("INSERT INTO tipos_evidencia_pago(nombre) VALUES('Comprobante bancario')");
    const method=(await db.query("INSERT INTO formas_pago(nombre) VALUES('Transferencia') RETURNING id")).rows[0].id;
    const dtoSchedule={contrato_id:contractId, numero_pago:1, fecha_esperada:'2026-11-01',fecha_vencimiento:'2026-11-02',monto_esperado:'100.00'};
    const historical=await http('POST','pagos-programados',adminRole,dtoSchedule);
    assert.equal(historical.status,201,JSON.stringify(historical.body));
    const paymentDto={contrato_id:contractId,pago_programado_id:historical.body.id,forma_pago_id:method,monto:'65.00',fecha_pago:'2026-12-13T16:00:00Z'};
    const attachment=(suffix='a')=>{
      const form=new FormData();
      form.append('file',new Blob(['%PDF-1.4\nSynthetic payment '+suffix+'\n%%EOF'],{type:'application/pdf'}),suffix+'.pdf');
      return form;
    };
    const paymentCount=async ()=>(await db.query('SELECT count(*)::int total FROM pagos WHERE contrato_id=$1',[contractId])).rows[0].total;
    const evidenceCount=async id=>(await db.query('SELECT count(*)::int total FROM evidencias_pago WHERE pago_id=$1',[id])).rows[0].total;
    const scheduleCount=async id=>(await db.query('SELECT count(*)::int total FROM pagos_programados WHERE contrato_id=$1',[id])).rows[0].total;
    const scheduleFor=async (id,number=2)=>http('POST','pagos-programados',financeRole,{...dtoSchedule,contrato_id:id,numero_pago:number,fecha_esperada:'2026-11-03'});
    await db.query('UPDATE contratos SET estado_contrato_id=$2 WHERE id=$1',[contractId,statesContract.Cancelado]);
    if (process.env.H3GA_P3_BASELINE==='1') {
      assert.equal((await scheduleFor(contractId)).status,201);
      ok('baseline: Cancelado admits a new obligation');
      const prior=await http('POST','pagos',adminRole,paymentDto);
      assert.equal(prior.status,201,JSON.stringify(prior.body));
      storage.save=async()=>{throw Error('synthetic storage outage');};
      assert.equal((await http('POST','pagos/'+prior.body.id+'/evidencias',adminRole,attachment())).status,500);
      storage.save=saveObject;
      assert.equal((await http('POST','pagos',adminRole,paymentDto)).status,201);
      assert.equal(await paymentCount(),2);
      for(let i=0;i<2;i++) assert.equal((await http('POST','pagos/'+prior.body.id+'/evidencias',adminRole,attachment())).status,201);
      assert.equal(await evidenceCount(prior.body.id),2);
      ok('baseline: same alta after a committed request and failed storage creates a second payment; identical uploads create two rows');
      return;
    }
    for (const state of Object.values(statesContract)) {
      await db.query('UPDATE contratos SET estado_contrato_id=$2 WHERE id=$1',[contractId,state]);
      assert.equal((await scheduleFor(contractId)).status,409);
    }
    assert.equal(await scheduleCount(contractId),1);
    ok('Finalizado and Cancelado reject new obligations; historical obligation survives');
    const payload={...paymentDto,solicitud_id:randomUUID()};
    const [registered,same]=await Promise.all([
      http('POST','pagos',adminRole,payload),http('POST','pagos',adminRole,payload),
    ]);
    assert.equal(registered.status,201,JSON.stringify(registered.body));
    assert.equal(same.status,201,JSON.stringify(same.body));
    const id=registered.body.id;
    assert.equal(id,payload.solicitud_id);
    assert.equal(same.body.id,id);
    assert.equal(await paymentCount(),1);
    assert.equal((await http('POST','pagos',adminRole,{...payload,monto:'66'})).status,409);
    assert.equal((await http('POST','pagos',financeRole,payload)).status,409);
    const stateUrl='pagos/'+id+'/estado';
    assert.equal((await http('PATCH',stateUrl,adminRole,{accion:'validar'})).status,400);
    storage.save=async()=>{throw Error('synthetic storage outage');};
    assert.equal((await http('POST','pagos/'+id+'/evidencias',adminRole,attachment())).status,500);
    storage.save=saveObject;
    const first=await http('POST','pagos/'+id+'/evidencias',adminRole,attachment());
    assert.equal(first.status,201,JSON.stringify(first.body));
    storage.save=async()=>{throw Error('synthetic second upload outage');};
    assert.equal((await http('POST','pagos/'+id+'/evidencias',adminRole,attachment('b'))).status,500);
    storage.save=saveObject;
    const queued=await Promise.all(['b','b'].map(s=>http('POST','pagos/'+id+'/evidencias',adminRole,attachment(s))));
    assert.ok(queued.every(r=>r.status===201));
    assert.equal(queued[0].body.id,queued[1].body.id);
    assert.equal(await evidenceCount(id),2);
    assert.equal((await http('POST','pagos',adminRole,payload)).body.id,id);
    assert.equal(await paymentCount(),1);
    assert.equal((await http('GET','evidencias/'+first.body.id+'/descargar')).status,200);
    assert.equal((await http('GET','pagos/'+id+'/evidencias',null)).status,401);
    ok('HTTP replay, evidence failures of first and second file, concurrent attachment retry and private download');
    const obligation=()=>http('GET','pagos-programados/'+historical.body.id);
    const before=await obligation();
    assert.equal(Number(before.body.saldo_pendiente_confirmado),100);
    assert.equal((await http('PATCH',stateUrl,'asesor',{accion:'validar'})).status,403);
    assert.equal((await http('PATCH',stateUrl,financeRole,{accion:'enviar_a_autorizacion'})).status,200);
    assert.equal(Number((await obligation()).body.saldo_pendiente_confirmado),100);
    const imss=(await db.query("INSERT INTO conceptos_dispersion(nombre,tipo_destino) VALUES ('IMSS','externo') RETURNING id")).rows[0].id;
    await db.query("INSERT INTO conceptos_dispersion(nombre,tipo_destino,es_remanente) VALUES ('Empresa','empresa',true)");
    await db.query("INSERT INTO contrato_dispersion_detalle(contrato_id,concepto_id,tipo_calculo,valor) VALUES ($1,$2,'porcentaje',25)",[contractId,imss]);
    const valid=await http('PATCH',stateUrl,adminRole,{accion:'validar'});
    assert.equal(valid.status,200,JSON.stringify(valid.body));
    assert.equal(Number((await obligation()).body.saldo_pendiente_confirmado),35);
    assert.equal((await http('POST','pagos/'+id+'/evidencias',adminRole,attachment('new'))).status,409);
    assert.equal(await scheduleCount(contractId),1);
    const split=(await db.query('SELECT monto_comision::text FROM comisiones WHERE pago_id=$1 ORDER BY monto_comision',[id])).rows.map(r=>r.monto_comision);
    assert.deepEqual(split,['16.25','48.75']);
    const over=await http('POST','pagos',financeRole,{...paymentDto,monto:'40',solicitud_id:randomUUID()});
    assert.equal(over.status,201,JSON.stringify(over.body));
    assert.equal((await http('POST','pagos/'+over.body.id+'/evidencias',financeRole,attachment())).status,201);
    assert.equal((await http('PATCH','pagos/'+over.body.id+'/estado',adminRole,{accion:'validar'})).status,409);
    assert.equal(Number((await obligation()).body.saldo_pendiente_confirmado),35);
    ok('historical abono in Cancelado stays traceable and only Validado changes balance');
    const createClient=async ({paused=false,advisor=users.asesor}={})=>(await db.query("INSERT INTO clientes(nombre,apellido_paterno,asesor_id,pausado) VALUES('Cliente','Synthetic',$1,$2) RETURNING id",[advisor,paused])).rows[0].id;
    await db.query("INSERT INTO folios_contrato_contadores(servicio_id,anio,ultimo) VALUES ($1,EXTRACT(YEAR FROM clock_timestamp() AT TIME ZONE 'America/Cancun')::int,1)",[serviceId]);
    const m10=(await db.query("INSERT INTO servicios(nombre,codigo_folio) VALUES('Synthetic M10','M10') RETURNING id")).rows[0].id;
    const draft=(cid,sid=serviceId)=>({cliente_id:cid,servicio_id:sid,fecha_contrato:'2026-12-13',plazo_indefinido:true});
    const create=(dto,role=adminRole)=>http('POST','contratos',role,role==='asesor'?dto:{...dto,asesor_id:users.asesor});
    for(const [roles,sids] of [[[adminRole,adminRole],[serviceId,serviceId]],[[adminRole,financeRole],[m10,serviceId]]]) {
      const cid=await createClient();
      await db.query('BEGIN');
      let requests;
      try {
        await db.query('SELECT id FROM clientes WHERE id=$1 FOR UPDATE',[cid]);
        requests=Promise.all(roles.map((role,index)=>create(draft(cid,sids[index]),role)));
        let waiting=0;
        for(let check=0;check<50&&waiting<2;check++) {
          const rows=await admin.query(
            "SELECT count(*)::int n FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%FOR UPDATE%'",
            [name],
          );
          waiting=rows.rows[0].n;
          if(waiting<2) await new Promise(resolve=>setTimeout(resolve,40));
        }
        assert.equal(waiting,2,'both HTTP transactions must be waiting on the customer lock');
      } finally {
        await db.query('ROLLBACK');
      }
      const pair=await requests;
      assert.deepEqual(pair.map(r=>r.status).sort(),[201,409],JSON.stringify(pair));
      assert.match(pair.find(r=>r.status===409).body.message,/contrato activo/i);
      const count=(await db.query('SELECT count(*)::int n FROM contratos WHERE cliente_id=$1',[cid])).rows[0].n;
      assert.equal(count,1);
      assert.ok(pair.find(r=>r.status===201).body.folio);
    }
    assert.equal((await create(draft(await createClient({paused:true})))).status,409);
    const stranger=await createClient({advisor:null});
    assert.equal((await create(draft(stranger),'asesor')).status,404);
    assert.equal((await create(draft(clientId))).status,409);
    ok('API concurrent contract creation, across roles/modalities, existing debt, paused client and portfolio');
    const rollbackClient=await createClient();
    const ownedCount=async cid=>(await db.query('SELECT count(*)::int n FROM contratos WHERE cliente_id=$1',[cid])).rows[0].n;
    const counter=async ()=>(await db.query('SELECT servicio_id,ultimo FROM folios_contrato_contadores ORDER BY servicio_id')).rows;
    const counterBefore=await counter();
    await db.query("CREATE FUNCTION p3_fail_contract() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic p3 insert failure'; END $$; CREATE TRIGGER p3_fail_contract BEFORE INSERT ON contratos FOR EACH ROW EXECUTE FUNCTION p3_fail_contract()");
    const rejected=await create(draft(rollbackClient));
    assert.equal(rejected.status,500);
    assert.equal(await ownedCount(rollbackClient),0);
    assert.deepEqual(await counter(),counterBefore);
    await db.query('DROP TRIGGER p3_fail_contract ON contratos; DROP FUNCTION p3_fail_contract()');
    assert.equal((await create(draft(rollbackClient))).status,201);
    const duplicate=(await db.query('SELECT folio FROM contratos GROUP BY folio HAVING count(*)>1')).rows;
    assert.equal(duplicate.length,0);
    ok('forced database failure rolls back contract and automatic folio allocation');
    // Schema-only snapshots exclude this Prisma table. The disposable fixture
    // declares only the one marker that ContractStateAudit reads.
    await db.query("CREATE TABLE _prisma_migrations (migration_name text, finished_at timestamptz, rolled_back_at timestamptz)");
    await db.query("INSERT INTO _prisma_migrations VALUES ('20261209180000_historial_estados_contrato',now(),null)");
    const racingClient=await createClient();
    const opened=await create(draft(racingClient));
    assert.equal(opened.status,201,JSON.stringify(opened.body));
    const closing=(id)=>http('PATCH','contratos/'+id+'/estado',adminRole,{estado:'Finalizado',solicitud_id:randomUUID()});
    const race=await Promise.all([closing(opened.body.id),scheduleFor(opened.body.id)]);
    assert.equal(race.filter(r=>r.status<300).length,1,JSON.stringify(race));
    assert.equal(race.filter(r=>r.status===409).length,1,JSON.stringify(race));
    ok('close vs schedule creation allows exactly the compatible result');
    const consecutive=await createClient();
    const firstContract=await create(draft(consecutive));
    assert.equal(firstContract.status,201);
    const transitions=await Promise.all([
      closing(firstContract.body.id),
      create(draft(consecutive,m10),financeRole),
    ]);
    assert.equal(transitions[0].status,200,JSON.stringify(transitions));
    assert.ok([201,409].includes(transitions[1].status),JSON.stringify(transitions));
    if (transitions[1].status===409) {
      assert.equal((await create(draft(consecutive,m10),financeRole)).status,201);
    }
    const contracts=(await db.query("select e.nombre from contratos c join estados_contratos e on e.id=c.estado_contrato_id where c.cliente_id=$1 order by e.nombre",[consecutive])).rows;
    assert.deepEqual(contracts.map(c=>c.nombre),['Activo','Finalizado']);
    const owned=await createClient();
    const secondAdvisor=(await db.query("INSERT INTO usuarios(rol_id,nombre,apellido_paterno,correo_electronico) VALUES($1,'Second','Synthetic','second@example.invalid') RETURNING id",[roles.asesor])).rows[0].id;
    tokens['second-advisor']=jwt.sign({sub:secondAdvisor},{expiresIn:'15m'});
    const restricted=await Promise.all([
      create(draft(stranger),'asesor'),
      http('POST','contratos','second-advisor',draft(owned)),
    ]);
    assert.deepEqual(restricted.map(r=>r.status),[404,404]);
    assert.equal(await ownedCount(owned),0);
    assert.equal((await http('PATCH','../clientes/'+clientId,financeRole,{asesor_id:secondAdvisor})).status,409);
    ok('new contract vs transition, two advisors outside their portfolio, and reassignment blocked after any contract');
    const lost={...paymentDto, monto:'20', solicitud_id:randomUUID()};
    const proxy=require('node:http').createServer(async (_req,res)=>{
      try {
        const posted=await http('POST','pagos',adminRole,lost);
        assert.equal(posted.status,201,JSON.stringify(posted.body));
        res.destroy();
      } catch(error) {
        res.writeHead(500); res.end(String(error));
      }
    });
    await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
    try {
      await assert.rejects(fetch('http://127.0.0.1:'+proxy.address().port,{method:'POST'}));
      const result=await http('POST','pagos',adminRole,lost);
      assert.equal(result.status,201,JSON.stringify(result.body));
      assert.equal(result.body.id,lost.solicitud_id);
      const initialEvents=(await db.query('SELECT count(*)::int n FROM historial_estados_pago WHERE pago_id=$1',[lost.solicitud_id])).rows[0].n;
      assert.equal(initialEvents,1);
    } finally {
      await new Promise(resolve=>proxy.close(resolve));
    }
    ok('client disconnect after real HTTP commit recovers the same payment and one audit event');
    console.log('POSTGRESQL REAL PARTE 3:',checks,'grupos');

  } finally {
    if(app) await app.close();
    if(db) await db.end();
    await Promise.allSettled(pools.map(pool=>pool.end()));
    try{if(cleanupCreated)await admin.query('DROP DATABASE "'+name+'"');}
    finally{await admin.end();}
    console.log('Isolated database cleanup completed.');
  }
})().catch(error=>{console.error(error.stack||error.message);process.exitCode=1;});
