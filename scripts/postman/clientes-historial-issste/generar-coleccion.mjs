// Deriva la sub-colección de Newman del historial laboral y la información ISSSTE del cliente a partir de la colección
// de pruebas integrales de Isaac (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend,
// 464 peticiones). NO modifica la colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/clientes-historial-issste/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Conserva tal cual (con sus pruebas) las 12 peticiones de "02 Matriz de acceso" de GET/PUT
// /clientes/:clienteId/historial-laboral y /historial-laboral/issste, por rol (supervisor = administrador de este repo).
// Añade el login de los 4 roles de Isaac y, nuevas de este repo: el login del administrador financiero, 4 pruebas de 403
// del financiero y un flujo funcional (leer vacío, ISSSTE sin historial 409, crear historial, upsert, ISSSTE alta y
// reemplazo conservando el id, roles y cuerpos inválidos).
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs` (usuarios por rol, el
// cliente `clienteId` del asesor 1 con el auxiliar autorizado y otro cliente del asesor 2); con --semilla se fija
// `clienteId` como variable de la colección. No tiene archivos propios que guardar fuera del repositorio.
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
const esHistorial = (i) => /\/clientes\/[^/]+\/historial-laboral(\/issste)?$/.test(url(i));

// El login de esta API responde 201 (el de Isaac 200): se acepta cualquiera de los dos en esas pruebas.
const aceptar201 = (i) => ({
  ...i,
  event: (i.event ?? []).map((e) => ({ ...e, script: { ...e.script, exec: e.script.exec.map((l) => l.replace('oneOf([200])', 'oneOf([200, 201])')) } })),
});
const logins = carpeta('01 Acceso')
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aceptar201);
const matriz = carpeta('02 Matriz de acceso').filter(esHistorial);

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 12);

const NULO = '00000000-0000-4000-8000-000000000000';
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

const rutaH = '/clientes/{{clienteId}}/historial-laboral';
const rutaI = '/clientes/{{clienteId}}/historial-laboral/issste';
const historial = '{"semanas_issste":520,"salario_promedio":18500.5,"ultimo_patron":"Patrón Ficticio S.A. de C.V.","vigencia_derechos":"si"}';
const issste = '{"nss_issste":"12345678901","regimen_pensionario":"Décimo transitorio","anios_laborados":18.5}';
const vacio = "pm.test('cuerpo vacío', () => pm.expect(pm.response.text() === '' || pm.response.json() === null).to.be.true);";
const funcional = [
  peticion('[funcional] GET historial laboral (Asesor 1): sin datos, 200 vacío', 'GET', rutaH, 'tokenAsesor1', [estado(200), vacio]),
  peticion('[funcional] GET ISSSTE (Asesor 1): sin historial, 200 vacío', 'GET', rutaI, 'tokenAsesor1', [estado(200), vacio]),
  peticion('[funcional] PUT ISSSTE sin historial laboral (Asesor 1): 409', 'PUT', rutaI, 'tokenAsesor1', [
    estado(409),
    "pm.test('mensaje', () => pm.expect(pm.response.json().message).to.eql('Primero registra el historial laboral del cliente.'));",
  ], issste),
  peticion('[funcional] PUT historial laboral (Asesor 1): crea', 'PUT', rutaH, 'tokenAsesor1', [
    estado(200),
    'const cuerpo = pm.response.json();',
    "pm.test('datos', () => { pm.expect(cuerpo.semanas_issste).to.eql(520); pm.expect(cuerpo.salario_promedio).to.eql(18500.5); pm.expect(cuerpo.activo).to.eql(true); });",
    "pm.collectionVariables.set('historialId', cuerpo.id);",
  ], historial),
  peticion('[funcional] PUT historial laboral (Asesor 1): segundo PUT conserva el id', 'PUT', rutaH, 'tokenAsesor1', [
    estado(200),
    "pm.test('mismo id y valores nuevos', () => { const c = pm.response.json(); pm.expect(c.id).to.eql(pm.collectionVariables.get('historialId')); pm.expect(c.semanas_issste).to.eql(600); });",
  ], historial.replace('520', '600')),
  peticion('[funcional] GET historial laboral (Administrador): lo ve', 'GET', rutaH, 'tokenSupervisor', [estado(200)]),
  peticion('[funcional] GET historial laboral (Auxiliar autorizado): 403', 'GET', rutaH, 'tokenAuxiliar', [estado(403)]),
  peticion('[funcional] GET historial laboral (Asesor 2, cliente ajeno): 404', 'GET', rutaH, 'tokenAsesor2', [estado(404)]),
  peticion('[funcional] PUT historial laboral (Administrador): 403', 'PUT', rutaH, 'tokenSupervisor', [estado(403)], historial),
  peticion('[funcional] PUT historial laboral con salario fuera de rango (Asesor 1): 400', 'PUT', rutaH, 'tokenAsesor1', [estado(400)], historial.replace('18500.5', '100000000')),
  peticion('[funcional] PUT ISSSTE (Asesor 1): crea', 'PUT', rutaI, 'tokenAsesor1', [
    estado(200),
    'const cuerpo = pm.response.json();',
    "pm.test('datos', () => { pm.expect(cuerpo.historial_laboral_id).to.eql(pm.collectionVariables.get('historialId')); pm.expect(cuerpo.anios_laborados).to.eql(18.5); });",
    "pm.collectionVariables.set('issteId', cuerpo.id);",
  ], issste),
  peticion('[funcional] PUT ISSSTE (Asesor 1): reemplaza, conserva el id y limpia lo no enviado', 'PUT', rutaI, 'tokenAsesor1', [
    estado(200),
    "pm.test('mismo id, años nulos', () => { const c = pm.response.json(); pm.expect(c.id).to.eql(pm.collectionVariables.get('issteId')); pm.expect(c.nss_issste).to.eql('999'); pm.expect(c.anios_laborados).to.eql(null); });",
  ], '{"nss_issste":"999","regimen_pensionario":"Ley 73"}'),
  peticion('[funcional] GET ISSSTE (Administrador): lo ve', 'GET', rutaI, 'tokenSupervisor', [estado(200)]),
  peticion('[funcional] PUT ISSSTE con nss de 21 caracteres (Asesor 1): 400', 'PUT', rutaI, 'tokenAsesor1', [estado(400)], '{"nss_issste":"123456789012345678901","regimen_pensionario":"X"}'),
  peticion('[funcional] PUT ISSSTE (Administrador): 403', 'PUT', rutaI, 'tokenSupervisor', [estado(403)], issste),
];

const rechazos = [
  ['GET', `/clientes/${NULO}/historial-laboral`],
  ['PUT', `/clientes/${NULO}/historial-laboral`, historial],
  ['GET', `/clientes/${NULO}/historial-laboral/issste`],
  ['PUT', `/clientes/${NULO}/historial-laboral/issste`, issste],
].map(([metodo, ruta, cuerpo]) =>
  peticion(`[financiero] ${metodo} ${ruta.replace(NULO, ':clienteId')}`, metodo, ruta, 'tokenFinanciero', [estado(403)], cuerpo),
);

const derivada = {
  info: {
    name: 'H3GA — historial laboral e información ISSSTE (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 12 peticiones de la colección de pruebas integrales de Isaac (historial laboral e información ISSSTE del cliente), el login de sus 4 roles, el login y 4 pruebas de 403 del administrador financiero y un flujo funcional. Generada por scripts/postman/clientes-historial-issste/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global de la API permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: semilla ? [{ key: 'clienteId', value: semilla.clienteId }] : [],
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (historial laboral e ISSSTE)', item: matriz },
    { name: '11 Flujo de historial laboral e ISSSTE (nuevas de este repo)', item: funcional },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
console.log(`${salida}: ${total} peticiones (${matriz.length} de Isaac, ${logins.length + 1} de login, ${funcional.length} funcionales y ${rechazos.length} de 403 nuevas).`);
