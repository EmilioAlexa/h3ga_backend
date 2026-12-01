// Deriva la sub-colección de Newman de avisos, agenda y etapas a partir de la colección de pruebas integrales de
// Isaac (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones).
// NO modifica la colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/avisos/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Conserva tal cual (con sus pruebas) 60 peticiones de Isaac:
//   - 17 de avisos: 9 de "02 Matriz de acceso" (GET /avisos, GET /avisos/:avisoId y PATCH /avisos/:avisoId/atender
//     por rol), 7 de "07 Agenda y avisos" (las de la URL /avisos) y 1 de "10 Consultas clave".
//   - 15 de agenda: 12 de "02 Matriz de acceso" (GET /agenda, POST /agenda, GET /agenda/:eventoId y
//     PATCH /agenda/:eventoId por rol), 2 de "07 Agenda y avisos" (GET /agenda con 1,000 eventos y POST /agenda:
//     cita a dos días) y GET /agenda de "10 Consultas clave".
//   - 28 de etapas: 18 de "02 Matriz de acceso" (GET, POST y PATCH de /clientes/:clienteId/etapas, el historial y
//     GET /catalogos/etapas y /catalogos/estatus por rol), 8 de "03 Clientes y etapas" (GET etapas x2, historial y
//     PATCH x5: Bloqueado sin y con motivo, avances 10, 95 y 50), el PATCH de la etapa 5 de "07 Agenda y avisos" y
//     GET /clientes/:id/etapas de "10 Consultas clave".
// Añade el login de los 4 roles de la colección de Isaac (en este repo "supervisor" es el administrador) y,
// nuevas de este repo, el login y las pruebas de 403 del administrador financiero en avisos, agenda y etapas.
//
// No incluye las demás peticiones de la carpeta 03 (alta de cliente, catálogos de régimen, ley y afore,
// reasignación de asesor): dependen de módulos que no son de este port. Su efecto lo reemplaza `sembrar.mjs`:
// crea el cliente (`clienteId`, sin etapas: GET /clientes/:id/etapas las crea la primera vez, igual que el alta
// de Isaac) y un segundo cliente `clienteExistenteId` para la carpeta 10; con --semilla se fijan como variables
// de la colección (clienteId, clienteExistenteId, fechaA2Dias).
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
const esDelAlcance = (i) =>
  /\/(avisos|agenda)(\/|$)/.test(url(i)) ||
  /\/clientes\/[^/]+\/etapas(\/|$)/.test(url(i)) ||
  /\/catalogos\/(etapas|estatus)$/.test(url(i));

// El login de esta API responde 201 (el de Isaac 200): se acepta cualquiera de los dos en esas pruebas.
const aceptar201 = (i) => ({
  ...i,
  event: (i.event ?? []).map((e) => ({ ...e, script: { ...e.script, exec: e.script.exec.map((l) => l.replace('oneOf([200])', 'oneOf([200, 201])')) } })),
});
const logins = carpeta('01 Acceso')
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aceptar201);
const matriz = carpeta('02 Matriz de acceso').filter(esDelAlcance);
const clientesYEtapas = carpeta('03 Clientes y etapas').filter(esDelAlcance);
const agendaYAvisos = carpeta('07 Agenda y avisos').filter(esDelAlcance);
const consultas = carpeta('10 Consultas clave').filter(esDelAlcance);

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 39);
verificar('03 Clientes y etapas', clientesYEtapas, 8);
verificar('07 Agenda y avisos', agendaYAvisos, 10);
verificar('10 Consultas clave', consultas, 3);

const prueba = (codigo) => [{ listen: 'test', script: { type: 'text/javascript', exec: codigo } }];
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

// Nuevas de este repo: el administrador financiero no tiene acceso a avisos (403), ni con un id inexistente.
const NULO = '00000000-0000-4000-8000-000000000000';
const financiero = [
  peticion('POST /auth/login (Administrador financiero)', 'POST', '/auth/login', null, [
    "pm.test('estado 200 o 201', () => pm.expect(pm.response.code).to.be.oneOf([200, 201]));",
    'const cuerpo = pm.response.json();',
    "pm.test('trae access_token', () => pm.expect(cuerpo.access_token).to.be.a('string').and.not.empty);",
    "pm.collectionVariables.set('tokenFinanciero', cuerpo.access_token);",
  ], '{"correo_electronico":"{{financieroCorreo}}","contrasena":"{{financieroContrasena}}"}'),
];
const rechazos = [
  peticion('[financiero] GET /agenda', 'GET', '/agenda', 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
  peticion('[financiero] GET /agenda/:eventoId', 'GET', `/agenda/${NULO}`, 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
  peticion('[financiero] POST /agenda', 'POST', '/agenda', 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"], '{}'),
  peticion('[financiero] PATCH /agenda/:eventoId', 'PATCH', `/agenda/${NULO}`, 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"], '{}'),
  peticion('[financiero] GET /clientes/:clienteId/etapas', 'GET', `/clientes/${NULO}/etapas`, 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
  peticion('[financiero] POST /clientes/:clienteId/etapas', 'POST', `/clientes/${NULO}/etapas`, 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"], '{}'),
  peticion('[financiero] PATCH /clientes/:clienteId/etapas/:etapaTramiteId', 'PATCH', `/clientes/${NULO}/etapas/${NULO}`, 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"], '{}'),
  peticion('[financiero] GET /clientes/:clienteId/etapas/:etapaTramiteId/historial', 'GET', `/clientes/${NULO}/etapas/${NULO}/historial`, 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
  peticion('[financiero] GET /catalogos/etapas', 'GET', '/catalogos/etapas', 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
  peticion('[financiero] GET /catalogos/estatus', 'GET', '/catalogos/estatus', 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
  peticion('[financiero] GET /avisos', 'GET', '/avisos', 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
  peticion('[financiero] GET /avisos/:avisoId', 'GET', `/avisos/${NULO}`, 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
  peticion('[financiero] PATCH /avisos/:avisoId/atender', 'PATCH', `/avisos/${NULO}/atender`, 'tokenFinanciero', ["pm.test('estado 403', () => pm.expect(pm.response.code).to.be.oneOf([403]));"]),
];

const variables = semilla
  ? ['clienteId', 'clienteExistenteId', 'fechaA2Dias'].map((key) => ({ key, value: semilla[key] }))
  : [];

const derivada = {
  info: {
    name: 'H3GA — avisos, agenda y etapas (derivada de la colección de Isaac)',
    description:
      'Sub-colección con las 17 peticiones de avisos, las 15 de agenda y las 28 de etapas de la colección de pruebas integrales de Isaac, más el login de sus 4 roles y las pruebas de 403 del administrador financiero. Generada por scripts/postman/avisos/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global de la API permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: variables,
  item: [
    { name: '00 Acceso', item: [...logins, ...financiero] },
    { name: '02 Matriz de acceso (avisos, agenda y etapas)', item: matriz },
    { name: '03 Clientes y etapas', item: clientesYEtapas },
    { name: '07 Agenda y avisos', item: agendaYAvisos },
    { name: '10 Consultas clave', item: consultas },
    { name: '11 Administrador financiero (nuevas de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
console.log(`${salida}: ${total} peticiones (${matriz.length + clientesYEtapas.length + agendaYAvisos.length + consultas.length} de avisos, agenda y etapas de Isaac, ${logins.length + financiero.length} de login, ${rechazos.length} nuevas de 403).`);
