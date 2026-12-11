// Real PostgreSQL reads only. Requires npm run build; never creates fixtures.
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg');
const {PrismaPg}=require('@prisma/adapter-pg');
const root=path.resolve(__dirname,'..');
const {PrismaClient}=require(path.join(root,'dist/generated/prisma/client.js'));
const {ContractFollowup}=require(path.join(root,'dist/finanzas/contratos/contract-followup.js'));
const {ContractApdModalities}=require(path.join(root,'dist/finanzas/contratos/contract-apd-modalities.js'));
function check(value,label){if(!value)throw new Error(label);}
async function main(){
 const cfg=require('dotenv').parse(fs.readFileSync(path.join(root,'.env.test'))),url=new URL(cfg.DATABASE_URL);
 check(url.hostname==='localhost'&&url.port==='5433'&&url.pathname==='/h3ga_finanzas_test'&&(url.searchParams.get('schema')||'public')==='public','Destino fuera de PostgreSQL Test');
 const pool=new Pool({connectionString:cfg.DATABASE_URL,options:'-c default_transaction_read_only=on -c timezone=UTC'});
 const db=new PrismaClient({adapter:new PrismaPg(pool)});
 try{
  const identity=(await db.$queryRaw`SELECT current_database() AS database,current_schema() AS schema,current_setting('transaction_read_only') AS readonly`)[0];
  check(identity.database==='h3ga_finanzas_test'&&identity.schema==='public'&&identity.readonly==='on','Conexión no protegida por READ ONLY');
  const actors=[];
  for(const role of ['administrador','administrador financiero']){
   const actor=await db.usuarios.findFirst({where:{activo:true,roles:{is:{nombre:role}}},select:{id:true,activo:true,roles:{select:{nombre:true}}}});
   check(actor,'No existe un lector administrativo activo');actors.push(actor);
  }
  const followup=new ContractFollowup(db),catalog=new ContractApdModalities(db),results=[];
  const modalities=await catalog.list(actors[0]);
  check(JSON.stringify(modalities)===JSON.stringify(await catalog.list(actors[1])),'Catálogo administrativo inconsistente');
  for(const code of ['APD','M10','M40','M40R']){
   const contract=await db.contratos.findFirst({where:{servicios:{is:{codigo_folio:code}}},select:{id:true,asesor_id:true}});
   check(contract,'Falta una modalidad contractual para la lectura real');
   const read=await followup.get(contract.id,actors[0]),finance=await followup.get(contract.id,actors[1]);
   check(read.modalidad===code&&read.version===finance.version,'Respuesta contractual inconsistente');
   let resources=0,unknown=0,zero=0;
   if(code==='APD'){
    const rows=await db.pagos_programados.findMany({where:{contrato_id:contract.id},select:{id:true,numero_pago:true,monto_recibido_beneficiario_apd:true},orderBy:[{numero_pago:'asc'},{id:'asc'}]});
    const expected=rows.map(r=>({programacion_id:r.id,numero_pago:r.numero_pago,monto_recibido_beneficiario_apd:r.monto_recibido_beneficiario_apd?.toFixed(2)??null}));
    check(JSON.stringify(read.recursos_por_programacion)===JSON.stringify(expected),'Los recursos no coinciden por obligación');
    check(!Object.hasOwn(read,'total_recursos'),'Apareció un total no autorizado');
    check(read.campos_editables.includes('modalidad_apd_id')&&!read.campos_editables.includes('monto_recurso_cliente'),'Permisos de campos APD incorrectos');
    resources=expected.length;unknown=expected.filter(r=>r.monto_recibido_beneficiario_apd===null).length;zero=expected.filter(r=>r.monto_recibido_beneficiario_apd==='0.00').length;
   }else check(read.recursos_por_programacion.length===0&&!read.campos_editables.includes('modalidad_apd_id'),'Contaminación entre modalidades');
   const advisor=await db.usuarios.findFirst({where:{id:contract.asesor_id,activo:true,roles:{is:{nombre:'asesor'}}},select:{id:true,activo:true,roles:{select:{nombre:true}}}});
   let scoped=false;
   if(advisor){
    const own=await followup.get(contract.id,advisor);check(own.campos_editables.length===0,'Asesor con escritura');
    if(code==='APD'){
     check(JSON.stringify(own.recursos_por_programacion)===JSON.stringify(read.recursos_por_programacion),'Consulta propia incompleta');
     let denied=false;try{await catalog.list(advisor);}catch(e){denied=e.status===403;}check(denied,'Asesor con acceso al catálogo administrativo');
    }
    const other=await db.contratos.findFirst({where:{asesor_id:{not:advisor.id}},select:{id:true}});
    if(other){let hidden=false;try{await followup.get(other.id,advisor);}catch(e){hidden=e.status===404;}check(hidden,'Contrato ajeno accesible');scoped=true;}
   }
   results.push({modality:code,administrativeReads:'passed for both roles',advisorOwnRead:!!advisor,foreignContractIsolationChecked:scoped,resourceRows:resources,unknownResourceRows:unknown,zeroResourceRows:zero});
  }
  const indexes=await db.$queryRaw`SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='modalidades_apd'`;
  check(indexes.some(i=>i.indexname==='modalidades_apd_nombre_key'&&i.indexdef.startsWith('CREATE UNIQUE INDEX')),'No se encontró el índice único de nombres');
  console.log(JSON.stringify({target:'localhost:5433/h3ga_finanzas_test/public',readOnly:identity.readonly,realModalityCatalogCount:modalities.data.length,checks:results,writesPerformed:0},null,2));
 }finally{await db.$disconnect();await pool.end();}
}
main().catch(e=>{console.error('Lectura APD fallida:',e.code||(e.name==='Error'?e.message:e.name));process.exitCode=1;});
