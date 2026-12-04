// Deriva la sub-colección de Newman de la lista, el expediente y la edición del F0 a partir de la colección de pruebas
// integrales de Isaac (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones).
// NO modifica la colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/clientes-lectura-edicion/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> --semilla <semilla.json>
//
// Isaac usa GET /clientes, GET /clientes/:id, POST /clientes y PATCH /clientes/:id; aquí esas rutas son de Emilio (no
// cambian), así que la lista, el expediente y la edición del F0 van en /ruta/clientes. Se conservan con sus pruebas, solo
// con la URL cambiada a /ruta/clientes:
//   - 01 Acceso: GET /clientes sin token y con token inválido,
//   - 02 Matriz de acceso: GET lista, GET :clienteId y PATCH :clienteId por rol (9; supervisor = administrador),
//   - 03 Clientes y etapas: los 3 catálogos, la cartera (lista del asesor 1), el alta (POST, con el apellido cambiado a
//     "LecturaNewman" para poder limpiarla), las 16 etapas y el GET del asesor 2 sobre un cliente ajeno (403/404),
//   - 10 Consultas clave: GET lista del asesor 1 y del supervisor y GET :id del asesor 1.
// NO incluye la reasignación de asesor (PATCH /clientes/:id/asesor y sus lecturas posteriores): queda fuera de alcance.
// Añade el login de los 4 roles de Isaac y, nuevas de este repo: el login del administrador financiero, la lista y el
// detalle por rol, la edición (200, 400 por CURP inválida, asesor_id o null, 403 del administrador y del auxiliar, 404 del
// asesor ajeno, 409 por CURP repetida), que no exista PATCH …/asesor (404), 403 del financiero y que GET y POST /clientes
// de Emilio sigan igual.
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`; con --semilla se fija
// `clienteSembradoId` (el cliente del asesor 1 con el auxiliar autorizado). La colección crea un cliente propio
// (apellido "LecturaNewman"): el README indica cómo borrarlo antes de limpiar lo sembrado.
import { readFileSync, writeFileSync } from 'node:fs';

const [entrada, salida, ...resto] = process.argv.slice(2);
if (!entrada || !salida) throw new Error('Uso: generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> --semilla <semilla.json>');
const iSemilla = resto.indexOf('--semilla');
const semilla = iSemilla >= 0 ? JSON.parse(readFileSync(resto[iSemilla + 1], 'utf-8')) : null;

const origen = JSON.parse(readFileSync(entrada, 'utf-8'));
const carpeta = (nombre) => {
  const c = origen.item.find((i) => i.name === nombre);
  if (!c) throw new Error(`No existe la carpeta "${nombre}" en la colección de Isaac.`);
  return c.item;
};
const url = (i) => (typeof i.request.url === 'string' ? i.request.url : i.request.url.raw);

// El login de esta API responde 201 (el de Isaac 200): se acepta cualquiera de los dos en esas pruebas.
const aceptar201 = (i) => ({
  ...i,
  event: (i.event ?? []).map((e) => ({ ...e, script: { ...e.script, exec: e.script.exec.map((l) => l.replace('oneOf([200])', 'oneOf([200, 201])')) } })),
});
// Misma petición de Isaac con la URL de la ruta del F0.
const haciaRuta = (i) => {
  const raw = url(i).replace('{{baseUrl}}/clientes', '{{baseUrl}}/ruta/clientes');
  return { ...i, request: { ...i.request, url: { raw, host: ['{{baseUrl}}'], path: raw.replace('{{baseUrl}}', '').split('/').filter(Boolean) } } };
};
// GET/POST/PATCH sobre /clientes o /clientes/:id (sin subrutas como etapas, asesor, auxiliares, historial...).
const esClientes = (i) => /\{\{baseUrl\}\}\/clientes(\/[^/]+)?$/.test(url(i)) && !/\/(etapas|asesor|auxiliares)$/.test(url(i));

const logins = carpeta('01 Acceso')
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aceptar201);
const sinToken = carpeta('01 Acceso').filter((i) => /^GET \/clientes (sin token|con token inválido)$/.test(i.name)).map(haciaRuta);
const matriz = carpeta('02 Matriz de acceso').filter((i) => esClientes(i) && i.request.method !== 'POST').map(haciaRuta);
const flujo = carpeta('03 Clientes y etapas');
const catalogos = flujo.filter((i) => /\/catalogos\/(regimenes|leyes-probables|afores)$/.test(url(i)));
const cartera = flujo.filter((i) => /^GET \/clientes del Asesor 1/.test(i.name)).map(haciaRuta);
const alta = flujo
  .filter((i) => i.request.method === 'POST' && /\/clientes$/.test(url(i)))
  .map(haciaRuta)
  .map((i) => ({
    ...i,
    name: 'POST /ruta/clientes (Asesor 1) crea el cliente con sus 16 etapas',
    request: { ...i.request, body: { ...i.request.body, raw: i.request.body.raw.replace('"apellido_paterno":"Integral"', '"apellido_paterno":"LecturaNewman"').replace('cliente.integral@', 'lectura.newman@') } },
  }));
const etapas = flujo.filter((i) => i.request.method === 'GET' && /16 etapas/.test(i.name));
const ajeno = flujo.filter((i) => /^GET \/clientes\/:id del Asesor 2/.test(i.name)).map(haciaRuta);
const consultas = carpeta('10 Consultas clave').filter((i) => /^GET \/clientes( |\/)/.test(i.name) && !/etapas/.test(i.name)).map(haciaRuta);

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('01 sin token', sinToken, 2);
verificar('02 Matriz de acceso', matriz, 9);
verificar('catálogos', catalogos, 3);
verificar('cartera', cartera, 1);
verificar('alta', alta, 1);
verificar('etapas', etapas, 1);
verificar('cliente ajeno', ajeno, 1);
verificar('10 Consultas clave', consultas, 3);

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

const CURP = 'LECT900515HQRXYZA1';
const lista = '/ruta/clientes';
const detalle = '/ruta/clientes/{{clienteId}}'; // el cliente que crea el alta de esta colección (asesor 1, sin auxiliar)
const sembrado = '/ruta/clientes/{{clienteSembradoId}}'; // el sembrado: asesor 1 con el auxiliar autorizado
const contiene = (variable, si) => `pm.test('${si ? 'incluye' : 'no incluye'} el cliente', () => pm.expect(pm.response.json().map((c) => c.id)).to.${si ? 'include' : 'not.include'}(pm.collectionVariables.get('${variable}')));`;

const funcional = [
  peticion('[funcional] GET /ruta/clientes (Asesor 1): arreglo plano con el cliente creado y su estado', 'GET', lista, 'tokenAsesor1', [
    estado(200),
    "pm.test('arreglo plano', () => pm.expect(pm.response.json()).to.be.an('array'));",
    contiene('clienteId', true),
    "pm.test('trae pausado', () => pm.response.json().forEach((c) => pm.expect(c.pausado).to.be.a('boolean')));",
  ]),
  peticion('[funcional] GET /ruta/clientes (Asesor 1): orden fecha_ingreso descendente', 'GET', lista, 'tokenAsesor1', [
    estado(200),
    "pm.test('orden descendente por fecha', () => { const f = pm.response.json().map((c) => c.fecha_ingreso).filter((x) => x); pm.expect(f).to.eql([...f].sort().reverse()); });",
  ]),
  peticion('[funcional] GET /ruta/clientes (Asesor 2): no ve los del asesor 1', 'GET', lista, 'tokenAsesor2', [
    estado(200),
    contiene('clienteId', false),
    contiene('clienteSembradoId', false),
  ]),
  peticion('[funcional] GET /ruta/clientes (Auxiliar): solo el autorizado', 'GET', lista, 'tokenAuxiliar', [
    estado(200),
    contiene('clienteSembradoId', true),
    contiene('clienteId', false),
  ]),
  peticion('[funcional] GET /ruta/clientes (Administrador): ve ambos', 'GET', lista, 'tokenSupervisor', [
    estado(200),
    contiene('clienteSembradoId', true),
    contiene('clienteId', true),
  ]),
  peticion('[funcional] GET expediente (Asesor 1): campos del F0 y fechas AAAA-MM-DD', 'GET', detalle, 'tokenAsesor1', [
    estado(200),
    'const c = pm.response.json();',
    "pm.test('asesor_id es el del token', () => pm.expect(c.asesor_id).to.eql(pm.collectionVariables.get('idAsesor1')));",
    "pm.test('fechas con formato AAAA-MM-DD', () => { pm.expect(c.fecha_ingreso).to.match(/^\\d{4}-\\d{2}-\\d{2}$/); pm.expect(c.fecha_nacimiento).to.eql('1970-05-17'); });",
    "pm.test('campos del F0', () => ['telefono', 'regimen_id', 'afore_id', 'objetivo_cliente', 'semanas_imss_reconocidas'].forEach((k) => pm.expect(c).to.have.property(k)));",
  ]),
  peticion('[funcional] GET expediente (Administrador): 200', 'GET', detalle, 'tokenSupervisor', [estado(200)]),
  peticion('[funcional] GET expediente (Auxiliar autorizado): 200', 'GET', sembrado, 'tokenAuxiliar', [estado(200)]),
  peticion('[funcional] GET expediente (Auxiliar, cliente que no tiene autorizado): 404', 'GET', detalle, 'tokenAuxiliar', [estado(404)]),
  peticion('[funcional] PATCH (Asesor 1): actualiza campos y devuelve el cliente', 'PATCH', detalle, 'tokenAsesor1', [
    estado(200),
    "pm.test('campos nuevos', () => { const c = pm.response.json(); pm.expect(c.nombre).to.eql('Editada'); pm.expect(c.telefono).to.eql('9991112222'); });",
    "pm.test('asesor_id intacto', () => pm.expect(pm.response.json().asesor_id).to.eql(pm.collectionVariables.get('idAsesor1')));",
  ], '{"nombre":"Editada","telefono":"9991112222"}'),
  peticion('[funcional] GET expediente (Asesor 1): conserva el cambio', 'GET', detalle, 'tokenAsesor1', [
    estado(200),
    "pm.test('nombre guardado', () => pm.expect(pm.response.json().nombre).to.eql('Editada'));",
  ]),
  peticion('[funcional] PATCH con CURP inválida (Asesor 1): 400', 'PATCH', detalle, 'tokenAsesor1', [estado(400)], '{"curp":"CURP-INVALIDA"}'),
  peticion('[funcional] PATCH con asesor_id (Asesor 1): 400, no hay reasignación', 'PATCH', detalle, 'tokenAsesor1', [estado(400)], '{"asesor_id":"{{idAsesor1}}"}'),
  peticion('[funcional] PATCH con un campo en null (Asesor 1): 400', 'PATCH', detalle, 'tokenAsesor1', [estado(400)], '{"nombre":null}'),
  peticion('[funcional] PATCH (Administrador): 403', 'PATCH', detalle, 'tokenSupervisor', [estado(403)], '{"nombre":"X"}'),
  peticion('[funcional] PATCH (Auxiliar autorizado): 403', 'PATCH', sembrado, 'tokenAuxiliar', [estado(403)], '{"nombre":"X"}'),
  peticion('[funcional] PATCH (Asesor 2, cliente ajeno): 404', 'PATCH', detalle, 'tokenAsesor2', [estado(404)], '{"nombre":"X"}'),
  peticion('[funcional] PATCH CURP válida (Asesor 1): 200', 'PATCH', detalle, 'tokenAsesor1', [
    estado(200),
    `pm.test('CURP guardada', () => pm.expect(pm.response.json().curp).to.eql('${CURP}'));`,
  ], `{"curp":"${CURP}"}`),
  peticion('[funcional] PATCH de la misma CURP en otro cliente (Asesor 1): 409', 'PATCH', sembrado, 'tokenAsesor1', [
    estado(409),
    "pm.test('mensaje', () => pm.expect(pm.response.json().message).to.eql('Ya existe un cliente con esa CURP.'));",
  ], `{"curp":"${CURP}"}`),
  peticion('[funcional] PATCH de la misma CURP en minúsculas (Asesor 1): 409', 'PATCH', sembrado, 'tokenAsesor1', [estado(409)], `{"curp":"${CURP.toLowerCase()}"}`),
  peticion('[funcional] PATCH de la propia CURP (Asesor 1): 200', 'PATCH', detalle, 'tokenAsesor1', [estado(200)], `{"curp":"${CURP}","ocupacion":"Docente"}`),
  peticion('[funcional] PATCH …/asesor (Administrador): 404, la reasignación no existe', 'PATCH', `${detalle}/asesor`, 'tokenSupervisor', [estado(404)], '{"asesor_id":"{{idAsesor1}}"}'),
  peticion('[funcional] GET /clientes (Emilio, Administrador) sigue paginado', 'GET', '/clientes', 'tokenSupervisor', [
    estado(200),
    "pm.test('objeto paginado con data', () => { const c = pm.response.json(); pm.expect(c).to.be.an('object'); pm.expect(c.data).to.be.an('array'); });",
  ]),
  peticion('[funcional] POST /clientes (alta mínima de Emilio, Asesor 1) sigue igual: 201', 'POST', '/clientes', 'tokenAsesor1', [
    estado(201),
  ], '{"nombre":"Minimo","apellido_paterno":"LecturaNewman","correo_electronico":"lectura.newman.min@ejemplo.test"}'),
];

const rechazos = [
  ['GET', lista],
  ['GET', '/ruta/clientes/00000000-0000-4000-8000-000000000000'],
  ['PATCH', '/ruta/clientes/00000000-0000-4000-8000-000000000000', '{"nombre":"X"}'],
].map(([metodo, ruta, cuerpo]) => peticion(`[financiero] ${metodo} ${ruta.replace('00000000-0000-4000-8000-000000000000', ':clienteId')}`, metodo, ruta, 'tokenFinanciero', [estado(403)], cuerpo));

const derivada = {
  info: {
    name: 'H3GA — lista, expediente y edición del F0 (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 21 peticiones de la colección de pruebas integrales de Isaac (clientes: acceso, matriz, flujo y consultas clave, adaptadas a /ruta/clientes y sin la reasignación de asesor), el login de sus 4 roles, el login y 3 pruebas de 403 del administrador financiero y 24 peticiones nuevas. Generada por scripts/postman/clientes-lectura-edicion/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global de la API permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: semilla ? [{ key: 'clienteSembradoId', value: semilla.clienteId }] : [],
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero, ...sinToken] },
    { name: '02 Matriz de acceso (lista, expediente y edición)', item: matriz },
    { name: '03 Clientes y etapas', item: [...catalogos, ...cartera, ...alta, ...etapas, ...ajeno] },
    { name: '10 Consultas clave (clientes)', item: consultas },
    { name: '11 Lista, expediente y edición (nuevas de este repo)', item: funcional },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
const deIsaac = sinToken.length + matriz.length + catalogos.length + cartera.length + alta.length + etapas.length + ajeno.length + consultas.length;
console.log(`${salida}: ${total} peticiones (${deIsaac} de Isaac, ${logins.length + 1} de login, ${funcional.length} funcionales y ${rechazos.length} de 403 nuevas).`);
