// Deriva la sub-colección de Newman de los auxiliares del cliente a partir de la colección de pruebas integrales de Isaac
// (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la colección
// de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/clientes-auxiliares/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Las rutas de Isaac (GET/POST /clientes/:clienteId/auxiliares y PATCH .../:clienteAuxiliarId) existen aquí con la misma URL, así que
// se conservan con sus pruebas y sin cambiar la URL:
//   - 01 Acceso: los 4 logins (supervisor, asesor 1, asesor 2, auxiliar); aquí POST /auth/login responde 201 y se acepta 200 o 201,
//   - 02 Matriz de acceso: las 9 de /clientes/:clienteId/auxiliares (asesor, auxiliar y supervisor por GET, POST y PATCH),
//   - 04 Documentos: "POST /clientes/:id/auxiliares: el Asesor 1 autoriza al Auxiliar" (el sembrador ya lo trae autorizado: repetir el
//     par lo reactiva y responde 201). La petición usa {{auxiliarId}}, que Isaac obtiene de GET /usuarios; aquí lo fija la semilla.
// No se conservan las 3 de GET /auxiliares de la matriz: aquí esa ruta es /ruta/auxiliares (otro módulo, con su propia sub-colección).
// Nuevas: contrato de la respuesta, el administrador y el auxiliar en lectura, asesor ajeno 404, repetir el par sin duplicar, destino
// que no es auxiliar 400, CP-20 (desactivar quita el acceso del auxiliar y reactivar lo devuelve), la lista incluye las desactivadas, las
// asignaciones de /gestion/auxiliares/asignaciones y 403 del administrador financiero.
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`; con --semilla se fijan `clienteId`
// (cliente del asesor 1 con el auxiliar autorizado), `auxiliarId` y `asesor2Id` (usuarios, en el orden en que los siembra).
import { readFileSync, writeFileSync } from 'node:fs';

const [entrada, salida, ...resto] = process.argv.slice(2);
if (!entrada || !salida) throw new Error('Uso: generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]');
const iSemilla = resto.indexOf('--semilla');
const semilla = iSemilla >= 0 ? JSON.parse(readFileSync(resto[iSemilla + 1], 'utf-8')) : null;

const origen = JSON.parse(readFileSync(entrada, 'utf-8'));
const carpeta = (nombre) => {
  const c = origen.item.find((i) => i.name === nombre);
  if (!c) throw new Error(`No existe la carpeta "${nombre}" en la colección de Isaac.`);
  return c.item;
};
const url = (i) => (typeof i.request.url === 'string' ? i.request.url : i.request.url.raw);
const aceptar201 = (i) => ({
  ...i,
  event: (i.event ?? []).map((e) => ({ ...e, script: { ...e.script, exec: e.script.exec.map((l) => l.replace('oneOf([200])', 'oneOf([200, 201])')) } })),
});

const logins = carpeta('01 Acceso')
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aceptar201);
const matriz = carpeta('02 Matriz de acceso').filter((i) => /\/clientes\/[^/]+\/auxiliares(\/[^/]+)?$/.test(url(i)));
const autoriza = carpeta('04 Documentos').filter((i) => /^POST \/clientes\/:id\/auxiliares: el Asesor 1 autoriza al Auxiliar$/.test(i.name));

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 9);
verificar('autorización de Isaac', autoriza, 1);

const prueba = (codigo) => [{ listen: 'test', script: { type: 'text/javascript', exec: codigo } }];
const estado = (...codigos) => `pm.test('estado ${codigos.join(' o ')}', () => pm.expect(pm.response.code).to.be.oneOf([${codigos.join(', ')}]));`;
const peticion = (nombre, metodo, ruta, token, codigo, cuerpo) => ({
  name: nombre,
  request: {
    method: metodo,
    header: [...(token ? [{ key: 'Authorization', value: `Bearer {{${token}}}` }] : []), ...(cuerpo ? [{ key: 'Content-Type', value: 'application/json' }] : [])],
    url: { raw: `{{baseUrl}}${ruta}`, host: ['{{baseUrl}}'], path: ruta.split('/').filter(Boolean) },
    ...(cuerpo ? { body: { mode: 'raw', raw: cuerpo } } : {}),
  },
  event: prueba(codigo),
});

const loginFinanciero = peticion('POST /auth/login (Administrador financiero)', 'POST', '/auth/login', null, [
  estado(200, 201),
  'const cuerpo = pm.response.json();',
  "pm.test('trae access_token', () => pm.expect(cuerpo.access_token).to.be.a('string').and.not.empty);",
  "pm.collectionVariables.set('tokenFinanciero', cuerpo.access_token);",
], '{"correo_electronico":"{{financieroCorreo}}","contrasena":"{{financieroContrasena}}"}');

const lista = '/clientes/{{clienteId}}/auxiliares';
const fila = '/clientes/{{clienteId}}/auxiliares/{{autorizacionId}}';
const SEIS = "['activo', 'autorizado_por', 'auxiliar_id', 'cliente_id', 'fecha_autorizacion', 'id']";
const nueva = [
  peticion('[funcional] GET auxiliares (Asesor 1): arreglo plano, la autorización sembrada tiene la forma de Isaac', 'GET', lista, 'tokenAsesor1', [
    estado(200),
    'const filas = pm.response.json();',
    "pm.test('arreglo plano con la autorización del auxiliar', () => { pm.expect(filas).to.be.an('array'); pm.expect(filas.filter((f) => f.auxiliar_id === pm.collectionVariables.get('auxiliarId'))).to.have.lengthOf(1); });",
    "const f = filas.find((x) => x.auxiliar_id === pm.collectionVariables.get('auxiliarId'));",
    `pm.test('seis campos y cliente de la ruta', () => { pm.expect(Object.keys(f).sort()).to.eql(${SEIS}); pm.expect(f.cliente_id).to.eql(pm.collectionVariables.get('clienteId')); pm.expect(f.activo).to.eql(true); });`,
    "pm.collectionVariables.set('autorizacionId', f.id);",
  ]),
  peticion('[funcional] GET auxiliares (Administrador): 200', 'GET', lista, 'tokenSupervisor', [estado(200), "pm.test('arreglo', () => pm.expect(pm.response.json()).to.be.an('array'));"]),
  peticion('[funcional] GET auxiliares (Auxiliar autorizado): 403', 'GET', lista, 'tokenAuxiliar', [estado(403)]),
  peticion('[funcional] GET auxiliares (Asesor 2, cliente ajeno): 404', 'GET', lista, 'tokenAsesor2', [estado(404)]),
  peticion('[funcional] GET auxiliares sin token: 401', 'GET', lista, null, [estado(401)]),
  peticion('[funcional] POST auxiliar repetido (Asesor 1): reactiva la misma fila, 201 y sin duplicar', 'POST', lista, 'tokenAsesor1', [
    estado(201),
    "pm.test('misma fila, autorizada por el asesor 1', () => { const f = pm.response.json(); pm.expect(f.id).to.eql(pm.collectionVariables.get('autorizacionId')); pm.expect(f.activo).to.eql(true); pm.expect(f.auxiliar_id).to.eql(pm.collectionVariables.get('auxiliarId')); });",
  ], '{"auxiliar_id":"{{auxiliarId}}"}'),
  peticion('[funcional] GET auxiliares (Asesor 1): sigue una sola fila del auxiliar', 'GET', lista, 'tokenAsesor1', [
    estado(200),
    "pm.test('una sola', () => pm.expect(pm.response.json().filter((f) => f.auxiliar_id === pm.collectionVariables.get('auxiliarId'))).to.have.lengthOf(1));",
  ]),
  peticion('[funcional] POST con un destino que no es auxiliar (Asesor 1): 400', 'POST', lista, 'tokenAsesor1', [estado(400)], '{"auxiliar_id":"{{asesor2Id}}"}'),
  peticion('[funcional] POST con auxiliar_id que no es UUID (Asesor 1): 400', 'POST', lista, 'tokenAsesor1', [estado(400)], '{"auxiliar_id":"no-es-uuid"}'),
  peticion('[funcional] POST con campos de más (Asesor 1): 400', 'POST', lista, 'tokenAsesor1', [estado(400)], '{"auxiliar_id":"{{auxiliarId}}","autorizado_por":"{{asesor2Id}}"}'),
  peticion('[funcional] POST (Asesor 2, cliente ajeno): 404', 'POST', lista, 'tokenAsesor2', [estado(404)], '{"auxiliar_id":"{{auxiliarId}}"}'),
  peticion('[funcional] GET cliente (Auxiliar autorizado): 200', 'GET', '/ruta/clientes/{{clienteId}}', 'tokenAuxiliar', [estado(200)]),
  peticion('[funcional] PATCH desactivar (Asesor 1): 200 con activo false', 'PATCH', fila, 'tokenAsesor1', [
    estado(200),
    `pm.test('desactivada', () => { const f = pm.response.json(); pm.expect(Object.keys(f).sort()).to.eql(${SEIS}); pm.expect(f.activo).to.eql(false); pm.expect(f.id).to.eql(pm.collectionVariables.get('autorizacionId')); });`,
  ], '{"activo":false}'),
  peticion('[funcional] CP-20 GET cliente (Auxiliar desactivado): 404 en la siguiente petición', 'GET', '/ruta/clientes/{{clienteId}}', 'tokenAuxiliar', [estado(404)]),
  peticion('[funcional] GET auxiliares (Asesor 1): incluye la desactivada', 'GET', lista, 'tokenAsesor1', [
    estado(200),
    "pm.test('desactivada en la lista', () => { const f = pm.response.json().find((x) => x.id === pm.collectionVariables.get('autorizacionId')); pm.expect(f).to.be.an('object'); pm.expect(f.activo).to.eql(false); });",
  ]),
  peticion('[funcional] GET asignaciones de gestión (Asesor 1): la desactivada aparece con activo=false', 'GET', '/gestion/auxiliares/asignaciones?cliente_id={{clienteId}}&activo=false', 'tokenAsesor1', [
    estado(200),
    "pm.test('es la misma fila', () => pm.expect(pm.response.json().map((x) => x.id)).to.include(pm.collectionVariables.get('autorizacionId')));",
  ]),
  peticion('[funcional] PATCH reactivar (Asesor 1): 200 con activo true', 'PATCH', fila, 'tokenAsesor1', [
    estado(200),
    "pm.test('reactivada', () => pm.expect(pm.response.json().activo).to.eql(true));",
  ], '{"activo":true}'),
  peticion('[funcional] CP-20 GET cliente (Auxiliar reactivado): 200', 'GET', '/ruta/clientes/{{clienteId}}', 'tokenAuxiliar', [estado(200)]),
  peticion('[funcional] GET asignaciones de gestión (Auxiliar): ve la reactivada', 'GET', '/gestion/auxiliares/asignaciones?cliente_id={{clienteId}}', 'tokenAuxiliar', [
    estado(200),
    "pm.test('es la misma fila', () => pm.expect(pm.response.json().map((x) => x.id)).to.include(pm.collectionVariables.get('autorizacionId')));",
  ]),
  peticion('[funcional] PATCH (Asesor 2, cliente ajeno): 404', 'PATCH', fila, 'tokenAsesor2', [estado(404)], '{"activo":false}'),
  peticion('[funcional] PATCH con una autorización que no existe (Asesor 1): 404', 'PATCH', '/clientes/{{clienteId}}/auxiliares/00000000-0000-4000-8000-000000000000', 'tokenAsesor1', [estado(404)], '{"activo":false}'),
  peticion('[funcional] PATCH con un id que no es UUID (Asesor 1): 400', 'PATCH', '/clientes/{{clienteId}}/auxiliares/no-es-uuid', 'tokenAsesor1', [estado(400)], '{"activo":false}'),
  peticion('[funcional] PATCH con activo que no es booleano (Asesor 1): 400', 'PATCH', fila, 'tokenAsesor1', [estado(400)], '{"activo":"false"}'),
  peticion('[funcional] PATCH (Administrador): 403', 'PATCH', fila, 'tokenSupervisor', [estado(403)], '{"activo":false}'),
  peticion('[funcional] POST (Administrador): 403', 'POST', lista, 'tokenSupervisor', [estado(403)], '{"auxiliar_id":"{{auxiliarId}}"}'),
  peticion('[funcional] GET cliente (Auxiliar): sigue con acceso tras los rechazos', 'GET', '/ruta/clientes/{{clienteId}}', 'tokenAuxiliar', [estado(200)]),
];

const rechazos = [
  ['GET', lista],
  ['POST', lista, '{"auxiliar_id":"{{auxiliarId}}"}'],
  ['PATCH', fila, '{"activo":false}'],
].map(([metodo, ruta, cuerpo]) =>
  peticion(`[financiero] ${metodo} /clientes/:clienteId/auxiliares${ruta === fila ? '/:clienteAuxiliarId' : ''}`, metodo, ruta, 'tokenFinanciero', [estado(403)], cuerpo),
);

const variables = semilla
  ? [
      { key: 'clienteId', value: semilla.clienteId },
      // El sembrador crea los usuarios en este orden: supervisor, asesor 1, asesor 2, auxiliar, financiero.
      { key: 'asesor2Id', value: semilla.ids.usuarios[2] },
      { key: 'auxiliarId', value: semilla.ids.usuarios[3] },
    ]
  : [];

const derivada = {
  info: {
    name: 'H3GA — auxiliares del cliente (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 14 peticiones de la colección de pruebas integrales de Isaac (la matriz de acceso de /clientes/:clienteId/auxiliares, la autorización del Auxiliar y los logins), el login del administrador financiero, 26 peticiones nuevas y 3 de 403 del financiero. Generada por scripts/postman/clientes-auxiliares/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: variables,
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (auxiliares del cliente)', item: matriz },
    { name: '04 Autorización del auxiliar', item: autoriza },
    { name: '11 Auxiliares del cliente (nuevas de este repo)', item: nueva },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
const deIsaac = logins.length + matriz.length + autoriza.length;
console.log(`${salida}: ${total} peticiones (${deIsaac} de Isaac, 1 de login nuevo, ${nueva.length} funcionales y ${rechazos.length} de 403 nuevas).`);
