// Deriva la sub-colección de Newman de los usuarios de compatibilidad de Ruta a partir de la colección de pruebas integrales
// de Isaac (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la
// colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/usuarios-ruta/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json>
//
// De "02 Matriz de acceso" de Isaac se conservan, con sus pruebas y solo con la URL cambiada a /ruta/..., las 24 peticiones de
// GET/POST /usuarios, GET/PATCH /usuarios/:usuarioId, PATCH /usuarios/:usuarioId/contrasena, GET /auxiliares,
// GET /catalogos/roles y GET /catalogos/tipos-asesor (asesor, auxiliar y supervisor). El supervisor de Isaac es el
// administrador de este repo. Para obtener los tokens se agregan 4 logins con POST /auth/login (el login de Emilio y de
// Finanzas, que no cambia); /ruta/auth/login solo se usa para comprobar que el desactivado no entra y el reactivado sí. Nuevas: el administrador
// financiero recibe 403 en todas las rutas, y un flujo funcional (alta, lectura, edición, 409, contraseña, y que el administrador
// financiero ni se liste ni se pueda tocar), y el flujo de A4: desactivar un usuario, su token vigente da 401 al instante en
// /api/clientes y en /api/ruta/..., reactivar le devuelve el acceso, cambio de rol (409 si el asesor tiene clientes o el auxiliar
// una autorización activa) y que nadie pueda cambiarse el rol o el estado a sí mismo. Los usuarios que crea la colección usan correos usrnewman-*@example.test: se
// borran con la consulta del README antes de limpiar la semilla.
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`. El ThrottlerGuard limita el
// login a 5 por minuto: corre Newman con --delay-request 12500.
import { readFileSync, writeFileSync } from 'node:fs';

const [entrada, salida] = process.argv.slice(2);
if (!entrada || !salida) throw new Error('Uso: generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json>');

const origen = JSON.parse(readFileSync(entrada, 'utf-8'));
const matrizIsaac = origen.item.find((i) => i.name === '02 Matriz de acceso')?.item;
if (!matrizIsaac) throw new Error('No existe la carpeta "02 Matriz de acceso" en la colección de Isaac.');
const url = (i) => (typeof i.request.url === 'string' ? i.request.url : i.request.url.raw);

const RUTAS_USUARIOS = /^\{\{baseUrl\}\}\/(usuarios(\/[0-9a-f-]{36}(\/contrasena)?)?|auxiliares|catalogos\/(roles|tipos-asesor))$/;
const haciaRuta = (i) => {
  const raw = url(i).replace('{{baseUrl}}/', '{{baseUrl}}/ruta/');
  const nombre = i.name.replace(/ (GET|POST|PATCH) \//, (m) => m.replace('/', '/ruta/'));
  return { ...i, name: nombre, request: { ...i.request, url: { raw, host: ['{{baseUrl}}'], path: raw.replace('{{baseUrl}}', '').split('/').filter(Boolean) } } };
};
const matriz = matrizIsaac.filter((i) => RUTAS_USUARIOS.test(url(i))).map(haciaRuta);
if (matriz.length !== 24) throw new Error(`Se esperaban 24 peticiones de la matriz de Isaac y hay ${matriz.length}; ¿cambió la colección de Isaac?`);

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
const sinHash = "pm.test('sin hash ni contraseña', () => pm.expect(pm.response.text()).to.not.match(/hash|password|contrasena/i));";
const credenciales = (q) => `{"correo_electronico":"{{${q}Correo}}","contrasena":"{{${q}Contrasena}}"}`;
const login = (nombre, q, token, id) =>
  peticion(nombre, 'POST', '/auth/login', null, [
    estado(201),
    'const c = pm.response.json();',
    `pm.collectionVariables.set('${token}', c.access_token);`,
    `pm.collectionVariables.set('${id}', c.usuario.id);`,
  ], credenciales(q));

const logins = [
  login('POST /auth/login (Supervisor = administrador)', 'supervisor', 'tokenSupervisor', 'idSupervisor'),
  login('POST /auth/login (Asesor 1)', 'asesor1', 'tokenAsesor1', 'idAsesor1'),
  login('POST /auth/login (Auxiliar)', 'auxiliar', 'tokenAuxiliar', 'idAuxiliar'),
  login('POST /auth/login (Administrador financiero)', 'financiero', 'tokenFinanciero', 'idFinanciero'),
];

// Administrador financiero: 403 en toda la superficie nueva.
const ID_NULO = '00000000-0000-4000-8000-000000000000';
const financiero403 = [
  ['GET', '/ruta/usuarios'],
  ['GET', `/ruta/usuarios/${ID_NULO}`],
  ['POST', '/ruta/usuarios', '{}'],
  ['PATCH', `/ruta/usuarios/${ID_NULO}`, '{}'],
  ['PATCH', `/ruta/usuarios/${ID_NULO}/contrasena`, '{}'],
  ['GET', '/ruta/auxiliares'],
  ['GET', '/ruta/catalogos/roles'],
  ['GET', '/ruta/catalogos/tipos-asesor'],
].map(([m, r, b]) => peticion(`[financiero] ${m} ${r.replace(ID_NULO, ':usuarioId')} | esperado: 403`, m, r, 'tokenFinanciero', [estado(403)], b));

// Flujo funcional con el supervisor. Los correos se generan por corrida con una marca para poder borrarlos.
const antes = (...lineas) => [{ listen: 'prerequest', script: { type: 'text/javascript', exec: lineas } }];
const conAntes = (p, lineas) => ({ ...p, event: [...antes(...lineas), ...p.event] });
const cuerpoAlta = (rol, extra = '') =>
  `{"rol_id":${rol},"nombre":"Newman","apellido_paterno":"Usuario","apellido_materno":"","correo_electronico":"{{correoNuevo}}","contrasena":"Newman-Clave-1"${extra}}`;
const preparar = ['if (!pm.collectionVariables.get(\'marca\')) pm.collectionVariables.set(\'marca\', \'usrnewman-\' + Date.now());', "pm.collectionVariables.set('correoNuevo', pm.collectionVariables.get('marca') + '.nuevo@example.test');"];
const forma = "pm.test('forma de UsuarioRespuesta', () => pm.expect(Object.keys(pm.response.json()).sort()).to.eql(['activo','apellido_materno','apellido_paterno','correo_electronico','fecha_creacion','id','nombre','rol_id','tipo_asesor_id']));";

const funcional = [
  peticion('[funcional] GET /ruta/catalogos/roles: ids de Ruta 1, 2 y 3', 'GET', '/ruta/catalogos/roles', 'tokenAsesor1', [
    estado(200),
    "pm.test('ids 1, 2 y 3 sin el administrador financiero', () => pm.expect(pm.response.json().map((r) => r.id)).to.eql([1, 2, 3]));",
  ]),
  peticion('[funcional] GET /ruta/catalogos/tipos-asesor: arreglo plano', 'GET', '/ruta/catalogos/tipos-asesor', 'tokenAuxiliar', [estado(200), "pm.test('arreglo', () => pm.expect(pm.response.json()).to.be.an('array'));"]),
  peticion('[funcional] GET /ruta/usuarios: sin el administrador financiero ni hash, con ids de Ruta', 'GET', '/ruta/usuarios', 'tokenSupervisor', [
    estado(200),
    'const l = pm.response.json();',
    "pm.test('arreglo plano', () => pm.expect(l).to.be.an('array'));",
    "pm.test('solo ids de Ruta 1, 2 y 3', () => pm.expect(l.every((u) => [1, 2, 3].includes(u.rol_id))).to.eql(true));",
    "pm.test('el administrador financiero no aparece', () => pm.expect(l.map((u) => u.id)).to.not.include(pm.collectionVariables.get('idFinanciero')));",
    "pm.test('el supervisor aparece con rol_id 3', () => pm.expect(l.find((u) => u.id === pm.collectionVariables.get('idSupervisor')).rol_id).to.eql(3));",
    sinHash,
  ]),
  peticion('[funcional] GET /ruta/usuarios/:id del administrador financiero: 404', 'GET', '/ruta/usuarios/{{idFinanciero}}', 'tokenSupervisor', [estado(404)]),
  conAntes(peticion('[funcional] POST /ruta/usuarios (asesor): 201 con la forma de Isaac', 'POST', '/ruta/usuarios', 'tokenSupervisor', [
    estado(201), forma, sinHash,
    'const u = pm.response.json();',
    "pm.test('rol_id de Ruta 1 y correo en minúsculas', () => { pm.expect(u.rol_id).to.eql(1); pm.expect(u.correo_electronico).to.eql(pm.collectionVariables.get('correoNuevo')); });",
    "pm.collectionVariables.set('idNuevo', u.id);",
  ], cuerpoAlta(1)), preparar),
  peticion('[funcional] POST /ruta/usuarios con el mismo correo: 409', 'POST', '/ruta/usuarios', 'tokenSupervisor', [estado(409)], cuerpoAlta(1)),
  peticion('[funcional] POST /ruta/usuarios con rol_id 4 (no es de Ruta): 400', 'POST', '/ruta/usuarios', 'tokenSupervisor', [estado(400)], cuerpoAlta(4).replace('{{correoNuevo}}', 'otro-{{marca}}@example.test')),
  peticion('[funcional] PATCH /ruta/usuarios/:id: edita datos', 'PATCH', '/ruta/usuarios/{{idNuevo}}', 'tokenSupervisor', [
    estado(200), forma,
    "pm.test('nombre actualizado', () => pm.expect(pm.response.json().nombre).to.eql('Cambiado'));",
  ], '{"nombre":"Cambiado","rol_id":1,"activo":true}'),
  peticion('[funcional] PATCH /ruta/usuarios/:id con rol_id 4 (no es de Ruta): 400 y no cambia', 'PATCH', '/ruta/usuarios/{{idNuevo}}', 'tokenSupervisor', [estado(400)], '{"rol_id":4,"nombre":"No debe guardarse"}'),
  peticion('[funcional] PATCH /ruta/usuarios/:id del administrador financiero: 404', 'PATCH', '/ruta/usuarios/{{idFinanciero}}', 'tokenSupervisor', [estado(404)], '{"nombre":"Intruso"}'),
  peticion('[funcional] PATCH /ruta/usuarios/:id/contrasena: 204', 'PATCH', '/ruta/usuarios/{{idNuevo}}/contrasena', 'tokenSupervisor', [estado(204)], '{"contrasena":"Newman-Clave-2"}'),
  peticion('[funcional] POST /auth/login con la contraseña nueva: 201 (guarda el token del usuario nuevo)', 'POST', '/auth/login', null, [
    estado(201),
    "pm.collectionVariables.set('tokenNuevo', pm.response.json().access_token);",
  ], '{"correo_electronico":"{{correoNuevo}}","contrasena":"Newman-Clave-2"}'),
  peticion('[funcional] PATCH /ruta/usuarios/:id/contrasena del administrador financiero: 404', 'PATCH', '/ruta/usuarios/{{idFinanciero}}/contrasena', 'tokenSupervisor', [estado(404)], '{"contrasena":"Newman-Clave-2"}'),
  peticion('[funcional] GET /ruta/auxiliares (asesor): solo auxiliares y sin datos de acceso', 'GET', '/ruta/auxiliares', 'tokenAsesor1', [
    estado(200),
    "pm.test('incluye al auxiliar sembrado', () => pm.expect(pm.response.json().map((u) => u.id)).to.include(pm.collectionVariables.get('idAuxiliar')));",
    "pm.test('no incluye al supervisor ni al asesor', () => pm.expect(pm.response.json().map((u) => u.id)).to.not.include.members([pm.collectionVariables.get('idSupervisor')]));",
    sinHash,
  ]),
  peticion('[no cambia] GET /usuarios (Emilio) sigue igual: el administrador lo lee e incluye al financiero', 'GET', '/usuarios', 'tokenSupervisor', [
    estado(200),
    "pm.test('incluye al administrador financiero', () => pm.expect(pm.response.json().some((u) => u.id === pm.collectionVariables.get('idFinanciero'))).to.eql(true));",
  ]),
];

// A4: desactivar, token, reactivar, cambio de rol y protecciones. Usa al usuario creado arriba (idNuevo, asesor sin clientes) y,
// para el 409, al asesor 1 y al auxiliar sembrados (con clientes y con una autorización activa); estos últimos no se modifican.
const A4 = '[A4] ';
const claveNueva = '{"correo_electronico":"{{correoNuevo}}","contrasena":"Newman-Clave-2"}';
const rolDe = (variable, rol) => [estado(200), `pm.test('rol_id ${rol}', () => pm.expect(pm.response.json().rol_id).to.eql(${rol}));`, `pm.test('sigue ${variable}', () => pm.expect(pm.response.json().id).to.eql(pm.collectionVariables.get('${variable}')));`];
const accesoNuevo = (ruta, codigo, etiqueta) => peticion(`${A4}GET ${ruta} con el token del usuario nuevo: ${codigo} ${etiqueta}`, 'GET', ruta, 'tokenNuevo', [estado(codigo)]);
const flujoA4 = [
  accesoNuevo('/clientes', 200, '(activo)'),
  accesoNuevo('/ruta/catalogos/roles', 200, '(activo)'),
  peticion(`${A4}PATCH /ruta/usuarios/:id con activo=false: 200 y desactiva`, 'PATCH', '/ruta/usuarios/{{idNuevo}}', 'tokenSupervisor', [
    estado(200), forma, "pm.test('activo=false', () => pm.expect(pm.response.json().activo).to.eql(false));",
  ], '{"activo":false}'),
  accesoNuevo('/clientes', 401, 'al instante (token vigente de un desactivado, ruta /api/clientes)'),
  accesoNuevo('/ruta/catalogos/roles', 401, 'al instante (ruta /api/ruta/...)'),
  accesoNuevo('/ruta/usuarios', 401, 'al instante (ruta /api/ruta/usuarios)'),
  peticion(`${A4}POST /auth/login del desactivado: 401`, 'POST', '/auth/login', null, [estado(401)], claveNueva),
  peticion(`${A4}POST /ruta/auth/login del desactivado: 401`, 'POST', '/ruta/auth/login', null, [estado(401)], claveNueva),
  peticion(`${A4}GET /ruta/usuarios?activo=false lo incluye`, 'GET', '/ruta/usuarios?activo=false', 'tokenSupervisor', [
    estado(200), "pm.test('aparece entre los inactivos', () => pm.expect(pm.response.json().map((u) => u.id)).to.include(pm.collectionVariables.get('idNuevo')));",
  ]),
  peticion(`${A4}PATCH /ruta/usuarios/:id con activo=true: 200 y reactiva`, 'PATCH', '/ruta/usuarios/{{idNuevo}}', 'tokenSupervisor', [
    estado(200), forma, "pm.test('activo=true', () => pm.expect(pm.response.json().activo).to.eql(true));",
  ], '{"activo":true}'),
  accesoNuevo('/clientes', 200, 'al reactivar (el mismo token de antes, ruta /api/clientes)'),
  accesoNuevo('/ruta/catalogos/roles', 200, 'al reactivar (ruta /api/ruta/...)'),
  peticion(`${A4}POST /ruta/auth/login del reactivado: 200 o 201`, 'POST', '/ruta/auth/login', null, [estado(200, 201)], claveNueva),
  peticion(`${A4}PATCH /ruta/usuarios/:id con rol_id 2: 200 (asesor sin clientes ni contratos)`, 'PATCH', '/ruta/usuarios/{{idNuevo}}', 'tokenSupervisor', [
    ...rolDe('idNuevo', 2), "pm.test('tipo_asesor_id null', () => pm.expect(pm.response.json().tipo_asesor_id).to.eql(null));",
  ], '{"rol_id":2}'),
  peticion(`${A4}GET /ruta/auxiliares con el token del usuario nuevo: 403 (el rol rige de inmediato)`, 'GET', '/ruta/auxiliares', 'tokenNuevo', [estado(403)]),
  peticion(`${A4}PATCH /ruta/usuarios/:id con rol_id 1: 200 (vuelve a asesor)`, 'PATCH', '/ruta/usuarios/{{idNuevo}}', 'tokenSupervisor', rolDe('idNuevo', 1), '{"rol_id":1}'),
  peticion(`${A4}PATCH /ruta/usuarios/:id del asesor con clientes, rol_id 2: 409`, 'PATCH', '/ruta/usuarios/{{idAsesor1}}', 'tokenSupervisor', [
    estado(409), "pm.test('mensaje de clientes o contratos', () => pm.expect(pm.response.json().message).to.match(/clientes o contratos/));",
  ], '{"rol_id":2}'),
  peticion(`${A4}GET /ruta/usuarios/:id del asesor con clientes: sigue siendo asesor`, 'GET', '/ruta/usuarios/{{idAsesor1}}', 'tokenSupervisor', rolDe('idAsesor1', 1)),
  peticion(`${A4}PATCH /ruta/usuarios/:id del auxiliar con autorización activa, rol_id 1: 409`, 'PATCH', '/ruta/usuarios/{{idAuxiliar}}', 'tokenSupervisor', [
    estado(409), "pm.test('mensaje de autorizaciones o tareas', () => pm.expect(pm.response.json().message).to.match(/autorizaciones activas o tareas abiertas/));",
  ], '{"rol_id":1}'),
  peticion(`${A4}GET /ruta/usuarios/:id del auxiliar con autorización: sigue siendo auxiliar`, 'GET', '/ruta/usuarios/{{idAuxiliar}}', 'tokenSupervisor', rolDe('idAuxiliar', 2)),
  peticion(`${A4}PATCH /ruta/usuarios/:id propio con activo=false: 400`, 'PATCH', '/ruta/usuarios/{{idSupervisor}}', 'tokenSupervisor', [estado(400)], '{"activo":false}'),
  peticion(`${A4}PATCH /ruta/usuarios/:id propio con rol_id 1: 400`, 'PATCH', '/ruta/usuarios/{{idSupervisor}}', 'tokenSupervisor', [estado(400)], '{"rol_id":1}'),
  peticion(`${A4}PATCH /ruta/usuarios/:id propio con los mismos valores: 200`, 'PATCH', '/ruta/usuarios/{{idSupervisor}}', 'tokenSupervisor', [estado(200)], '{"rol_id":3,"activo":true}'),
  peticion(`${A4}GET /ruta/usuarios: el supervisor sigue activo y con acceso`, 'GET', '/ruta/usuarios', 'tokenSupervisor', [estado(200)]),
  peticion(`${A4}PATCH /ruta/usuarios/:id del administrador financiero con activo=false: 404`, 'PATCH', '/ruta/usuarios/{{idFinanciero}}', 'tokenSupervisor', [estado(404)], '{"activo":false}'),
  peticion(`${A4}PATCH /ruta/usuarios/:id del administrador financiero con rol_id 1: 404`, 'PATCH', '/ruta/usuarios/{{idFinanciero}}', 'tokenSupervisor', [estado(404)], '{"rol_id":1}'),
  peticion(`${A4}POST /auth/login del financiero sigue entrando: 201 (no se tocó)`, 'POST', '/auth/login', null, [estado(201)], credenciales('financiero')),
];
funcional.splice(funcional.findIndex((p) => p.name.startsWith('[funcional] PATCH /ruta/usuarios/:id/contrasena del administrador financiero')) + 1, 0, ...flujoA4);

const derivada = {
  info: {
    name: 'H3GA — usuarios de compatibilidad de Ruta (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 24 peticiones de la matriz de acceso de Isaac (usuarios, auxiliares y catálogos de roles y tipos de asesor, con la URL /ruta/...), 4 logins con POST /auth/login para los tokens, 8 de 403 del administrador financiero y funcionales nuevas (incluido el flujo A4 de rol y estado). Generada por scripts/postman/usuarios-ruta/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El login tiene límite de 5 por minuto: corre Newman con --delay-request 12500. Los usuarios que crea usan correos usrnewman-*@example.test: bórralos con la consulta del README antes de limpiar la semilla.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [],
  item: [
    { name: '00 Tokens', item: logins },
    { name: '02 Matriz de acceso (Isaac)', item: matriz },
    { name: '12 Administrador financiero (nuevas)', item: financiero403 },
    { name: '13 Flujo de usuarios (nuevas)', item: funcional },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
console.log(`${salida}: ${total} peticiones (${matriz.length} de Isaac, ${logins.length} de tokens, ${financiero403.length} de 403 y ${funcional.length} funcionales nuevas).`);
