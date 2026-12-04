// Deriva la sub-colección de Newman del cambio de la contraseña propia a partir de la colección de pruebas integrales de Isaac
// (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la
// colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/sesion-contrasena/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json>
//
// Isaac cambia la contraseña con PATCH /auth/contrasena; aquí esa ruta no existe y el cambio vive en
// PATCH /ruta/auth/contrasena. Se conservan con sus pruebas, solo con la URL cambiada:
//   - 01 Acceso: los 4 logins (supervisor, asesor 1, asesor 2, auxiliar), que dan los tokens. Aquí POST /auth/login es el de
//     Emilio y responde 201 (el de Isaac 200): se acepta cualquiera de los dos en esas pruebas,
//   - 02 Matriz de acceso: PATCH por rol (asesor, auxiliar, supervisor: "supera los guards").
// Nuevas: el login del administrador financiero y su 403, el flujo del cambio (actual incorrecta 400, nueva igual 400, nueva
// corta 400, cambio 204, la vieja ya no entra, la nueva sí, y se restablece la inicial) y sin token 401.
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`. El flujo cambia y restablece
// la contraseña del asesor 1 sembrado, que el sembrador borra al limpiar. El cambio de contraseña y el login tienen un
// límite de 5 por minuto: corre Newman con --delay-request 12500.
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
const aceptar201 = (i) => ({
  ...i,
  event: (i.event ?? []).map((e) => ({ ...e, script: { ...e.script, exec: e.script.exec.map((l) => l.replace('oneOf([200])', 'oneOf([200, 201])')) } })),
});
const haciaRuta = (i) => {
  const raw = url(i).replace('{{baseUrl}}/auth/contrasena', '{{baseUrl}}/ruta/auth/contrasena');
  return { ...i, request: { ...i.request, url: { raw, host: ['{{baseUrl}}'], path: raw.replace('{{baseUrl}}', '').split('/').filter(Boolean) } } };
};

const logins = carpeta('01 Acceso')
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aceptar201);
const matriz = carpeta('02 Matriz de acceso').filter((i) => i.request.method === 'PATCH' && /\{\{baseUrl\}\}\/auth\/contrasena$/.test(url(i))).map(haciaRuta);

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('logins', logins, 4);
verificar('02 Matriz de acceso', matriz, 3);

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

const NUEVA = 'Nueva-newman-ficticia-2026';
const ruta = '/ruta/auth/contrasena';
const cambio = (actual, nueva) => `{"contrasena_actual":"${actual}","contrasena_nueva":"${nueva}"}`;
const entrar = (contrasena) => `{"correo_electronico":"{{asesor1Correo}}","contrasena":"${contrasena}"}`;

const funcional = [
  peticion('[funcional] PATCH con la actual incorrecta (Asesor 1): 400, no 401', 'PATCH', ruta, 'tokenAsesor1', [
    estado(400),
    "pm.test('mensaje', () => pm.expect(pm.response.json().message).to.eql('La contraseña actual es incorrecta.'));",
  ], cambio('incorrecta-ficticia', NUEVA)),
  peticion('[funcional] PATCH con la nueva igual a la actual (Asesor 1): 400', 'PATCH', ruta, 'tokenAsesor1', [estado(400)], cambio('{{asesor1Contrasena}}', '{{asesor1Contrasena}}')),
  peticion('[funcional] PATCH con la nueva de 7 caracteres (Asesor 1): 400', 'PATCH', ruta, 'tokenAsesor1', [estado(400)], cambio('{{asesor1Contrasena}}', 'x'.repeat(7))),
  peticion('[funcional] PATCH con un campo extra (Asesor 1): 400', 'PATCH', ruta, 'tokenAsesor1', [estado(400)], `{"contrasena_actual":"{{asesor1Contrasena}}","contrasena_nueva":"${NUEVA}","usuario_id":"{{idAsesor1}}"}`),
  peticion('[funcional] PATCH sin token: 401', 'PATCH', ruta, null, [estado(401)], cambio('{{asesor1Contrasena}}', NUEVA)),
  peticion('[funcional] PATCH cambia la contraseña (Asesor 1): 204 sin cuerpo', 'PATCH', ruta, 'tokenAsesor1', [
    estado(204),
    "pm.test('sin cuerpo', () => pm.expect(pm.response.text()).to.eql(''));",
  ], cambio('{{asesor1Contrasena}}', NUEVA)),
  peticion('[funcional] POST /auth/login con la contraseña vieja (Asesor 1): 401', 'POST', '/auth/login', null, [estado(401)], entrar('{{asesor1Contrasena}}')),
  peticion('[funcional] POST /auth/login con la nueva (Asesor 1): entra', 'POST', '/auth/login', null, [
    estado(200, 201),
    "pm.collectionVariables.set('tokenAsesor1Nuevo', pm.response.json().access_token);",
  ], entrar(NUEVA)),
  peticion('[funcional] PATCH restablece la contraseña inicial (Asesor 1): 204', 'PATCH', ruta, 'tokenAsesor1Nuevo', [estado(204)], cambio(NUEVA, '{{asesor1Contrasena}}')),
  peticion('[funcional] POST /auth/login con la inicial (Asesor 1): entra otra vez', 'POST', '/auth/login', null, [estado(200, 201)], entrar('{{asesor1Contrasena}}')),
];

const rechazos = [
  peticion('[financiero] PATCH /ruta/auth/contrasena: 403', 'PATCH', ruta, 'tokenFinanciero', [estado(403)], cambio('{{financieroContrasena}}', NUEVA)),
];

const derivada = {
  info: {
    name: 'H3GA — cambio de la contraseña propia (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 7 peticiones de la colección de pruebas integrales de Isaac (los 4 logins y el PATCH de contraseña por rol de la matriz, con la URL de PATCH /ruta/auth/contrasena), el login del administrador financiero y 11 peticiones nuevas (flujo del cambio y 403 del financiero). Generada por scripts/postman/sesion-contrasena/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El login y el cambio de contraseña tienen límite de 5 por minuto: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [],
  item: [
    { name: '01 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (cambio de contraseña)', item: matriz },
    { name: '11 Cambio de la contraseña propia (nuevas de este repo)', item: funcional },
    { name: '12 Administrador financiero (nueva de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
console.log(`${salida}: ${total} peticiones (${logins.length + matriz.length} de Isaac, ${logins.length ? 1 : 0} de login nuevo, ${funcional.length} funcionales y ${rechazos.length} de 403 nuevas).`);
