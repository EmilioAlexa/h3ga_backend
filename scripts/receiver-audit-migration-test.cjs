/** Part 1.2. Read-only verification. Migrations are always applied manually by the user. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const { Client } = require('pg');
const root = path.resolve(__dirname, '..');
process.chdir(root);
assert.equal(fs.realpathSync(root).toLowerCase(), fs.realpathSync('D:/Documents/estadias/proyecto/h3ga_backend/h3ga_backend').toLowerCase(), 'Backend no autorizado');
assert.equal(execFileSync('git',['branch','--show-current'],{encoding:'utf8',windowsHide:true}).trim(),'feat/ajustes-finanzas','Rama no autorizada');
require('../test/test-environment.cjs');
const migration = '20261213120000_historial_receptores_dispersion';
const approvedSha256 = '481fa13595033a98afe794a3c0b261e4ca139236fefdd61c3c7398619dfc64a9';
assert.equal(process.argv.slice(2).length,0,'Verificador solo lectura: no admite --apply ni ejecuta migraciones');
const target = new URL(process.env.DATABASE_URL);
assert.equal(target.hostname,'localhost'); assert.equal(target.port,'5433');
assert.equal(target.pathname,'/h3ga_finanzas_test'); assert.equal(target.searchParams.get('schema'),'public');
const readUrl = new URL(target); readUrl.searchParams.set('options','-c default_transaction_read_only=on -c timezone=UTC');
const sqlFile = path.join(root,'prisma/migrations',migration,'migration.sql');
const sql = fs.readFileSync(sqlFile,'utf8');
const digest = value => createHash('sha256').update(value).digest('hex');
assert.equal(digest(sql.replace(/\r\n/g,'\n')),approvedSha256,'El SQL cambió desde la revisión de Parte 1.2');
const cli = path.join(root,'node_modules/prisma/build/index.js');
const c = new Client({connectionString:readUrl.toString()});
const invoke = (command,url) => {
  const result=spawnSync(process.execPath,[cli,'migrate',command],{cwd:root,windowsHide:true,encoding:'utf8',env:{...process.env,DATABASE_URL:url.toString()}});
  if(result.stdout) process.stdout.write(result.stdout);
  if(result.stderr) process.stderr.write(result.stderr);
  if(result.error) throw result.error;
  return result.status;
};
(async()=>{
  await c.connect();
  try {
    const identity=(await c.query("SELECT current_database() db,current_schema() schema,inet_server_port() port,current_setting('transaction_read_only') readonly")).rows[0];
    assert.deepEqual(identity,{db:'h3ga_finanzas_test',schema:'public',port:5433,readonly:'on'});
    const folders=fs.readdirSync('prisma/migrations',{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name);
    assert.equal(folders.length,42,'Hay otras migraciones: detener y revisar antes de aplicar');
    const history=(await c.query('SELECT migration_name,checksum,finished_at,rolled_back_at FROM _prisma_migrations')).rows;
    assert.equal(history.filter(r=>!r.finished_at&&!r.rolled_back_at).length,0,'Existe una migración fallida; no se repara automáticamente');
    const applied=history.filter(r=>r.finished_at&&!r.rolled_back_at);
    const originals=applied.filter(r=>r.migration_name!==migration);
    assert.equal(originals.length,41,'Se requieren las 41 migraciones anteriores');
    for(const row of applied){
      const body=fs.readFileSync(path.join('prisma/migrations',row.migration_name,'migration.sql'),'utf8');
      assert.ok([body,body.replace(/\r\n/g,'\n'),body.replace(/\r?\n/g,'\r\n')].some(text=>digest(text)===row.checksum),'Checksum histórico diferente: '+row.migration_name);
    }
    const pending=folders.filter(folder=>!applied.some(r=>r.migration_name===folder));
    const alreadyApplied=applied.some(r=>r.migration_name===migration);
    assert.deepEqual(pending,alreadyApplied?[]:[migration],'Hay otras migraciones pendientes');
    const exists=(await c.query("SELECT to_regclass('public.historial_receptores_dispersion') IS NOT NULL AS present")).rows[0].present;
    assert.equal(exists,alreadyApplied,'Tabla e historial no coinciden: revisar sin modificar registros');
    console.log(JSON.stringify({database:identity.db,applied:applied.length,pending,sqlSha256:approvedSha256,mode:'read-only'}));
    assert.equal(invoke('status',readUrl),alreadyApplied?0:1,'Estado Prisma inesperado');
    if(!alreadyApplied){console.log('Solo lectura. Migración pendiente; el usuario la aplicará manualmente.');return;}
    const after=(await c.query('SELECT migration_name,checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')).rows;
    assert.equal(after.length,42);
    for(const row of originals) assert.equal(after.find(r=>r.migration_name===row.migration_name)?.checksum,row.checksum,'Se alteró el historial previo');
    assert.ok(after.some(r=>r.migration_name===migration));
    const ready=(await c.query("SELECT (SELECT count(*)::int FROM information_schema.columns WHERE table_schema='public' AND table_name='historial_receptores_dispersion') columns,(SELECT is_nullable='YES' FROM information_schema.columns WHERE table_schema='public' AND table_name='historial_receptores_dispersion' AND column_name='motivo') optional_reason,(SELECT count(*)::int FROM pg_constraint WHERE conrelid=to_regclass('public.historial_receptores_dispersion') AND contype='f') foreign_keys,(SELECT count(*)::int FROM pg_indexes WHERE schemaname='public' AND tablename='historial_receptores_dispersion' AND indexname='ix_historial_receptores_fecha') history_index")).rows[0];
    assert.deepEqual(ready,{columns:9,optional_reason:true,foreign_keys:0,history_index:1});
    console.log('Verificación de lectura: 42 aplicadas; auditoría independiente, motivo nullable; 41 checksums anteriores intactos.');
  } finally {await c.end();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
