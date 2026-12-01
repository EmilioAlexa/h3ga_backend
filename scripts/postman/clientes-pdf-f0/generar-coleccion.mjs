// Deriva la sub-colección de Newman del PDF del F0 a partir de la colección de pruebas integrales de Isaac
// (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la
// colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/clientes-pdf-f0/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Conserva tal cual (con sus pruebas) las 4 peticiones de "05 F0" (asesor 200, auxiliar autorizado 200, auxiliar de un
// cliente no autorizado 403/404 y sin token 401) y las 3 de "02 Matriz de acceso" de GET /clientes/:clienteId/
// diagnostico-inicial/pdf (supervisor = administrador de este repo). Añade el login de los 4 roles de Isaac y, nuevas de
// este repo: el login del administrador financiero, el PDF del administrador (200), el del asesor de otro cliente (404)
// y el del administrador financiero (403).
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs` (usuarios por rol, el
// cliente `clienteId` del asesor 1 con el auxiliar autorizado y otro cliente del asesor 2); con --semilla se fijan
// `clienteId` y `clienteExistenteId` (el cliente del asesor 2, sin autorización para el auxiliar).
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
const esPdf = (i) => /\/clientes\/[^/]+\/diagnostico-inicial\/pdf$/.test(url(i));

// El login de esta API responde 201 (el de Isaac 200): se acepta cualquiera de los dos en esas pruebas.
const aceptar201 = (i) => ({
  ...i,
  event: (i.event ?? []).map((e) => ({ ...e, script: { ...e.script, exec: e.script.exec.map((l) => l.replace('oneOf([200])', 'oneOf([200, 201])')) } })),
});
const logins = carpeta('01 Acceso')
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aceptar201);
const matriz = carpeta('02 Matriz de acceso').filter(esPdf);
const f0 = carpeta('05 F0');

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 3);
verificar('05 F0', f0, 4);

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
const esPdfValido = [
  "pm.test('content-type pdf', () => pm.expect(pm.response.headers.get('Content-Type')).to.include('application/pdf'));",
  "pm.test('empieza con %PDF-', () => pm.expect(pm.response.text().slice(0, 5)).to.eql('%PDF-'));",
];

const loginFinanciero = peticion('POST /auth/login (Administrador financiero)', 'POST', '/auth/login', null, [
  estado(200, 201),
  'const cuerpo = pm.response.json();',
  "pm.test('trae access_token', () => pm.expect(cuerpo.access_token).to.be.a('string').and.not.empty);",
  "pm.collectionVariables.set('tokenFinanciero', cuerpo.access_token);",
], '{"correo_electronico":"{{financieroCorreo}}","contrasena":"{{financieroContrasena}}"}');

const ruta = '/clientes/{{clienteId}}/diagnostico-inicial/pdf';
const nuevas = [
  peticion('GET F0 en PDF (Administrador)', 'GET', ruta, 'tokenSupervisor', [estado(200), ...esPdfValido]),
  peticion('GET F0 en PDF (Asesor 2, cliente ajeno): 404', 'GET', ruta, 'tokenAsesor2', [estado(404)]),
  peticion('GET F0 en PDF (Administrador financiero): 403', 'GET', ruta, 'tokenFinanciero', [estado(403)]),
];

const variables = semilla
  ? [
      { key: 'clienteId', value: semilla.clienteId },
      { key: 'clienteExistenteId', value: semilla.ids.clientes.find((id) => id !== semilla.clienteId) },
    ]
  : [];

const derivada = {
  info: {
    name: 'H3GA — PDF del F0 (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 7 peticiones de la colección de pruebas integrales de Isaac (PDF del formato F0: 4 de "05 F0" y 3 de la matriz de acceso), el login de sus 4 roles, el login del administrador financiero y 3 peticiones nuevas (administrador 200, asesor ajeno 404, financiero 403). Generada por scripts/postman/clientes-pdf-f0/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global de la API permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: variables,
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (PDF del F0)', item: matriz },
    { name: '05 F0', item: f0 },
    { name: '12 Administrador, ajeno y financiero (nuevas de este repo)', item: nuevas },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
console.log(`${salida}: ${total} peticiones (${matriz.length + f0.length} de Isaac, ${logins.length + 1} de login y ${nuevas.length} nuevas).`);
