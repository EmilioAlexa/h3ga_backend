// Sub-colección de Newman de «marcar un documento del cliente como recibido» y del dashboard con documentos sin estatus.
//
//   node scripts/postman/clientes-documentos-recibido/generar-coleccion.mjs <salida.json> [--semilla <semilla.json>]
//
// A diferencia de las demás sub-colecciones, esta NO se deriva peticiones de la colección de Isaac: PATCH
// /clientes/:clienteId/documentos/:documentoId/recibido es una ruta nueva de este repo (no existe en la colección de Isaac), así
// que todas las peticiones son nuevas y los logins los arma el propio generador con las variables del sembrador compartido
// (`scripts/postman/avisos/sembrar.mjs`: baseUrl, <rol>Correo, <rol>Contrasena). Con --semilla se fijan `clienteId` (cliente del
// asesor 1 con el auxiliar autorizado) y `clienteExistenteId` (cliente del asesor 2).
// El documento sin estatus se crea con la ruta de gestión documental (la deja en nulo); el que nace por_confirmar, con la subida de
// documentos del cliente. El archivo ficticio está en `archivos/documento-ficticio.pdf`: corre Newman con
// `--working-dir scripts/postman/clientes-documentos-recibido`.
import { readFileSync, writeFileSync } from 'node:fs';

const [salida, ...resto] = process.argv.slice(2);
if (!salida) throw new Error('Uso: generar-coleccion.mjs <salida.json> [--semilla <semilla.json>]');
const iSemilla = resto.indexOf('--semilla');
const semilla = iSemilla >= 0 ? JSON.parse(readFileSync(resto[iSemilla + 1], 'utf-8')) : null;

const prueba = (codigo) => [{ listen: 'test', script: { type: 'text/javascript', exec: codigo } }];
const estado = (...codigos) => `pm.test('estado ${codigos.join(' o ')}', () => pm.expect(pm.response.code).to.be.oneOf([${codigos.join(', ')}]));`;
const cabeceras = (token, json) => [...(token ? [{ key: 'Authorization', value: `Bearer {{${token}}}` }] : []), ...(json ? [{ key: 'Content-Type', value: 'application/json' }] : [])];
const url = (ruta) => ({ raw: `{{baseUrl}}${ruta}`, host: ['{{baseUrl}}'], path: ruta.split('/').filter(Boolean) });
const peticion = (nombre, metodo, ruta, token, codigo, cuerpo) => ({
  name: nombre,
  request: { method: metodo, header: cabeceras(token, !!cuerpo), url: url(ruta), ...(cuerpo ? { body: { mode: 'raw', raw: cuerpo } } : {}) },
  event: prueba(codigo),
});
const subida = (nombre, ruta, token, tipo, guardarEn, codigo) => ({
  name: nombre,
  request: {
    method: 'POST',
    header: cabeceras(token, false),
    url: url(ruta),
    body: { mode: 'formdata', formdata: [{ key: 'tipo_documento_id', value: String(tipo), type: 'text' }, { key: 'archivo', type: 'file', src: 'archivos/documento-ficticio.pdf' }] },
  },
  event: prueba([estado(201), 'const cuerpo = pm.response.json();', `pm.collectionVariables.set('${guardarEn}', cuerpo.id);`, ...codigo]),
});
const login = (nombre, clave, variable) =>
  peticion(`POST /auth/login (${nombre})`, 'POST', '/auth/login', null, [
    estado(200, 201),
    'const cuerpo = pm.response.json();',
    "pm.test('trae access_token', () => pm.expect(cuerpo.access_token).to.be.a('string').and.not.empty);",
    `pm.collectionVariables.set('${variable}', cuerpo.access_token);`,
  ], `{"correo_electronico":"{{${clave}Correo}}","contrasena":"{{${clave}Contrasena}}"}`);

const doc = (id) => `/clientes/{{clienteId}}/documentos/{{${id}}}`;
const recibido = (id) => `${doc(id)}/recibido`;
const dashboard = '/gestion/dashboard';
const FALSO = '00000000-0000-4000-8000-000000000000';
const estatusDe = (esperado) => [estado(200), `pm.test('estatus ${esperado}', () => pm.expect(pm.response.json().estatus).to.eql('${esperado}'));`];
const conteos = (si, porConfirmar) => [
  estado(200),
  'const d = pm.response.json();',
  `pm.test('documentos_por_estatus si=${si}, por_confirmar=${porConfirmar}', () => pm.expect(d.documentos_por_estatus).to.include({ si: ${si}, por_confirmar: ${porConfirmar} }));`,
  `pm.test('resumen.documentos_por_confirmar = ${porConfirmar}', () => pm.expect(d.resumen.documentos_por_confirmar).to.eql(${porConfirmar}));`,
  `pm.test('pendientes ${porConfirmar} y ninguno con estatus nulo', () => { pm.expect(d.total_documentos_pendientes).to.eql(${porConfirmar}); d.documentos_pendientes.forEach((p) => pm.expect(p.estatus).to.be.oneOf(['por_confirmar', 'no'])); });`,
];

