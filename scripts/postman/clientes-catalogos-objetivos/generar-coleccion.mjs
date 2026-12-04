// Deriva la sub-colección de Newman de los catálogos del F0 y los objetivos específicos del cliente a partir de la
// colección de pruebas integrales de Isaac (docs/pruebas-integrales/postman/coleccion.json en
// Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/clientes-catalogos-objetivos/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Conserva tal cual (con sus pruebas) 21 peticiones de Isaac:
//   - 18 de "02 Matriz de acceso": GET /catalogos/{regimenes,leyes-probables,afores,objetivos-especificos} y
//     GET/PUT /clientes/:clienteId/objetivos-especificos, por rol (supervisor = administrador de este repo),
//   - 3 de "03 Clientes y etapas": GET /catalogos/{regimenes,leyes-probables,afores} (con sus pruebas de datos).
// Añade el login de los 4 roles de Isaac y, nuevas de este repo: el login del administrador financiero, 6 pruebas de
// 403 del financiero y un flujo funcional de objetivos específicos (leer vacío, reemplazar, leer como administrador,
// auxiliar 403, id inexistente 400 sin cambiar nada, administrador 403 al escribir, vaciar y cliente ajeno 404).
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
const esCatalogo = (i) => /\/catalogos\/(regimenes|leyes-probables|afores|objetivos-especificos)$/.test(url(i));
const esObjetivos = (i) => /\/clientes\/[^/]+\/objetivos-especificos$/.test(url(i));

// El login de esta API responde 201 (el de Isaac 200): se acepta cualquiera de los dos en esas pruebas.
const aceptar201 = (i) => ({
  ...i,
  event: (i.event ?? []).map((e) => ({ ...e, script: { ...e.script, exec: e.script.exec.map((l) => l.replace('oneOf([200])', 'oneOf([200, 201])')) } })),
});
const logins = carpeta('01 Acceso')
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aceptar201);
const matriz = carpeta('02 Matriz de acceso').filter((i) => esCatalogo(i) || esObjetivos(i));
const catalogos = carpeta('03 Clientes y etapas').filter((i) => esCatalogo(i));

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 18);
verificar('03 Clientes y etapas', catalogos, 3);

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

const rutaObjetivos = '/clientes/{{clienteId}}/objetivos-especificos';
const funcional = [
  peticion('[funcional] GET /catalogos/objetivos-especificos (Asesor 1): guarda tres ids', 'GET', '/catalogos/objetivos-especificos', 'tokenAsesor1', [
    estado(200),
    'const cuerpo = pm.response.json();',
    "pm.test('trae al menos tres objetivos', () => pm.expect(cuerpo.length).to.be.at.least(3));",
    "pm.collectionVariables.set('objetivoA', cuerpo[0].id); pm.collectionVariables.set('objetivoB', cuerpo[1].id); pm.collectionVariables.set('objetivoC', cuerpo[2].id);",
  ]),
  peticion('[funcional] GET objetivos del cliente (Asesor 1): sin datos, lista vacía', 'GET', rutaObjetivos, 'tokenAsesor1', [
    estado(200),
    "pm.test('lista vacía', () => pm.expect(pm.response.json()).to.eql([]));",
  ]),
  peticion('[funcional] PUT objetivos (Asesor 1): reemplaza con dos', 'PUT', rutaObjetivos, 'tokenAsesor1', [
    estado(200),
    'const cuerpo = pm.response.json(); const a = Number(pm.collectionVariables.get("objetivoA")); const b = Number(pm.collectionVariables.get("objetivoB"));',
    "pm.test('devuelve los dos ordenados', () => pm.expect(cuerpo.map((o) => o.objetivo_id)).to.eql([a, b].sort((x, y) => x - y)));",
    "pm.test('son del cliente', () => cuerpo.forEach((o) => pm.expect(o.cliente_id).to.eql(pm.collectionVariables.get('clienteId'))));",
  ], '{"objetivo_ids":[{{objetivoB}},{{objetivoA}}]}'),
  peticion('[funcional] GET objetivos (Administrador): los ve', 'GET', rutaObjetivos, 'tokenSupervisor', [
    estado(200),
    "pm.test('dos objetivos', () => pm.expect(pm.response.json()).to.have.lengthOf(2));",
  ]),
  peticion('[funcional] GET objetivos (Auxiliar autorizado): 403', 'GET', rutaObjetivos, 'tokenAuxiliar', [estado(403)]),
  peticion('[funcional] GET objetivos (Asesor 2, cliente ajeno): 404', 'GET', rutaObjetivos, 'tokenAsesor2', [estado(404)]),
  peticion('[funcional] PUT objetivos (Administrador): 403', 'PUT', rutaObjetivos, 'tokenSupervisor', [estado(403)], '{"objetivo_ids":[{{objetivoC}}]}'),
  peticion('[funcional] PUT objetivos con un id inexistente (Asesor 1): 400', 'PUT', rutaObjetivos, 'tokenAsesor1', [estado(400)], '{"objetivo_ids":[{{objetivoC}},32000]}'),
  peticion('[funcional] GET objetivos: el conjunto anterior sigue intacto', 'GET', rutaObjetivos, 'tokenAsesor1', [
    estado(200),
    "pm.test('sigue habiendo dos', () => pm.expect(pm.response.json()).to.have.lengthOf(2));",
  ]),
  peticion('[funcional] PUT objetivos (Asesor 1): vaciar', 'PUT', rutaObjetivos, 'tokenAsesor1', [
    estado(200),
    "pm.test('lista vacía', () => pm.expect(pm.response.json()).to.eql([]));",
  ], '{"objetivo_ids":[]}'),
];

const rechazos = [
  ['GET', '/catalogos/regimenes'],
  ['GET', '/catalogos/leyes-probables'],
  ['GET', '/catalogos/afores'],
  ['GET', '/catalogos/objetivos-especificos'],
  ['GET', `/clientes/${NULO}/objetivos-especificos`],
  ['PUT', `/clientes/${NULO}/objetivos-especificos`, '{"objetivo_ids":[]}'],
].map(([metodo, ruta, cuerpo]) =>
  peticion(`[financiero] ${metodo} ${ruta.replace(NULO, ':clienteId')}`, metodo, ruta, 'tokenFinanciero', [estado(403)], cuerpo),
);

const derivada = {
  info: {
    name: 'H3GA — catálogos del F0 y objetivos específicos (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 21 peticiones de la colección de pruebas integrales de Isaac (catálogos del F0 y objetivos específicos del cliente), el login de sus 4 roles, el login y 6 pruebas de 403 del administrador financiero y un flujo funcional de objetivos. Generada por scripts/postman/clientes-catalogos-objetivos/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global de la API permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: semilla ? [{ key: 'clienteId', value: semilla.clienteId }] : [],
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (catálogos y objetivos)', item: matriz },
    { name: '03 Catálogos del F0', item: catalogos },
    { name: '11 Flujo de objetivos específicos (nuevas de este repo)', item: funcional },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
console.log(`${salida}: ${total} peticiones (${matriz.length + catalogos.length} de Isaac, ${logins.length + 1} de login, ${funcional.length} funcionales y ${rechazos.length} de 403 nuevas).`);
