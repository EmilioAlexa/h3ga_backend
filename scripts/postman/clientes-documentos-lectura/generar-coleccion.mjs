// Deriva la sub-colección de Newman de la lectura de documentos del cliente a partir de la colección de pruebas integrales de
// Isaac (docs/pruebas-integrales/postman/coleccion.json en Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la
// colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/clientes-documentos-lectura/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Las rutas de lectura de Isaac (GET /clientes/:id/documentos…, GET /catalogos/tipos-documento) existen aquí con la misma URL,
// así que se conservan con sus pruebas sin cambiar la URL:
//   - 01 Acceso: los 4 logins (supervisor, asesor 1, asesor 2, auxiliar); aquí POST /auth/login responde 201 y se acepta 200 o 201,
//   - 02 Matriz de acceso: las 12 de lectura (listar, obtener, descargar y catálogo, por rol; supervisor = administrador),
//   - 04 Documentos: "GET documentos de un cliente ajeno (auxiliar sin autorización)", "GET documentos del cliente: aparece el
//     subido", "GET documentos: el auxiliar autorizado ya los ve", "GET descargar documento: es un PDF" y "sin token".
// El documento de prueba se sube con la ruta de gestión documental de Emilio (POST /gestion/documental/clientes/:id/documentos;
// la subida de Isaac todavía no existe aquí) en lugar del POST de Isaac, y esa petición ya no exige estatus por_confirmar (el de
// gestión documental lo deja sin estatus; la lectura lo devuelve como por_confirmar). NO incluye la revisión (PATCH) ni la
// autorización de auxiliares: el cliente sembrado ya trae al auxiliar autorizado. Nuevas: obtener, alcance del asesor 2, datos
// del documento, que no haya rutas de escritura, el catálogo y 403 del administrador financiero.
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`; con --semilla se fijan `clienteId`
// (cliente del asesor 1 con el auxiliar autorizado) y `clienteExistenteId` (cliente del asesor 2). El archivo ficticio de la
// subida está en `archivos/documento-ficticio.pdf`; corre Newman con `--working-dir scripts/postman/clientes-documentos-lectura`.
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
const esLectura = (i) =>
  i.request.method === 'GET' && (/\/clientes\/[^/]+\/documentos(\/[^/]+(\/descargar)?)?$/.test(url(i)) || /\/catalogos\/tipos-documento$/.test(url(i)));
const matriz = carpeta('02 Matriz de acceso').filter(esLectura);
const docs = carpeta('04 Documentos');
const pick = (re) => docs.filter((i) => re.test(i.name));
const ajeno = pick(/^GET documentos de un cliente ajeno/);
const subida = docs
  .filter((i) => /^POST documento PDF ficticio/.test(i.name))
  .map((i) => {
    const raw = '{{baseUrl}}/gestion/documental/clientes/{{clienteId}}/documentos';
    return {
      ...i,
      name: 'POST documento PDF ficticio (Asesor 1) por gestión documental',
      request: { ...i.request, url: { raw, host: ['{{baseUrl}}'], path: ['gestion', 'documental', 'clientes', '{{clienteId}}', 'documentos'] } },
      event: i.event.map((e) => ({
        ...e,
        script: {
          ...e.script,
          exec: e.script.exec.map((l) =>
            l.includes('queda por confirmar y es PDF') ? "pm.test('es PDF', () => pm.expect(cuerpo.mime_type).to.eql('application/pdf'));" : l,
          ),
        },
      })),
    };
  });
const aparece = pick(/^GET documentos del cliente: aparece el subido$/);
const auxiliarVe = pick(/^GET documentos: el Auxiliar autorizado ya los ve$/);
const descargar = pick(/^GET descargar documento/);

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 12);
verificar('cliente ajeno', ajeno, 1);
verificar('subida', subida, 1);
verificar('aparece el subido', aparece, 1);
verificar('auxiliar autorizado', auxiliarVe, 1);
verificar('descargar', descargar, 2);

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

const lista = '/clientes/{{clienteId}}/documentos';
const uno = '/clientes/{{clienteId}}/documentos/{{documentoId}}';
const funcional = [
  peticion('[funcional] GET documentos (Asesor 1): arreglo plano, el subido nace por_confirmar y no trae archivo_path', 'GET', lista, 'tokenAsesor1', [
    estado(200),
    'const lista = pm.response.json();',
    "pm.test('arreglo plano', () => pm.expect(lista).to.be.an('array'));",
    "const d = lista.find((x) => x.id === pm.collectionVariables.get('documentoId'));",
    "pm.test('el subido está y es por_confirmar', () => { pm.expect(d).to.be.an('object'); pm.expect(d.estatus).to.eql('por_confirmar'); pm.expect(d.general).to.eql(true); });",
    "pm.test('sin archivo_path', () => pm.expect(pm.response.text()).to.not.include('archivo_path'));",
  ]),
  peticion('[funcional] GET documento (Asesor 1): los datos del documento', 'GET', uno, 'tokenAsesor1', [
    estado(200),
    "pm.test('datos', () => { const d = pm.response.json(); pm.expect(d.id).to.eql(pm.collectionVariables.get('documentoId')); pm.expect(d.cliente_id).to.eql(pm.collectionVariables.get('clienteId')); pm.expect(d.mime_type).to.eql('application/pdf'); });",
  ]),
  peticion('[funcional] GET documento (Administrador): 200', 'GET', uno, 'tokenSupervisor', [estado(200)]),
  peticion('[funcional] GET documento (Auxiliar autorizado): 200', 'GET', uno, 'tokenAuxiliar', [estado(200)]),
  peticion('[funcional] GET documentos (Asesor 2, cliente ajeno): 404', 'GET', lista, 'tokenAsesor2', [estado(404)]),
  peticion('[funcional] GET documento (Asesor 2, cliente ajeno): 404', 'GET', uno, 'tokenAsesor2', [estado(404)]),
  peticion('[funcional] GET descargar (Asesor 2, cliente ajeno): 404', 'GET', `${uno}/descargar`, 'tokenAsesor2', [estado(404)]),
  peticion('[funcional] GET descargar (Administrador): es un PDF adjunto', 'GET', `${uno}/descargar`, 'tokenSupervisor', [
    estado(200),
    "pm.test('adjunto', () => pm.expect(pm.response.headers.get('Content-Disposition')).to.include('attachment'));",
    "pm.test('es PDF', () => pm.expect(pm.response.text().slice(0, 5)).to.eql('%PDF-'));",
  ]),
  peticion('[funcional] GET documento con un id que no es UUID (Asesor 1): 400', 'GET', '/clientes/{{clienteId}}/documentos/no-es-uuid', 'tokenAsesor1', [estado(400)]),
  peticion('[funcional] PATCH documento (Asesor 2, cliente ajeno): la revisión existe pero respeta el alcance, 404', 'PATCH', uno, 'tokenAsesor2', [estado(404)], '{"estatus":"si"}'),
  peticion('[funcional] POST /clientes/:id/documentos (Asesor 1): la subida existe y sin archivo responde 400', 'POST', lista, 'tokenAsesor1', [estado(400)], '{}'),
  peticion('[funcional] GET /catalogos/tipos-documento (Asesor 1): los 17 tipos ordenados por id', 'GET', '/catalogos/tipos-documento', 'tokenAsesor1', [
    estado(200),
    "pm.test('17 tipos con id y nombre', () => { const t = pm.response.json(); pm.expect(t.length).to.be.at.least(17); t.forEach((x) => pm.expect(Object.keys(x).sort()).to.eql(['id', 'nombre'])); pm.expect(t.map((x) => x.id)).to.eql([...t.map((x) => x.id)].sort((a, b) => a - b)); });",
  ]),
];

const rechazos = [
  ['GET', lista],
  ['GET', '/clientes/00000000-0000-4000-8000-000000000000/documentos/00000000-0000-4000-8000-000000000000'],
  ['GET', '/clientes/00000000-0000-4000-8000-000000000000/documentos/00000000-0000-4000-8000-000000000000/descargar'],
  ['GET', '/catalogos/tipos-documento'],
].map(([metodo, ruta]) => peticion(`[financiero] ${metodo} ${ruta.replace(/00000000-0000-4000-8000-000000000000/g, ':id')}`, metodo, ruta, 'tokenFinanciero', [estado(403)]));

const variables = semilla
  ? [
      { key: 'clienteId', value: semilla.clienteId },
      { key: 'clienteExistenteId', value: semilla.ids.clientes.find((id) => id !== semilla.clienteId) },
    ]
  : [];

const derivada = {
  info: {
    name: 'H3GA — lectura de documentos del cliente (derivada de la colección de Isaac)',
    description:
      'Sub-colección con 22 peticiones de la colección de pruebas integrales de Isaac (lectura de documentos y catálogo de tipos: matriz de acceso, "04 Documentos" y login), el login del administrador financiero, 12 peticiones nuevas y 4 de 403 del financiero. El documento de prueba se sube con la ruta de gestión documental de Emilio. Generada por scripts/postman/clientes-documentos-lectura/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. El ThrottlerGuard global permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500 y --working-dir scripts/postman/clientes-documentos-lectura.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: variables,
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (lectura de documentos)', item: matriz },
    { name: '04 Documentos', item: [...ajeno, ...subida, ...aparece, ...auxiliarVe, ...descargar] },
    { name: '11 Lectura de documentos (nuevas de este repo)', item: funcional },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rechazos },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
const deIsaac = logins.length + matriz.length + ajeno.length + subida.length + aparece.length + auxiliarVe.length + descargar.length;
console.log(`${salida}: ${total} peticiones (${deIsaac} de Isaac, 1 de login nuevo, ${funcional.length} funcionales y ${rechazos.length} de 403 nuevas).`);
