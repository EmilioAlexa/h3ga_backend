// Deriva la sub-colección de Newman del login de compatibilidad de Ruta a partir de la colección de pruebas integrales de
// Isaac (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la
// colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/sesion-ruta/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json>
//
// Isaac inicia sesión con POST /auth/login; aquí esa ruta es la de Emilio y Finanzas (201, otro formato, no cambia), así que
// el login con el contrato de Isaac vive en POST /ruta/auth/login. Se conservan con sus pruebas, solo con la URL cambiada:
//   - 01 Acceso: los 4 logins (supervisor, asesor 1, asesor 2, auxiliar), el de contraseña incorrecta (401) y el de cuerpo
//     vacío (400), y GET /clientes sin token y con token inválido (401) apuntados a /ruta/clientes,
//   - 02 Matriz de acceso: POST /auth/login por rol ("pública").
// A las copias de los 4 logins se les agregan pruebas de este repo (rol de Ruta y expires_in); la colección de Isaac no se edita.
// Nuevas: el login del administrador financiero (403), que el token sirva en GET /ruta/clientes para cada rol, y que
// POST /auth/login (Emilio y Finanzas) siga igual (201, sin expires_in ni rol; el financiero sigue entrando).
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`. El ThrottlerGuard limita el
// login a 5 por minuto: corre Newman con --delay-request 12500.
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
const haciaRuta = (i, desde, hacia) => {
  const raw = url(i).replace(desde, hacia);
  return { ...i, request: { ...i.request, url: { raw, host: ['{{baseUrl}}'], path: raw.replace('{{baseUrl}}', '').split('/').filter(Boolean) } } };
};
const aLoginRuta = (i) => haciaRuta(i, '{{baseUrl}}/auth/login', '{{baseUrl}}/ruta/auth/login');
const aClientesRuta = (i) => haciaRuta(i, '{{baseUrl}}/clientes', '{{baseUrl}}/ruta/clientes');
const conPruebas = (i, extra) => ({ ...i, event: [...(i.event ?? []), { listen: 'test', script: { type: 'text/javascript', exec: extra } }] });

const acceso = carpeta('01 Acceso');
const ROL = { Supervisor: 'supervisor', 'Asesor 1': 'asesor', 'Asesor 2': 'asesor', Auxiliar: 'auxiliar' };
const logins = acceso
  .filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name))
  .map(aLoginRuta)
  .map((i) => {
    const quien = /\((.+)\)/.exec(i.name)[1];
    return conPruebas({ ...i, name: i.name.replace('/auth/login', '/ruta/auth/login') }, [
      "pm.test('expires_in es un entero positivo', () => pm.expect(pm.response.json().expires_in).to.be.a('number').and.above(0));",
      `pm.test('rol de Ruta ${ROL[quien]}', () => pm.expect(pm.response.json().usuario.rol).to.eql('${ROL[quien]}'));`,
      "pm.test('la respuesta solo trae access_token, expires_in y usuario', () => pm.expect(Object.keys(pm.response.json()).sort()).to.eql(['access_token', 'expires_in', 'usuario']));",
    ]);
  });
const resto = acceso
  .filter((i) => /^POST \/auth\/login (con contraseña incorrecta|sin cuerpo)$/.test(i.name))
  .map(aLoginRuta)
  .map((i) => ({ ...i, name: i.name.replace('/auth/login', '/ruta/auth/login') }));
const sinToken = acceso.filter((i) => /^GET \/clientes (sin token|con token inválido)$/.test(i.name)).map(aClientesRuta);
const matriz = carpeta('02 Matriz de acceso')
  .filter((i) => i.request.method === 'POST' && /\{\{baseUrl\}\}\/auth\/login$/.test(url(i)))
  .map(aLoginRuta);

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('logins', logins, 4);
verificar('login incorrecto y sin cuerpo', resto, 2);
verificar('sin token', sinToken, 2);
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

const credenciales = (quien) => `{"correo_electronico":"{{${quien}Correo}}","contrasena":"{{${quien}Contrasena}}"}`;
const tokenSirve = (rol, token) =>
  peticion(`[funcional] GET /ruta/clientes con el token del login de Ruta (${rol}): lo acepta el guard`, 'GET', '/ruta/clientes', token, [estado(200), "pm.test('arreglo plano', () => pm.expect(pm.response.json()).to.be.an('array'));"]);

const funcional = [
  tokenSirve('Asesor 1', 'tokenAsesor1'),
  tokenSirve('Auxiliar', 'tokenAuxiliar'),
  tokenSirve('Supervisor', 'tokenSupervisor'),
  peticion('[funcional] GET /auth/me con el token del login de Ruta (Supervisor): rol administrador', 'GET', '/auth/me', 'tokenSupervisor', [
    estado(200),
    "pm.test('es el administrador', () => pm.expect(pm.response.json().roles.nombre).to.eql('administrador'));",
  ]),
  peticion('[funcional] POST /auth/login (Emilio y Finanzas, Supervisor) sigue igual: 201 y sin expires_in ni rol', 'POST', '/auth/login', null, [
    estado(201),
    'const c = pm.response.json();',
    "pm.test('solo access_token y usuario', () => pm.expect(Object.keys(c).sort()).to.eql(['access_token', 'usuario']));",
    "pm.test('usuario con rol_id y sin rol', () => { pm.expect(c.usuario).to.have.property('rol_id'); pm.expect(c.usuario).to.not.have.property('rol'); });",
  ], credenciales('supervisor')),
  peticion('[funcional] POST /auth/login (Emilio y Finanzas, Administrador financiero) sigue entrando: 201', 'POST', '/auth/login', null, [estado(201)], credenciales('financiero')),
];

const rechazos = [
  peticion('[financiero] POST /ruta/auth/login con credenciales válidas: 403 sin token', 'POST', '/ruta/auth/login', null, [
    estado(403),
    "pm.test('sin access_token', () => pm.expect(pm.response.json()).to.not.have.property('access_token'));",
    "pm.test('mensaje', () => pm.expect(pm.response.json().message).to.eql('Tu rol no tiene acceso a Ruta.'));",
  ], credenciales('financiero')),
];

const derivada = {
  info: {
    name: 'H3GA — login de compatibilidad de Ruta (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 11 peticiones de la colección de pruebas integrales de Isaac (login y acceso, con la URL de POST /ruta/auth/login y GET /ruta/clientes), pruebas de rol y expires_in agregadas a las copias de los 4 logins, y 7 peticiones nuevas (token en rutas de Ruta, /auth/me, login de Emilio y Finanzas sin cambios y administrador financiero 403). Generada por scripts/postman/sesion-ruta/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El login tiene límite de 5 por minuto: corre Newman con --delay-request 12500.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [],
  item: [
    { name: '01 Acceso', item: [...logins, ...resto, ...sinToken] },
    { name: '02 Matriz de acceso (login público)', item: matriz },
    { name: '11 Token y login de Emilio (nuevas de este repo)', item: funcional },
    { name: '12 Administrador financiero (nueva de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
console.log(`${salida}: ${total} peticiones (${logins.length + resto.length + sinToken.length + matriz.length} de Isaac, ${funcional.length} funcionales y ${rechazos.length} de 403 nuevas).`);