const carpetas = [
  { name: '00 Acceso', item: [login('Asesor 1', 'asesor1', 'tokenAsesor1'), login('Asesor 2', 'asesor2', 'tokenAsesor2'), login('Auxiliar', 'auxiliar', 'tokenAuxiliar'), login('Supervisor', 'supervisor', 'tokenSupervisor'), login('Administrador financiero', 'financiero', 'tokenFinanciero')] },
  {
    name: '01 Preparación y dashboard con estatus nulo (B)',
    item: [
      subida('[preparar] POST documento por gestión documental (Asesor 1): queda sin estatus', '/gestion/documental/clientes/{{clienteId}}/documentos', 'tokenAsesor1', 1, 'documentoNuloId', ["pm.test('sin estatus en la base (se lee por_confirmar)', () => pm.expect(pm.response.json().estatus ?? 'por_confirmar').to.eql('por_confirmar'));"]),
      subida('[preparar] POST documento de cliente (Asesor 1): nace por_confirmar', '/clientes/{{clienteId}}/documentos', 'tokenAsesor1', 13, 'documentoPorConfirmarId', ["pm.test('nace por_confirmar', () => pm.expect(pm.response.json().estatus).to.eql('por_confirmar'));"]),
      peticion('[B] GET documento sin estatus: se lee como por_confirmar', 'GET', doc('documentoNuloId'), 'tokenAsesor1', estatusDe('por_confirmar')),
      peticion('[B] GET dashboard (Asesor 1): el nulo y el por_confirmar cuentan como por_confirmar', 'GET', dashboard, 'tokenAsesor1', conteos(0, 2)),
    ],
  },
  {
    name: '02 Permisos y errores de marcar recibido (A)',
    item: [
      peticion('[A] PATCH recibido sin token: 401', 'PATCH', recibido('documentoNuloId'), null, [estado(401)]),
      peticion('[A] PATCH recibido (Administrador financiero): 403', 'PATCH', recibido('documentoNuloId'), 'tokenFinanciero', [estado(403)]),
      peticion('[A] PATCH recibido (Supervisor/administrador): 403, solo lee', 'PATCH', recibido('documentoNuloId'), 'tokenSupervisor', [estado(403)]),
      peticion('[A] PATCH recibido (Asesor 2, cliente ajeno): 404', 'PATCH', recibido('documentoNuloId'), 'tokenAsesor2', [estado(404)]),
      peticion('[A] PATCH recibido con id de documento que no es UUID: 400', 'PATCH', '/clientes/{{clienteId}}/documentos/no-es-uuid/recibido', 'tokenAsesor1', [estado(400)]),
      peticion('[A] PATCH recibido de un documento inexistente: 404', 'PATCH', `/clientes/{{clienteId}}/documentos/${FALSO}/recibido`, 'tokenAsesor1', [estado(404)]),
      peticion('[A] GET documento: tras los rechazos sigue por_confirmar', 'GET', doc('documentoNuloId'), 'tokenAsesor1', estatusDe('por_confirmar')),
    ],
  },
  {
    name: '03 Marcar recibido (A)',
    item: [
      peticion('[A] PATCH recibido (Asesor 1) sobre el documento sin estatus: 200 y si', 'PATCH', recibido('documentoNuloId'), 'tokenAsesor1', [
        ...estatusDe('si'),
        "pm.test('no trae archivo_path', () => pm.expect(pm.response.json()).to.not.have.property('archivo_path'));",
      ]),
      peticion('[A] PATCH recibido otra vez: idempotente, 200 y si', 'PATCH', recibido('documentoNuloId'), 'tokenAsesor1', estatusDe('si')),
      peticion('[A] PATCH recibido (Auxiliar autorizado) sobre el por_confirmar: 200 y si', 'PATCH', recibido('documentoPorConfirmarId'), 'tokenAuxiliar', estatusDe('si')),
      peticion('[A] GET documento: queda si', 'GET', doc('documentoNuloId'), 'tokenAsesor1', estatusDe('si')),
      peticion('[A][B] GET dashboard (Asesor 1): los dos pasan de por_confirmar a si', 'GET', dashboard, 'tokenAsesor1', conteos(2, 0)),
    ],
  },
];

const derivada = {
  info: {
    name: 'H3GA — documento recibido y dashboard con estatus nulo (nueva de este repo)',
    description:
      'Sub-colección con peticiones nuevas de este repo: PATCH /clientes/:clienteId/documentos/:documentoId/recibido (permisos por rol, alcance, idempotencia) y el dashboard contando el estatus nulo como por_confirmar. No se deriva de la colección de Isaac (la ruta no existe allí). Generada por scripts/postman/clientes-documentos-recibido/generar-coleccion.mjs. El ThrottlerGuard global permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500 y --working-dir scripts/postman/clientes-documentos-recibido.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: semilla ? [{ key: 'clienteId', value: semilla.clienteId }, { key: 'clienteExistenteId', value: semilla.ids.clientes.find((id) => id !== semilla.clienteId) }] : [],
  item: carpetas,
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
console.log(`${salida}: ${carpetas.reduce((n, c) => n + c.item.length, 0)} peticiones nuevas.`);
