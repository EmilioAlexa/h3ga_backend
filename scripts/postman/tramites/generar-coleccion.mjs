// Deriva la sub-colección de Newman de los trámites (correcciones F2 y unificación de NSS F3) a partir de la colección de pruebas
// integrales de Isaac (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO
// modifica la colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/tramites/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Las 11 rutas de trámites de Isaac existen aquí con la misma URL, así que se conservan con sus pruebas sin cambiar la URL:
//   - 01 Acceso: los 4 logins (supervisor, asesor 1, asesor 2, auxiliar); aquí POST /auth/login responde 201 y se acepta 200 o 201,
//   - 02 Matriz de acceso: las 33 de trámites (11 rutas x asesor, auxiliar y supervisor; supervisor = administrador),
//   - 10 Consultas clave: GET /correcciones (Asesor 1).
// Nuevas: el flujo funcional de F2 y F3 (alta, validación del dato corregido, lectura, edición, unificación de NSS con sus
// secundarios, baja y el listado «Correcciones» que lo refleja), el alcance del asesor 2, el auxiliar y el administrador (403) y
// el administrador financiero (403 en las 11 rutas). El catálogo de tipos lo leen el asesor, el auxiliar y el administrador.
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`; con --semilla se fija `clienteId`
// (cliente del asesor 1 con el auxiliar autorizado) y `clienteExistenteId` (cliente del asesor 2).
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
const esTramite = (i) => /\/(correcciones|catalogos\/tipos-correccion)(\/|$)/.test(url(i));
const matriz = carpeta('02 Matriz de acceso').filter(esTramite);
const consulta = carpeta('10 Consultas clave').filter((i) => i.request.method === 'GET' && /\/correcciones$/.test(url(i)));

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 33);
verificar('10 Consultas clave', consulta, 1);

const prueba = (codigo) => [{ listen: 'test', script: { type: 'text/javascript', exec: codigo } }];
const estado = (...codigos) => `pm.test('estado ${codigos.join(' o ')}', () => pm.expect(pm.response.code).to.be.oneOf([${codigos.join(', ')}]));`;
const peticion = (nombre, metodo, ruta, token, codigo, cuerpo) => ({
  name: nombre,
  request: {
    method: metodo,
    header: [...(token ? [{ key: 'Authorization', value: `Bearer {{${token}}}` }] : []), ...(cuerpo !== undefined ? [{ key: 'Content-Type', value: 'application/json' }] : [])],
    url: { raw: `{{baseUrl}}${ruta}`, host: ['{{baseUrl}}'], path: ruta.split('/').filter(Boolean) },
    ...(cuerpo !== undefined ? { body: { mode: 'raw', raw: cuerpo } } : {}),
  },
  event: prueba(codigo),
});
const guarda = (variable, campo = 'id') => `pm.collectionVariables.set('${variable}', pm.response.json().${campo});`;

const loginFinanciero = peticion('POST /auth/login (Administrador financiero)', 'POST', '/auth/login', null, [
  estado(200, 201),
  'const cuerpo = pm.response.json();',
  "pm.test('trae access_token', () => pm.expect(cuerpo.access_token).to.be.a('string').and.not.empty);",
  "pm.collectionVariables.set('tokenFinanciero', cuerpo.access_token);",
], '{"correo_electronico":"{{financieroCorreo}}","contrasena":"{{financieroContrasena}}"}');

const C = '/clientes/{{clienteId}}/correcciones';
const U = (id) => `${C}/{{${id}}}/unificacion-nss`;
const CURP = 'PEPJ700517HQRRRN09';
const NSS_A = '12345678901';
const NSS_B = '10987654321';
const json = (o) => JSON.stringify(o);

const funcional = [
  peticion('[F2] GET /catalogos/tipos-correccion (Asesor 1): 12 tipos; guarda los ids de CURP, Otro y Unificación de NSS', 'GET', '/catalogos/tipos-correccion', 'tokenAsesor1', [
    estado(200),
    'const t = pm.response.json();',
    "pm.test('12 tipos con id y nombre, ordenados por id', () => { pm.expect(t).to.have.length(12); t.forEach((x) => pm.expect(Object.keys(x).sort()).to.eql(['id', 'nombre'])); pm.expect(t.map((x) => x.id)).to.eql([...t.map((x) => x.id)].sort((a, b) => a - b)); });",
    "const id = (n) => (t.find((x) => x.nombre === n) || {}).id;",
    "pm.collectionVariables.set('tipoCurpId', id('Corrección de CURP'));",
    "pm.collectionVariables.set('tipoOtroId', id('Otro'));",
    "pm.collectionVariables.set('tipoNssId', id('Unificación de NSS (Duplicidad / Multiplicidad)'));",
    "pm.test('están los tres tipos', () => ['tipoCurpId', 'tipoOtroId', 'tipoNssId'].forEach((k) => pm.expect(pm.collectionVariables.get(k)).to.be.a('number')));",
  ]),
  peticion('[F2] GET /catalogos/tipos-correccion (Auxiliar): 200', 'GET', '/catalogos/tipos-correccion', 'tokenAuxiliar', [estado(200)]),
  peticion('[F2] GET /clientes/:id/correcciones (Asesor 1): sin correcciones responde []', 'GET', C, 'tokenAsesor1', [estado(200), "pm.test('lista vacía', () => pm.expect(pm.response.json()).to.eql([]));"]),
  peticion('[F2] POST corrección CURP sin dato_correcto (Asesor 1): 400', 'POST', C, 'tokenAsesor1', [estado(400)], '{"tipo_correccion_id":{{tipoCurpId}}}'),
  peticion('[F2] POST corrección CURP con formato inválido (Asesor 1): 400', 'POST', C, 'tokenAsesor1', [estado(400)], '{"tipo_correccion_id":{{tipoCurpId}},"dato_correcto":"no-es-curp"}'),
  peticion('[F2] POST corrección con un tipo inexistente (Asesor 1): 400', 'POST', C, 'tokenAsesor1', [estado(400)], json({ tipo_correccion_id: 9999 })),
  peticion('[F2] POST corrección de tipo Otro (Asesor 1): 201 y dato_correcto libre', 'POST', C, 'tokenAsesor1', [
    estado(201),
    guarda('correccionOtraId'),
    "pm.test('campos', () => { const c = pm.response.json(); pm.expect(c.cliente_id).to.eql(pm.collectionVariables.get('clienteId')); pm.expect(c.observaciones).to.eql('Revisar el acta'); pm.expect(c.dato_correcto).to.eql(null); });",
  ], '{"tipo_correccion_id":{{tipoOtroId}},"observaciones":"Revisar el acta","tiempo_promedio":"15 días hábiles"}'),
  peticion('[F2] POST corrección CURP (Asesor 1): 201 con dato_correcto sin espacios', 'POST', C, 'tokenAsesor1', [
    estado(201),
    guarda('correccionCurpId'),
    `pm.test('dato_correcto recortado', () => pm.expect(pm.response.json().dato_correcto).to.eql('${CURP}'));`,
  ], `{"tipo_correccion_id":{{tipoCurpId}},"dato_actual":"ABCD000000HXXXXX00","dato_correcto":"  ${CURP}  "}`),
  peticion('[F3] POST corrección de unificación de NSS (Asesor 1): 201', 'POST', C, 'tokenAsesor1', [estado(201), guarda('correccionNssId')], '{"tipo_correccion_id":{{tipoNssId}}}'),
  peticion('[F2] GET /clientes/:id/correcciones (Asesor 1): las 3, en el orden de inserción', 'GET', C, 'tokenAsesor1', [
    estado(200),
    "pm.test('tres en orden', () => { const l = pm.response.json(); pm.expect(l.map((x) => x.id)).to.eql([pm.collectionVariables.get('correccionOtraId'), pm.collectionVariables.get('correccionCurpId'), pm.collectionVariables.get('correccionNssId')]); });",
  ]),
  peticion('[F2] GET corrección (Asesor 1): sus campos', 'GET', `${C}/{{correccionOtraId}}`, 'tokenAsesor1', [
    estado(200),
    "pm.test('campos', () => { const c = pm.response.json(); pm.expect(c.id).to.eql(pm.collectionVariables.get('correccionOtraId')); pm.expect(c.tiempo_promedio).to.eql('15 días hábiles'); });",
  ]),
  peticion('[F2] PATCH corrección (Asesor 1): cambia lo enviado y null borra', 'PATCH', `${C}/{{correccionOtraId}}`, 'tokenAsesor1', [
    estado(200),
    "pm.test('cambios', () => { const c = pm.response.json(); pm.expect(c.observaciones).to.eql('Acta revisada'); pm.expect(c.tiempo_promedio).to.eql(null); });",
  ], '{"observaciones":"Acta revisada","tiempo_promedio":null}'),
  peticion('[F2] PATCH corrección CURP con dato_correcto null (Asesor 1): 400', 'PATCH', `${C}/{{correccionCurpId}}`, 'tokenAsesor1', [estado(400)], '{"dato_correcto":null}'),
  peticion('[F2] PATCH con el tipo (Asesor 1): 400, el tipo no se cambia', 'PATCH', `${C}/{{correccionOtraId}}`, 'tokenAsesor1', [estado(400)], '{"tipo_correccion_id":{{tipoCurpId}}}'),
  peticion('[F2] GET corrección de otro id (Asesor 1): 404', 'GET', `${C}/00000000-0000-4000-8000-000000000001`, 'tokenAsesor1', [estado(404)]),
  peticion('[F2] GET corrección con un id que no es UUID (Asesor 1): 400', 'GET', `${C}/no-es-uuid`, 'tokenAsesor1', [estado(400)]),
  // F3
  peticion('[F3] GET unificación-nss sin detalle (Asesor 1): 404', 'GET', U('correccionNssId'), 'tokenAsesor1', [estado(404)]),
  peticion('[F3] GET secundarios sin detalle (Asesor 1): []', 'GET', `${U('correccionNssId')}/secundarios`, 'tokenAsesor1', [estado(200), "pm.test('vacía', () => pm.expect(pm.response.json()).to.eql([]));"]),
  peticion('[F3] POST secundario sin detalle (Asesor 1): 409', 'POST', `${U('correccionNssId')}/secundarios`, 'tokenAsesor1', [estado(409)], json({ nss: NSS_B })),
  peticion('[F3] PUT unificación-nss con NSS de 10 dígitos (Asesor 1): 400', 'PUT', U('correccionNssId'), 'tokenAsesor1', [estado(400)], json({ nss_principal_elegido: '1234567890', criterio_seleccion: 'antiguedad', etapa_institucional_actual: 'ingreso_validacion' })),
  peticion('[F3] PUT unificación-nss en una corrección que no es de NSS (Asesor 1): 400', 'PUT', U('correccionOtraId'), 'tokenAsesor1', [estado(400)], json({ nss_principal_elegido: NSS_A, criterio_seleccion: 'antiguedad', etapa_institucional_actual: 'ingreso_validacion' })),
  peticion('[F3] PUT unificación-nss (Asesor 1): 200', 'PUT', U('correccionNssId'), 'tokenAsesor1', [
    estado(200),
    `pm.test('detalle', () => { const d = pm.response.json(); pm.expect(d.correccion_id).to.eql(pm.collectionVariables.get('correccionNssId')); pm.expect(d.nss_principal_elegido).to.eql('${NSS_A}'); pm.expect(d.criterio_seleccion).to.eql('antiguedad'); pm.collectionVariables.set('unificacionId', d.id); });`,
  ], json({ nss_principal_elegido: NSS_A, criterio_seleccion: 'antiguedad', etapa_institucional_actual: 'ingreso_validacion' })),
  peticion('[F3] PUT unificación-nss otra vez (Asesor 1): idempotente, mismo id', 'PUT', U('correccionNssId'), 'tokenAsesor1', [
    estado(200),
    "pm.test('mismo detalle', () => { const d = pm.response.json(); pm.expect(d.id).to.eql(pm.collectionVariables.get('unificacionId')); pm.expect(d.criterio_seleccion).to.eql('vinculo_curp'); });",
  ], json({ nss_principal_elegido: NSS_A, criterio_seleccion: 'vinculo_curp', etapa_institucional_actual: 'dictaminacion_imss' })),
  peticion('[F3] GET unificación-nss (Asesor 1): el detalle', 'GET', U('correccionNssId'), 'tokenAsesor1', [estado(200), "pm.test('detalle', () => pm.expect(pm.response.json().etapa_institucional_actual).to.eql('dictaminacion_imss'));"]),
  peticion('[F3] POST secundario igual al principal (Asesor 1): 400', 'POST', `${U('correccionNssId')}/secundarios`, 'tokenAsesor1', [estado(400)], json({ nss: NSS_A })),
  peticion('[F3] POST secundario (Asesor 1): 201', 'POST', `${U('correccionNssId')}/secundarios`, 'tokenAsesor1', [
    estado(201),
    `pm.test('secundario', () => { const s = pm.response.json(); pm.expect(s.nss).to.eql('${NSS_B}'); pm.expect(s.unificacion_id).to.eql(pm.collectionVariables.get('unificacionId')); });`,
  ], json({ nss: NSS_B, observaciones: 'Duplicado' })),
  peticion('[F3] POST el mismo secundario (Asesor 1): 409', 'POST', `${U('correccionNssId')}/secundarios`, 'tokenAsesor1', [estado(409)], json({ nss: NSS_B })),
  peticion('[F3] PUT con el principal igual a un secundario (Asesor 1): 400', 'PUT', U('correccionNssId'), 'tokenAsesor1', [estado(400)], json({ nss_principal_elegido: NSS_B, criterio_seleccion: 'antiguedad', etapa_institucional_actual: 'ingreso_validacion' })),
  peticion('[F3] GET secundarios (Asesor 1): el único', 'GET', `${U('correccionNssId')}/secundarios`, 'tokenAsesor1', [
    estado(200),
    `pm.test('un secundario', () => { const l = pm.response.json(); pm.expect(l).to.have.length(1); pm.expect(l[0].nss).to.eql('${NSS_B}'); pm.expect(l[0].observaciones).to.eql('Duplicado'); });`,
  ]),
  // Listado
  peticion('[Correcciones] GET /correcciones (Asesor 1): el cliente aparece con F2 y F3 requeridas y F3 sin documentos', 'GET', '/correcciones', 'tokenAsesor1', [
    estado(200),
    "const r = pm.response.json();",
    "const c = r.clientes.find((x) => x.cliente_id === pm.collectionVariables.get('clienteId'));",
    "pm.test('el cliente aparece', () => pm.expect(c).to.be.an('object'));",
    "pm.test('tres fases en orden', () => pm.expect(c.fases.map((f) => f.numero_paso)).to.eql([2, 3, 4]));",
    "pm.test('F2 requiere con 2 correcciones; F3 requiere sin documentos; F4 no', () => { pm.expect(c.fases[0].requiere).to.eql(true); pm.expect(c.fases[0].correcciones).to.eql(2); pm.expect(c.fases[1].requiere).to.eql(true); pm.expect(c.fases[1].documentos_cargados).to.eql(0); pm.expect(c.fases[2].requiere).to.eql(false); });",
    "pm.test('resumen', () => { pm.expect(r.resumen.clientes_con_correcciones).to.be.at.least(1); pm.expect(r.resumen.documentos_por_subir).to.be.at.least(1); });",
  ]),
  peticion('[Correcciones] GET /correcciones (Asesor 2): no ve el cliente del asesor 1', 'GET', '/correcciones', 'tokenAsesor2', [
    estado(200),
    "pm.test('sin el cliente ajeno', () => pm.expect(pm.response.json().clientes.map((x) => x.cliente_id)).to.not.include(pm.collectionVariables.get('clienteId')));",
  ]),
  // Alcance
  peticion('[alcance] GET correcciones (Asesor 2, cliente ajeno): 404', 'GET', C, 'tokenAsesor2', [estado(404)]),
  peticion('[alcance] POST corrección (Asesor 2, cliente ajeno): 404', 'POST', C, 'tokenAsesor2', [estado(404)], '{"tipo_correccion_id":{{tipoOtroId}}}'),
  peticion('[alcance] PATCH corrección (Asesor 2, cliente ajeno): 404', 'PATCH', `${C}/{{correccionOtraId}}`, 'tokenAsesor2', [estado(404)], '{"observaciones":"x"}'),
  peticion('[alcance] GET unificación-nss (Asesor 2, cliente ajeno): 404', 'GET', U('correccionNssId'), 'tokenAsesor2', [estado(404)]),
  peticion('[alcance] GET correcciones (Auxiliar autorizado): 403', 'GET', C, 'tokenAuxiliar', [estado(403)]),
  peticion('[alcance] PATCH corrección (Auxiliar autorizado): 403', 'PATCH', `${C}/{{correccionOtraId}}`, 'tokenAuxiliar', [estado(403)], '{"observaciones":"x"}'),
  peticion('[alcance] GET correcciones (Administrador): 403', 'GET', C, 'tokenSupervisor', [estado(403)]),
  peticion('[alcance] DELETE corrección (Administrador): 403', 'DELETE', `${C}/{{correccionOtraId}}`, 'tokenSupervisor', [estado(403)]),
  // Baja
  peticion('[F2] DELETE corrección CURP (Asesor 1): 204', 'DELETE', `${C}/{{correccionCurpId}}`, 'tokenAsesor1', [estado(204)]),
  peticion('[F2] DELETE la misma corrección (Asesor 1): 404', 'DELETE', `${C}/{{correccionCurpId}}`, 'tokenAsesor1', [estado(404)]),
  peticion('[F3] DELETE corrección de unificación de NSS (Asesor 1): 204 con su detalle y secundarios', 'DELETE', `${C}/{{correccionNssId}}`, 'tokenAsesor1', [estado(204)]),
  peticion('[F3] GET unificación-nss tras borrar (Asesor 1): 404', 'GET', U('correccionNssId'), 'tokenAsesor1', [estado(404)]),
  peticion('[F2] DELETE corrección Otro (Asesor 1): 204', 'DELETE', `${C}/{{correccionOtraId}}`, 'tokenAsesor1', [estado(204)]),
  peticion('[F2] GET correcciones (Asesor 1): vuelve a estar vacía', 'GET', C, 'tokenAsesor1', [estado(200), "pm.test('vacía', () => pm.expect(pm.response.json()).to.eql([]));"]),
];

const NIL = '00000000-0000-4000-8000-000000000000';
const rutasFinanciero = [
  ['GET', '/correcciones'],
  ['GET', `/clientes/${NIL}/correcciones`],
  ['POST', `/clientes/${NIL}/correcciones`, '{}'],
  ['GET', `/clientes/${NIL}/correcciones/${NIL}`],
  ['PATCH', `/clientes/${NIL}/correcciones/${NIL}`, '{}'],
  ['DELETE', `/clientes/${NIL}/correcciones/${NIL}`],
  ['GET', `/clientes/${NIL}/correcciones/${NIL}/unificacion-nss`],
  ['PUT', `/clientes/${NIL}/correcciones/${NIL}/unificacion-nss`, '{}'],
  ['GET', `/clientes/${NIL}/correcciones/${NIL}/unificacion-nss/secundarios`],
  ['POST', `/clientes/${NIL}/correcciones/${NIL}/unificacion-nss/secundarios`, '{}'],
  ['GET', '/catalogos/tipos-correccion'],
].map(([metodo, ruta, cuerpo]) => peticion(`[financiero] ${metodo} ${ruta.replaceAll(NIL, ':id')}`, metodo, ruta, 'tokenFinanciero', [estado(403)], cuerpo));
verificar('financiero', rutasFinanciero, 11);

const variables = semilla
  ? [
      { key: 'clienteId', value: semilla.clienteId },
      { key: 'clienteExistenteId', value: semilla.ids.clientes.find((id) => id !== semilla.clienteId) },
    ]
  : [];

const derivada = {
  info: {
    name: 'H3GA — trámites: correcciones F2 y unificación de NSS F3 (derivada de la colección de Isaac)',
    description:
      `Sub-colección con 38 peticiones de la colección de pruebas integrales de Isaac (matriz de acceso de las 11 rutas de trámites, GET /correcciones de "10 Consultas clave" y login), el login del administrador financiero, ${funcional.length} peticiones funcionales nuevas y 11 de 403 del financiero. Generada por scripts/postman/tramites/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.`,
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: variables,
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (trámites)', item: matriz },
    { name: '10 Consultas clave (trámites)', item: consulta },
    { name: '11 Trámites: F2 y F3 (nuevas de este repo)', item: funcional },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rutasFinanciero },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
const deIsaac = logins.length + matriz.length + consulta.length;
console.log(`${salida}: ${total} peticiones (${deIsaac} de Isaac, 1 de login nuevo, ${funcional.length} funcionales y ${rutasFinanciero.length} de 403 nuevas).`);
