// Siembra (o limpia) los datos que necesita la sub-colección Newman de avisos en una base de PRUEBAS local.
//
//   DATABASE_URL=postgresql://...@localhost:<puerto>/<base_de_pruebas> \
//     node scripts/postman/avisos/sembrar.mjs --semilla <semilla.json> --entorno <entorno.json> [--base-url http://localhost:3000/api]
//   DATABASE_URL=... node scripts/postman/avisos/sembrar.mjs --limpiar <semilla.json>
//
// Crea usuarios de prueba por rol (con contraseñas aleatorias de esta corrida), clientes, una etapa con
// compromiso y una cita a 2 días, y 1,000 citas más para el asesor 1 (RNF-01). Reemplaza a las peticiones de
// preparación de la colección de Isaac que aún no tienen módulo en este repo (POST /agenda, GET /agenda,
// PATCH de etapa). Escribe dos archivos que NO deben guardarse en el repositorio: la semilla (ids, para
// limpiar y para la colección) y el entorno de Newman (correos y contraseñas de esta corrida).
//
// Solo corre contra una base local cuyo nombre contenga "test". Solo borra lo que creó (por id).
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const bcrypt = require('bcrypt');

const args = process.argv.slice(2);
const opcion = (nombre) => {
  const i = args.indexOf(nombre);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
  throw new Error('DATABASE_URL debe ser una base de pruebas local (host local y nombre con "test").');
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const PASOS = [
  'Diagnóstico inicial', 'Diagnóstico especializado', 'Corrección de datos personales', 'Unificación de NSS',
  'Aclaración/recuperación de semanas', 'Estrategia Modalidad 10', 'Estrategia Modalidad 40', 'Modalidad 40 retroactiva',
  'IMSS-ISSSTE/doble pensión', 'Unificación AFORE/cuentas', 'SAR 92', 'Solicitud de pensión',
  'Negativa de pensión/recuperación de recursos', 'Juicio/Jurisdicción', 'Cobranza Final', 'Finalización',
];

// Fecha calendario de Cancún (UTC-5) más N días: la alerta de un compromiso a +2 días empieza hoy.
const fechaCancun = (masDias) => new Date(Date.now() - 5 * 3600 * 1000 + masDias * 86400 * 1000).toISOString().slice(0, 10);

async function limpiar(ruta) {
  const s = JSON.parse(readFileSync(ruta, 'utf-8'));
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('DELETE FROM avisos WHERE etapa_tramite_id = ANY($1::uuid[]) OR evento_id = ANY($2::uuid[])', [s.ids.etapas, s.ids.eventos]);
    await c.query('DELETE FROM eventos_agenda WHERE id = ANY($1::uuid[])', [s.ids.eventos]);
    await c.query('DELETE FROM etapas_tramite WHERE id = ANY($1::uuid[])', [s.ids.etapas]);
    await c.query('DELETE FROM cliente_auxiliares WHERE id = ANY($1::uuid[])', [s.ids.autorizaciones]);
    await c.query('DELETE FROM clientes WHERE id = ANY($1::uuid[])', [s.ids.clientes]);
    await c.query('DELETE FROM usuarios WHERE id = ANY($1::uuid[])', [s.ids.usuarios]);
    await c.query('DELETE FROM roles WHERE id = ANY($1::int[])', [s.ids.roles]);
    await c.query('DELETE FROM etapas_proceso WHERE id = ANY($1::int[])', [s.ids.pasos]);
    await c.query('COMMIT');
    console.log('Limpieza completa:', JSON.stringify(Object.fromEntries(Object.entries(s.ids).map(([k, v]) => [k, v.length]))));
  } catch (error) {
    await c.query('ROLLBACK');
    throw error;
  } finally {
    c.release();
  }
}

