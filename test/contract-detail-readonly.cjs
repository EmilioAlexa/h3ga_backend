// Real Test reads and GET-only HTTP integration. No synthetic fixtures or mutations.
require('reflect-metadata');
require('./test-environment.cjs');
const { Pool } = require('pg');
const { JwtService } = require('@nestjs/jwt');
const assert = require('node:assert/strict');
const { readFileSync, statSync } = require('node:fs');
const { resolve } = require('node:path');
const base = 'http://127.0.0.1:3000/api';
async function main() {
 const pool = new Pool({connectionString:process.env.DATABASE_URL,options:'-c default_transaction_read_only=on -c timezone=UTC'});
 const jwt = new JwtService({secret:process.env.JWT_SECRET});
 const report = {readOnly:true,checks:[],documentFiles:{available:0,missing:0},mutations:0};
 try {
  const identity = (await pool.query(`SELECT current_database() AS database,current_schema() AS schema,current_setting('transaction_read_only') AS readonly`)).rows[0];
  assert.equal(identity.database,'h3ga_finanzas_test');assert.equal(identity.schema,'public');assert.equal(identity.readonly,'on');
  const migrations = (await pool.query(`SELECT count(*)::int AS n FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)).rows[0].n;
  assert.equal(migrations,41);report.migrations=migrations;
  const backup = resolve(__dirname,'../docs/respaldos/h3ga_finanzas_test_antes_correcciones_2026-12-09T17-43-19-180Z.dump');
  assert.equal(readFileSync(backup).subarray(0,5).toString(),'PGDMP');
  report.backup={format:'PGDMP',bytes:statSync(backup).size,restoreTested:false};
  async function get(path, token, expected=200) {
   const res = await fetch(base+path,{headers:token?{Authorization:`Bearer ${token}`}:{},signal:AbortSignal.timeout(15000)});
   assert.equal(res.status,expected,`HTTP status ${path.replace(/[a-f0-9]{8}-[a-f0-9-]{27,}/g,'<uuid>')}`);
   return expected===200 ? res.json() : null;
  }
  async function collection(path,id,token) {
   const rows=[];let page=1;
   while(true) {
    const body=await get(`${path}?contrato_id=${id}&limit=100&page=${page}`,token);
    assert.ok(body.data.every(row=>row.contrato_id===id));rows.push(...body.data);
    if(page>=body.pagination.totalPages)return rows;page++;
   }
  }
  for(const role of ['administrador','administrador financiero','asesor']) {
   const user=(await pool.query(`SELECT u.id FROM public.usuarios u JOIN public.roles r ON r.id=u.rol_id WHERE u.activo=true AND r.nombre=$1 LIMIT 1`,[role])).rows[0];
   assert.ok(user);const token=jwt.sign({sub:user.id},{expiresIn:'5m'});
   for(const code of ['APD','M10','M40','M40R']) {
    const contract=(await pool.query(`SELECT c.id FROM public.contratos c JOIN public.servicios s ON s.id=c.servicio_id
     WHERE s.codigo_folio=$1 AND ($2::boolean OR c.asesor_id=$3::uuid) LIMIT 1`,[code,role!=='asesor',user.id])).rows[0];
    if(!contract){report.checks.push({role,code,available:false});continue;}
    const detail=await get(`/finanzas/contratos/${contract.id}`,token);
    assert.equal(detail.id,contract.id);assert.equal(detail.servicios.codigo_folio,code);
    const followup=await get(`/finanzas/contratos/${contract.id}/seguimiento`,token);assert.equal(followup.modalidad,code);
    const schedules=await collection('/finanzas/pagos-programados',contract.id,token);
    const payments=await collection('/finanzas/pagos',contract.id,token);
    const history=await get(`/finanzas/contratos/${contract.id}/historial`,token);
    const docs=await get(`/finanzas/contratos/${contract.id}/documentos`,token);
    const count=(await pool.query(`SELECT (SELECT count(*) FROM public.pagos WHERE contrato_id=$1::uuid)::int AS payments,
     (SELECT count(*) FROM public.pagos_programados WHERE contrato_id=$1::uuid)::int AS schedules,
     ((SELECT count(*) FROM public.historial_estados_contrato WHERE contrato_id=$1::uuid)+(SELECT count(*) FROM public.historial_correcciones_contrato WHERE contrato_id=$1::uuid))::int AS history,
     (SELECT count(*) FROM public.documentos_contrato WHERE contrato_id=$1::uuid)::int AS docs`,[contract.id])).rows[0];
    assert.equal(schedules.length,count.schedules);assert.equal(payments.length,count.payments);
    assert.equal(history.data.length,count.history);assert.equal(docs.length,count.docs);
    if(role==='asesor') for(const row of history.data) {
     assert.equal(row.responsable,'Administración');assert.equal(row.motivo,null);
     assert.ok(row.cambios.every(c=>!('anterior' in c)&&!('nuevo' in c)));
    }
    for(const doc of docs) {
     assert.ok(!('clave_privada' in doc));
     const res=await fetch(`${base}/finanzas/contratos/${contract.id}/documentos/${doc.id}/archivo`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(15000)});
     assert.ok([200,404].includes(res.status));
     if(res.status===404){report.documentFiles.missing++;continue;}
     const bytes=await res.arrayBuffer();assert.equal(bytes.byteLength,doc.tamano_bytes);
     assert.equal(res.headers.get('content-type'),doc.mime_type);
     assert.ok(res.headers.get('content-disposition').includes(encodeURIComponent(doc.nombre_original)));
     report.documentFiles.available++;
    }
    await get(`/finanzas/contratos/${contract.id}/documentos/00000000-0000-4000-8000-000000000000/archivo`,token,404);
    report.checks.push({role,code,available:true,schedules:schedules.length,payments:payments.length,
     unlinkedPayments:payments.filter(p=>p.pago_programado_id===null).length,history:history.data.length,documents:docs.length,
     penalties:schedules.filter(s=>s.tipos_cobro?.nombre.toLowerCase().replaceAll('ó','o')==='penalizacion').length});
   }
   await get('/finanzas/contratos/no-uuid/historial',token,400);
   if(role==='asesor') {
    const other=(await pool.query('SELECT id FROM public.contratos WHERE asesor_id<>$1::uuid LIMIT 1',[user.id])).rows[0];assert.ok(other);
    for(const suffix of ['','/historial','/documentos','/seguimiento'])await get(`/finanzas/contratos/${other.id}${suffix}`,token,404);
    for(const path of ['/finanzas/pagos','/finanzas/pagos-programados'])assert.equal((await collection(path,other.id,token)).length,0);
   }
  }
  report.historySamples=[];
  for(const table of ['historial_estados_contrato','historial_correcciones_contrato']) {
   const sample=(await pool.query(`SELECT contrato_id FROM public.${table} LIMIT 1`)).rows[0];
   if(!sample){report.historySamples.push({source:table,available:false});continue;}
   for(const role of ['administrador','administrador financiero']) {
    const user=(await pool.query(`SELECT u.id FROM public.usuarios u JOIN public.roles r ON r.id=u.rol_id WHERE u.activo=true AND r.nombre=$1 LIMIT 1`,[role])).rows[0];
    const history=await get(`/finanzas/contratos/${sample.contrato_id}/historial`,jwt.sign({sub:user.id},{expiresIn:'5m'}));
    assert.ok(history.data.length>0);
    assert.ok(history.data.every(row=>typeof row.responsable==='string'&&!('cambiado_por' in row)));
    report.historySamples.push({source:table,role,entries:history.data.length,available:true});
   }
  }
  await get('/finanzas/contratos/00000000-0000-4000-8000-000000000000/historial',null,401);
  console.log(JSON.stringify(report,null,2));
 }finally{await pool.end();}
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
