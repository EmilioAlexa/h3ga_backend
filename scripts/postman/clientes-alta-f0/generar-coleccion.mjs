// Deriva la sub-colección de Newman del alta del F0 a partir de la colección de pruebas integrales de Isaac
// (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la
// colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/clientes-alta-f0/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json>
//
// Isaac da de alta con POST /clientes; aquí esa ruta es de Emilio (alta mínima, no cambia), así que el alta del F0 va en
// POST /ruta/clientes. Se conservan con sus pruebas, solo con la URL cambiada a /ruta/clientes:
//   - las 3 peticiones POST /clientes de "02 Matriz de acceso" (asesor supera los guards; auxiliar y supervisor 403),
//   - el flujo de "03 Clientes y etapas": los 3 catálogos que fijan regimenId, leyId y aforeId, el alta del asesor 1 (que
//     guarda clienteId; solo se cambia el apellido a "AltaNewman" para poder limpiarlo) y GET /clientes/:id/etapas con las
//     16 etapas en Por iniciar con avance 10.
// Añade el login de los 4 roles de Isaac y, nuevas de este repo: el login del administrador financiero, 403 del financiero,
// CURP inválida 400, CURP repetida 409 (también en minúsculas), régimen inexistente 400, un campo obligatorio faltante 400,
// un campo desconocido (referido_por_cliente_id) 400, el alta sin fecha_ingreso (la pone el servidor), y que POST /clientes
// (alta mínima de Emilio) y GET /clientes/:id sigan igual para el cliente creado.
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`. Esta colección sí crea
// clientes propios (apellido "AltaNewman"): el README indica cómo borrarlos antes de limpiar lo sembrado.
import { readFileSync, writeFileSync } from 'node:fs';

const [entrada, salida] = process.argv.slice(2);
if (!entrada || !salida) throw new Error('Uso: generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json>');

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
// Misma petición de Isaac con la URL del alta del F0.
const haciaRuta = (i) => {
  const raw = url(i).replace('{{baseUrl}}/clientes', '{{baseUrl}}/ruta/clientes');
  return { ...i, request: { ...i.request, url: { raw, host: ['{{baseUrl}}'], path: raw.replace('{{baseUrl}}', '').split('/').filter(Boolean) } } };
};

const logins = carpeta('01 Acceso')
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aceptar201);
const esAlta = (i) => i.request.method === 'POST' && /\/clientes$/.test(url(i));
const matriz = carpeta('02 Matriz de acceso').filter(esAlta).map(haciaRuta);
const flujo = carpeta('03 Clientes y etapas');
const catalogos = flujo.filter((i) => /\/catalogos\/(regimenes|leyes-probables|afores)$/.test(url(i)));
const alta = flujo.filter(esAlta).map(haciaRuta).map((i) => ({
  ...i,
  name: 'POST /ruta/clientes (Asesor 1) crea el cliente con sus 16 etapas',
  request: { ...i.request, body: { ...i.request.body, raw: i.request.body.raw.replace('"apellido_paterno":"Integral"', '"apellido_paterno":"AltaNewman"') } },
}));
const etapas = flujo.filter((i) => /\/clientes\/\{\{clienteId\}\}\/etapas$/.test(url(i)) && i.request.method === 'GET' && /16 etapas/.test(i.name));

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 3);
verificar('catálogos', catalogos, 3);
verificar('alta', alta, 1);
verificar('etapas', etapas, 1);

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

// Cuerpo del F0 con el apellido "AltaNewman" y las claves del catálogo de la corrida; `extra` pisa o añade campos y
// `sin` quita uno.
const f0 = (extra = {}, sin = null) => {
  const base = {
    nombre: 'Rosa', apellido_paterno: 'AltaNewman', apellido_materno: 'Ficticia', referido_por: 'Una amiga', telefono: '9990000000',
    fecha_ingreso: '2026-11-01', correo_electronico: 'alta.newman@ejemplo.test', fecha_nacimiento: '1970-05-17', estado_civil: 'casado',
    dependientes_economicos: 2, regimen_id: '{{regimenId}}', ley_probable_id: '{{leyId}}', semanas_imss_reconocidas: 500, tiene_issste: 'no',
    afore_id: '{{aforeId}}', observaciones_generales: 'Dato ficticio de prueba.', requiere_contadora: 'no', sexo: 'mujer', domicilio: 'Calle Ficticia 1',
    estado: 'Quintana Roo', subdelegacion_imss_probable: 'Subdelegación ficticia', cambio_afore: 'no', objetivo_cliente: 'pensionarse_asap', ...extra,
  };
  if (sin) delete base[sin];
  // Las claves del catálogo son variables de Postman: van sin comillas para que queden numéricas.
  return JSON.stringify(base).replace(/"(\{\{(?:regimenId|leyId|aforeId)\}\})"/g, '$1');
};
const CURP = 'NEWM900515HQRXYZA1';
const rutaAlta = '/ruta/clientes';

const funcional = [
  peticion('[funcional] POST /ruta/clientes con CURP inválida (Asesor 1): 400', 'POST', rutaAlta, 'tokenAsesor1', [estado(400)], f0({ curp: 'CURP-INVALIDA' })),
  peticion('[funcional] POST /ruta/clientes sin un campo obligatorio (Asesor 1): 400', 'POST', rutaAlta, 'tokenAsesor1', [estado(400)], f0({}, 'telefono')),
  peticion('[funcional] POST /ruta/clientes con referido_por_cliente_id (Asesor 1): 400, referido_por es solo texto', 'POST', rutaAlta, 'tokenAsesor1', [estado(400)], f0({ referido_por_cliente_id: '00000000-0000-4000-8000-000000000000' })),
  peticion('[funcional] POST /ruta/clientes con un régimen inexistente (Asesor 1): 400', 'POST', rutaAlta, 'tokenAsesor1', [
    estado(400),
    "pm.test('mensaje', () => pm.expect(pm.response.json().message).to.eql('El régimen, la ley probable o la AFORE indicados no existen.'));",
  ], f0({ regimen_id: 32000 })),
  peticion('[funcional] POST /ruta/clientes con CURP válida y sin fecha_ingreso (Asesor 1): 201, la fecha la pone el servidor', 'POST', rutaAlta, 'tokenAsesor1', [
    estado(201),
    'const cuerpo = pm.response.json();',
    "pm.test('asesor_id es el del token', () => pm.expect(cuerpo.asesor_id).to.eql(pm.collectionVariables.get('idAsesor1')));",
    "pm.test('fecha_ingreso con formato AAAA-MM-DD', () => pm.expect(cuerpo.fecha_ingreso).to.match(/^\\d{4}-\\d{2}-\\d{2}$/));",
    "pm.test('CURP guardada', () => pm.expect(cuerpo.curp).to.eql('" + CURP + "'));",
    "pm.collectionVariables.set('clienteCurpId', cuerpo.id);",
  ], f0({ curp: CURP }, 'fecha_ingreso')),
  peticion('[funcional] POST /ruta/clientes con la CURP repetida (Asesor 1): 409', 'POST', rutaAlta, 'tokenAsesor1', [
    estado(409),
    "pm.test('mensaje', () => pm.expect(pm.response.json().message).to.eql('Ya existe un cliente con esa CURP.'));",
  ], f0({ curp: CURP })),
  peticion('[funcional] POST /ruta/clientes con la CURP repetida en minúsculas (Asesor 1): 409', 'POST', rutaAlta, 'tokenAsesor1', [estado(409)], f0({ curp: CURP.toLowerCase() })),
  peticion('[funcional] POST /ruta/clientes (Asesor 2) con la CURP repetida de otro asesor: 409', 'POST', rutaAlta, 'tokenAsesor2', [estado(409)], f0({ curp: CURP })),
  peticion('[funcional] GET etapas del cliente con CURP (Asesor 1): 16 en Por iniciar', 'GET', '/clientes/{{clienteCurpId}}/etapas', 'tokenAsesor1', [
    estado(200),
    "pm.test('16 etapas', () => pm.expect(pm.response.json().etapas).to.have.lengthOf(16));",
  ]),
  peticion('[funcional] POST /clientes (alta mínima de Emilio, Asesor 1) sigue igual: 201 y sin etapas', 'POST', '/clientes', 'tokenAsesor1', [
    estado(201),
    "pm.collectionVariables.set('clienteMinimoId', pm.response.json().id);",
  ], '{"nombre":"Minimo","apellido_paterno":"AltaNewman","correo_electronico":"alta.newman.min@ejemplo.test"}'),
  peticion('[funcional] GET /clientes/:id (Emilio, Asesor 1) del cliente creado por la ruta F0: 200', 'GET', '/clientes/{{clienteCurpId}}', 'tokenAsesor1', [estado(200)]),
];

const rechazos = [peticion('[financiero] POST /ruta/clientes: 403', 'POST', rutaAlta, 'tokenFinanciero', [estado(403)], f0())];

const derivada = {
  info: {
    name: 'H3GA — alta del F0 (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 8 peticiones de la colección de pruebas integrales de Isaac (alta de cliente con el F0, adaptadas a POST /ruta/clientes: 3 de la matriz de acceso, los 3 catálogos, el alta y las 16 etapas), el login de sus 4 roles, el login y 1 prueba de 403 del administrador financiero y 11 peticiones nuevas. Generada por scripts/postman/clientes-alta-f0/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global de la API permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [],
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (alta del F0)', item: matriz },
    { name: '03 Alta del F0 y sus 16 etapas', item: [...catalogos, ...alta, ...etapas] },
    { name: '11 Flujo del alta (nuevas de este repo)', item: funcional },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
console.log(`${salida}: ${total} peticiones (${matriz.length + catalogos.length + alta.length + etapas.length} de Isaac, ${logins.length + 1} de login, ${funcional.length} funcionales y ${rechazos.length} de 403 nuevas).`);