async function sembrar(rutaSemilla, rutaEntorno, baseUrl) {
  const prefijo = `AVINEWMAN-${randomUUID().slice(0, 8)}`;
  const ids = { roles: [], usuarios: [], clientes: [], etapas: [], eventos: [], autorizaciones: [], pasos: [] };
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const estatus = (await c.query("SELECT id FROM estatus_tramite WHERE nombre = 'En proceso asesor'")).rows[0];
    if (!estatus) throw new Error('Falta el estatus de trámite "En proceso asesor".');

    const pasoId = {};
    for (let numero = 0; numero < PASOS.length; numero++) {
      const existente = (await c.query('SELECT id FROM etapas_proceso WHERE numero_paso = $1', [numero])).rows[0];
      if (existente) {
        pasoId[numero] = existente.id;
        continue;
      }
      const nuevo = (await c.query('INSERT INTO etapas_proceso (numero_paso, nombre) VALUES ($1, $2) RETURNING id', [numero, PASOS[numero]])).rows[0];
      pasoId[numero] = nuevo.id;
      ids.pasos.push(nuevo.id);
    }

    const rol = async (nombre) => {
      const existente = (await c.query('SELECT id FROM roles WHERE nombre = $1', [nombre])).rows[0];
      if (existente) return existente.id;
      const nuevo = (await c.query('INSERT INTO roles (nombre, descripcion) VALUES ($1, $2) RETURNING id', [nombre, `${prefijo} prueba`])).rows[0];
      ids.roles.push(nuevo.id);
      return nuevo.id;
    };
    // Variable de la colección de Isaac -> rol de este repo. "supervisor" de Isaac equivale a "administrador".
    const cuentas = {
      supervisor: await rol('administrador'),
      asesor1: await rol('asesor'),
      asesor2: await rol('asesor'),
      auxiliar: await rol('auxiliar administrativo'),
      financiero: await rol('administrador financiero'),
    };
    const entorno = [{ key: 'baseUrl', value: baseUrl, enabled: true }];
    const usuario = {};
    for (const [clave, rolId] of Object.entries(cuentas)) {
      const contrasena = randomBytes(18).toString('base64url');
      const correo = `${prefijo}.${clave}@example.test`.toLowerCase();
      const hash = await bcrypt.hash(contrasena, 10);
      const fila = (
        await c.query(
          `INSERT INTO usuarios (rol_id, nombre, apellido_paterno, correo_electronico, password_hash, activo)
           VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
          [rolId, clave === 'asesor1' ? 'Elena' : 'Prueba', `${prefijo}-${clave}`, correo, hash],
        )
      ).rows[0];
      ids.usuarios.push(fila.id);
      usuario[clave] = fila.id;
      entorno.push({ key: `${clave}Correo`, value: correo, enabled: true }, { key: `${clave}Contrasena`, value: contrasena, type: 'secret', enabled: true });
    }

    const cliente = async (asesor, sufijo) => {
      const fila = (
        await c.query('INSERT INTO clientes (nombre, apellido_paterno, asesor_id) VALUES ($1, $2, $3) RETURNING id', ['Rosa', `${prefijo}-${sufijo}`, asesor])
      ).rows[0];
      ids.clientes.push(fila.id);
      return fila.id;
    };
    const clienteId = await cliente(usuario.asesor1, 'cliente1');
    await cliente(usuario.asesor2, 'cliente2');
    ids.autorizaciones.push(
      (await c.query('INSERT INTO cliente_auxiliares (cliente_id, auxiliar_id, autorizado_por, activo) VALUES ($1, $2, $3, true) RETURNING id', [clienteId, usuario.auxiliar, usuario.asesor1])).rows[0].id,
    );

    const fechaA2Dias = fechaCancun(2);
    const etapa5Id = (
      await c.query(
        `INSERT INTO etapas_tramite (cliente_id, etapa_id, estatus_id, avance_porcentaje, accion_a_realizar, fecha_compromiso)
         VALUES ($1, $2, $3, 40, 'Entregar constancia ficticia', $4) RETURNING id`,
        [clienteId, pasoId[5], estatus.id, fechaA2Dias],
      )
    ).rows[0].id;
    ids.etapas.push(etapa5Id);

    const evento = async (hora, motivo) => {
      const fila = (
        await c.query(
          `INSERT INTO eventos_agenda (asesor_id, cliente_id, fecha, hora, motivo, estatus)
           VALUES ($1, $2, $3, $4, $5, 'pendiente') RETURNING id`,
          [usuario.asesor1, clienteId, fechaA2Dias, hora, motivo],
        )
      ).rows[0];
      ids.eventos.push(fila.id);
      return fila.id;
    };
    const eventoId = await evento('10:00', 'Cita integral ficticia');
    const masivos = (
      await c.query(
        `INSERT INTO eventos_agenda (asesor_id, cliente_id, fecha, hora, motivo, estatus)
         SELECT $1, $2, $3::date, make_time(8 + (g % 10), 0, 0), $4 || ' carga ' || g, 'pendiente'
         FROM generate_series(1, 1000) g RETURNING id`,
        [usuario.asesor1, clienteId, fechaA2Dias, prefijo],
      )
    ).rows;
    ids.eventos.push(...masivos.map((f) => f.id));

    await c.query('COMMIT');
    writeFileSync(rutaSemilla, JSON.stringify({ prefijo, clienteId, eventoId, etapa5Id, fechaA2Dias, ids }, null, 2));
    writeFileSync(rutaEntorno, JSON.stringify({ name: `Avisos ${prefijo}`, values: entorno }, null, 2));
    console.log(`Sembrado ${prefijo}: ${ids.usuarios.length} usuarios, ${ids.clientes.length} clientes, 1 etapa y ${ids.eventos.length} citas (fecha ${fechaA2Dias}).`);
  } catch (error) {
    await c.query('ROLLBACK');
    throw error;
  } finally {
    c.release();
  }
}

try {
  const aLimpiar = opcion('--limpiar');
  if (aLimpiar) await limpiar(aLimpiar);
  else {
    const semilla = opcion('--semilla');
    const entorno = opcion('--entorno');
    if (!semilla || !entorno) throw new Error('Uso: --semilla <semilla.json> --entorno <entorno.json> [--base-url <url>] | --limpiar <semilla.json>');
    await sembrar(semilla, entorno, opcion('--base-url') ?? 'http://localhost:3000/api');
  }
} finally {
  await pool.end();
}
