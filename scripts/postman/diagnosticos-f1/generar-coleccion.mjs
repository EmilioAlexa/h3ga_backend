// Deriva la sub-colección de Newman del F1 por pasos (cabecera, catálogos, listas, recuperación de semanas, Modalidad 40 retroactiva y
// avance de la etapa 1) a partir de la colección de pruebas integrales de Isaac (docs/pruebas-integrales/postman/coleccion.json en
// Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/diagnosticos-f1/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Las rutas del F1 de este lote existen aquí con la misma URL, así que se conservan con sus pruebas sin cambiar la URL:
//   - 01 Acceso: los 4 logins (supervisor, asesor 1, asesor 2, auxiliar); aquí POST /auth/login responde 201 y se acepta 200 o 201,
//   - 02 Matriz de acceso: las 111 de las 37 rutas de este lote (3 de la cabecera, 22 de las 11 listas, 4 de recuperación y retroactivo y
//     8 catálogos; x asesor, auxiliar y supervisor = administrador),
//   - 06 F1 por pasos: los pasos que usan solo rutas de este lote (cabecera, listas, recuperación, retroactivo y la lectura de la etapa 1).
//     Quedan fuera los de patrimonial, escenarios, plan de acción, periodos y PDF, que son de otros lotes.
// Nuevas: lo que Isaac no prueba en este lote (lectura vacía, duplicado, fechas, null que borra, listas que reemplazan, catálogo
// inexistente, el campo de la regla D3 pendiente, alcance del asesor 2, el auxiliar y el administrador) y 403 del administrador financiero.
//
// Los datos y las credenciales de la corrida los siembra `scripts/postman/avisos/sembrar.mjs`; con --semilla se fijan `clienteId`
// (cliente del asesor 1 con el auxiliar autorizado) y `clienteExistenteId` (cliente del asesor 2).
import { readFileSync, writeFileSync } from 'node:fs';

const [entrada, salida, ...resto] = process.argv.slice(2);
if (!entrada || !salida) throw new Error('Uso: generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]');
const iSemilla = resto.indexOf('--semilla');
const semilla = iSemilla >= 0 ? JSON.parse(readFileSync(resto[iSemilla + 1], 'utf-8')) : null;

const origen = JSON.parse(readFileSync(entrada, 'utf-8'));
const carpeta = (prefijo) => {
  const c = origen.item.find((i) => i.name.startsWith(prefijo));
  if (!c) throw new Error(`No existe la carpeta "${prefijo}" en la colección de Isaac.`);
  return c.item;
};
const url = (i) => (typeof i.request.url === 'string' ? i.request.url : i.request.url.raw);
const aceptar201 = (i) => ({
  ...i,
  event: (i.event ?? []).map((e) => ({ ...e, script: { ...e.script, exec: e.script.exec.map((l) => l.replace('oneOf([200])', 'oneOf([200, 201])')) } })),
});

const LISTAS = ['objetivos', 'estrategias-recomendadas', 'inconsistencias-generales', 'objetivos-modalidad-10', 'objetivos-modalidad-40', 'recuperacion-gestiones', 'recuperacion-evidencias', 'documentos', 'criterios-modalidad-10', 'criterios-modalidad-40', 'conveniencia-retroactivo'];
const CATALOGOS = ['estrategias-recomendadas', 'objetivos-diagnostico', 'tipos-inconsistencia', 'tipos-gestion-recuperacion', 'tipos-evidencia-recuperacion', 'objetivos-modalidad-10', 'objetivos-modalidad-40', 'documentos-diagnostico'];
const esDeEsteLote = (i) => {
  const ruta = url(i).replace('{{baseUrl}}', '');
  const m = i.request.method;
  if (/^\/clientes\/[^/]+\/diagnostico$/.test(ruta)) return ['GET', 'POST', 'PATCH'].includes(m);
  const lista = /^\/clientes\/[^/]+\/diagnostico\/([a-z0-9-]+)$/.exec(ruta);
  if (lista) return (LISTAS.includes(lista[1]) || ['recuperacion-semanas', 'modalidad-40-retroactivo'].includes(lista[1])) && ['GET', 'PUT'].includes(m);
  const cat = /^\/catalogos\/([a-z0-9-]+)$/.exec(ruta);
  return Boolean(cat) && CATALOGOS.includes(cat[1]) && m === 'GET';
};

const logins = carpeta('01').filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name)).map(aceptar201);
const matriz = carpeta('02').filter(esDeEsteLote);
const pasosF1 = [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 22, 25].map((n) => carpeta('06')[n]);
const esperadosPasos = [
  'POST diagnóstico vacío', 'GET etapa 1 sigue Por iniciar con un diagnóstico vacío', 'PUT objetivos (primera sección completa)', 'GET etapa 1: En proceso asesor con avance 25',
  'PATCH diagnóstico: campos obligatorios del formato', 'PUT objetivos (con objetivo propio)', 'PUT documentos', 'PUT inconsistencias-generales', 'PUT recuperacion-semanas', 'PUT recuperacion-gestiones',
  'PUT recuperacion-evidencias', 'PUT objetivos-modalidad-10', 'PUT criterios-modalidad-10', 'PUT objetivos-modalidad-40', 'PUT criterios-modalidad-40', 'PUT modalidad-40-retroactivo',
  'PUT conveniencia-retroactivo', 'PUT estrategias-recomendadas', 'GET etapa 1 con el F1 completo: avance entre 25 y 90',
];
pasosF1.forEach((p, i) => {
  if (p?.name !== esperadosPasos[i]) throw new Error(`06 F1 por pasos: se esperaba "${esperadosPasos[i]}" y hay "${p?.name}"; ¿cambió la colección de Isaac?`);
});

const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 111);
verificar('06 F1 por pasos', pasosF1, 19);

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

const loginFinanciero = peticion('POST /auth/login (Administrador financiero)', 'POST', '/auth/login', null, [
  estado(200, 201),
  'const cuerpo = pm.response.json();',
  "pm.test('trae access_token', () => pm.expect(cuerpo.access_token).to.be.a('string').and.not.empty);",
  "pm.collectionVariables.set('tokenFinanciero', cuerpo.access_token);",
], '{"correo_electronico":"{{financieroCorreo}}","contrasena":"{{financieroContrasena}}"}');

const D = '/clientes/{{clienteId}}/diagnostico';
const json = (o) => JSON.stringify(o);
// Antes de los pasos de Isaac: el cliente sembrado todavía no tiene diagnóstico.
const previas = [
  peticion('[F1] GET diagnóstico sin crear (Asesor 1): 200 sin cuerpo', 'GET', D, 'tokenAsesor1', [estado(200), "pm.test('sin cuerpo', () => pm.expect(pm.response.text().trim()).to.eql(''));"]),
  peticion('[F1] PATCH diagnóstico sin crear (Asesor 1): 404', 'PATCH', D, 'tokenAsesor1', [estado(404)], '{}'),
  peticion('[F1] PUT objetivos sin diagnóstico (Asesor 1): 409', 'PUT', `${D}/objetivos`, 'tokenAsesor1', [estado(409), "pm.test('dice qué falta', () => pm.expect(pm.response.json().message).to.eql('Primero crea el diagnóstico especializado (F1).'));"], '{"items":[]}'),
  peticion('[F1] GET objetivos sin diagnóstico (Asesor 1): []', 'GET', `${D}/objetivos`, 'tokenAsesor1', [estado(200), "pm.test('vacía', () => pm.expect(pm.response.json()).to.eql([]));"]),
  peticion('[F1] PUT recuperacion-semanas sin diagnóstico (Asesor 1): 409', 'PUT', `${D}/recuperacion-semanas`, 'tokenAsesor1', [estado(409)], '{"aplica":"si"}'),
  peticion('[F1] POST diagnóstico con asesor_id (Asesor 1): 400', 'POST', D, 'tokenAsesor1', [estado(400)], '{"asesor_id":"00000000-0000-4000-8000-000000000000"}'),
];
const despues = [
  peticion('[F1] GET diagnóstico (Asesor 1): asesor_id es el del cliente y las fechas salen AAAA-MM-DD', 'GET', D, 'tokenAsesor1', [
    estado(200),
    'const d = pm.response.json();',
    "pm.test('del cliente', () => pm.expect(d.cliente_id).to.eql(pm.collectionVariables.get('clienteId')));",
    "pm.test('fechas AAAA-MM-DD', () => { pm.expect(d.fecha_analisis).to.match(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/); pm.expect(d.fecha_primera_cotizacion).to.eql('1995-03-01'); });",
  ]),
  peticion('[F1] POST diagnóstico otra vez (Asesor 1): 409', 'POST', D, 'tokenAsesor1', [estado(409), "pm.test('mensaje', () => pm.expect(pm.response.json().message).to.eql('El cliente ya tiene diagnóstico especializado (F1).'));"], '{}'),
  peticion('[F1] PATCH diagnóstico con null (Asesor 1): borra el campo y deja el resto', 'PATCH', D, 'tokenAsesor1', [
    estado(200),
    "pm.test('null borra, lo demás queda', () => { const d = pm.response.json(); pm.expect(d.comentarios_cliente).to.eql(null); pm.expect(d.tipo_pension_probable).to.eql('cesantia'); });",
  ], '{"comentarios_cliente":null}'),
  peticion('[F1] PATCH diagnóstico con fecha imposible (Asesor 1): 400', 'PATCH', D, 'tokenAsesor1', [estado(400)], '{"fecha_ultima_baja":"2026-02-30"}'),
  peticion('[F1] PATCH diagnóstico con el tipo de pensión fuera del enum (Asesor 1): 400', 'PATCH', D, 'tokenAsesor1', [estado(400)], '{"tipo_pension_probable":"jubilacion"}'),
  peticion('[F1] GET objetivos (Asesor 1): lo guardado por el último PUT, ordenado por catálogo', 'GET', `${D}/objetivos`, 'tokenAsesor1', [
    estado(200),
    "pm.test('2 objetivos, el propio con su detalle', () => { const l = pm.response.json(); pm.expect(l.map((x) => x.objetivo_id)).to.eql([1, 12]); pm.expect(l[1].detalle_otro).to.eql('Objetivo propio ficticio'); });",
  ]),
  peticion('[F1] PUT objetivos con un id de catálogo inexistente (Asesor 1): 400 y no cambia', 'PUT', `${D}/objetivos`, 'tokenAsesor1', [estado(400)], '{"items":[{"objetivo_id":1},{"objetivo_id":32000}]}'),
  peticion('[F1] PUT objetivos con repetidos (Asesor 1): 400', 'PUT', `${D}/objetivos`, 'tokenAsesor1', [estado(400)], '{"items":[{"objetivo_id":1},{"objetivo_id":1}]}'),
  peticion('[F1] PUT objetivos sin items (Asesor 1): 400', 'PUT', `${D}/objetivos`, 'tokenAsesor1', [estado(400)], '{}'),
  peticion('[F1] GET objetivos tras los 400 (Asesor 1): la lista no cambió', 'GET', `${D}/objetivos`, 'tokenAsesor1', [estado(200), "pm.test('sigue con 2', () => pm.expect(pm.response.json()).to.have.length(2));"]),
  peticion('[F1] PUT objetivos [] (Asesor 1): la vacía', 'PUT', `${D}/objetivos`, 'tokenAsesor1', [estado(200), "pm.test('vacía', () => pm.expect(pm.response.json()).to.eql([]));"], '{"items":[]}'),
  peticion('[F1] GET recuperacion-semanas (Asesor 1): lo guardado', 'GET', `${D}/recuperacion-semanas`, 'tokenAsesor1', [estado(200), "pm.test('aplica si', () => pm.expect(pm.response.json().aplica).to.eql('si'));"]),
  peticion('[F1] PUT recuperacion-semanas con semanas_imss_reconocidas (Asesor 1): 400, la regla D3 está pendiente', 'PUT', `${D}/recuperacion-semanas`, 'tokenAsesor1', [estado(400)], '{"aplica":"si","semanas_imss_reconocidas":500}'),
  peticion('[F1] PUT recuperacion-semanas sin aplica (Asesor 1): 400', 'PUT', `${D}/recuperacion-semanas`, 'tokenAsesor1', [estado(400)], '{}'),
  peticion('[F1] GET modalidad-40-retroactivo (Asesor 1): importes como número', 'GET', `${D}/modalidad-40-retroactivo`, 'tokenAsesor1', [
    estado(200),
    "pm.test('importes como número', () => { const r = pm.response.json(); pm.expect(r.total_estimado_pagar).to.eql(54321.5); pm.expect(r.meses_retroactivos_estimados).to.eql(6); pm.expect(r.conclusion_retroactivo).to.eql('conviene'); });",
  ]),
  peticion('[F1] PUT criterios-modalidad-40 con un cumplimiento inválido (Asesor 1): 400', 'PUT', `${D}/criterios-modalidad-40`, 'tokenAsesor1', [estado(400)], json({ items: [{ criterio: 'Plazo', cumplimiento: 'tal vez' }] })),
  peticion('[F1] GET criterios-modalidad-40 (Asesor 1): lo guardado, en orden de captura', 'GET', `${D}/criterios-modalidad-40`, 'tokenAsesor1', [estado(200), "pm.test('arreglo', () => pm.expect(pm.response.json()).to.be.an('array').and.not.empty);"]),
  peticion('[F1] GET /catalogos/documentos-diagnostico (Asesor 1): 9 documentos', 'GET', '/catalogos/documentos-diagnostico', 'tokenAsesor1', [estado(200), "pm.test('9 con id y nombre', () => { const l = pm.response.json(); pm.expect(l).to.have.length(9); l.forEach((x) => pm.expect(Object.keys(x).sort()).to.eql(['id', 'nombre'])); });"]),
  peticion('[F1] GET /catalogos/objetivos-diagnostico (Auxiliar): 200', 'GET', '/catalogos/objetivos-diagnostico', 'tokenAuxiliar', [estado(200)]),
  peticion('[F1] GET /catalogos/objetivos-diagnostico (Administrador): 200', 'GET', '/catalogos/objetivos-diagnostico', 'tokenSupervisor', [estado(200)]),
  // alcance
  peticion('[alcance] GET diagnóstico (Asesor 2, cliente ajeno): 404', 'GET', D, 'tokenAsesor2', [estado(404)]),
  peticion('[alcance] POST diagnóstico (Asesor 2, cliente ajeno): 404', 'POST', D, 'tokenAsesor2', [estado(404)], '{}'),
  peticion('[alcance] PUT objetivos (Asesor 2, cliente ajeno): 404', 'PUT', `${D}/objetivos`, 'tokenAsesor2', [estado(404)], '{"items":[]}'),
  peticion('[alcance] GET diagnóstico (Auxiliar autorizado): 403', 'GET', D, 'tokenAuxiliar', [estado(403)]),
  peticion('[alcance] PATCH diagnóstico (Auxiliar autorizado): 403', 'PATCH', D, 'tokenAuxiliar', [estado(403)], '{}'),
  peticion('[alcance] GET diagnóstico (Administrador): 403', 'GET', D, 'tokenSupervisor', [estado(403)]),
  peticion('[alcance] PUT recuperacion-semanas (Administrador): 403', 'PUT', `${D}/recuperacion-semanas`, 'tokenSupervisor', [estado(403)], '{"aplica":"si"}'),
  peticion('[etapa 1] GET etapas (Asesor 1): En proceso asesor y avance en rango tras todos los guardados', 'GET', '/clientes/{{clienteId}}/etapas', 'tokenAsesor1', [
    estado(200),
    "const e1 = pm.response.json().etapas.find((e) => e.numero_paso === 1);",
    "pm.test('En proceso asesor con avance de 25 a 90', () => { pm.expect(e1.estatus_id).to.eql(4); pm.expect(e1.avance_porcentaje).to.be.within(25, 90); });",
  ]),
];

const NIL = '00000000-0000-4000-8000-000000000000';
const rutasFinanciero = [
  ['GET', `/clientes/${NIL}/diagnostico`],
  ['POST', `/clientes/${NIL}/diagnostico`, '{}'],
  ['PATCH', `/clientes/${NIL}/diagnostico`, '{}'],
  ['GET', `/clientes/${NIL}/diagnostico/objetivos`],
  ['PUT', `/clientes/${NIL}/diagnostico/objetivos`, '{"items":[]}'],
  ['PUT', `/clientes/${NIL}/diagnostico/criterios-modalidad-10`, '{"items":[]}'],
  ['PUT', `/clientes/${NIL}/diagnostico/conveniencia-retroactivo`, '{"items":[]}'],
  ['GET', `/clientes/${NIL}/diagnostico/recuperacion-semanas`],
  ['PUT', `/clientes/${NIL}/diagnostico/recuperacion-semanas`, '{"aplica":"si"}'],
  ['GET', `/clientes/${NIL}/diagnostico/modalidad-40-retroactivo`],
  ['PUT', `/clientes/${NIL}/diagnostico/modalidad-40-retroactivo`, '{}'],
  ['GET', '/catalogos/documentos-diagnostico'],
  ['GET', '/catalogos/estrategias-recomendadas'],
].map(([metodo, ruta, cuerpo]) => peticion(`[financiero] ${metodo} ${ruta.replaceAll(NIL, ':id')}`, metodo, ruta, 'tokenFinanciero', [estado(403)], cuerpo));

const variables = semilla
  ? [
      { key: 'clienteId', value: semilla.clienteId },
      { key: 'clienteExistenteId', value: semilla.ids.clientes.find((id) => id !== semilla.clienteId) },
    ]
  : [];

// Los pasos de Isaac van en el medio: POST diagnóstico vacío es el primero; las nuevas de "previas" corren antes y las de "despues" después.
const flujo = [...previas, ...pasosF1, ...despues];
const derivada = {
  info: {
    name: 'H3GA — F1 por pasos: cabecera, catálogos, listas, recuperación y retroactivo (derivada de la colección de Isaac)',
    description:
      `Sub-colección con ${logins.length + matriz.length + pasosF1.length} peticiones de la colección de pruebas integrales de Isaac (matriz de acceso de las 37 rutas de este lote, 19 pasos de "06 F1 por pasos" y login), el login del administrador financiero, ${previas.length + despues.length} peticiones nuevas y ${rutasFinanciero.length} de 403 del financiero. Generada por scripts/postman/diagnosticos-f1/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. Deja fuera patrimonial, escenarios, plan de acción, periodos y el PDF. El ThrottlerGuard global permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500.`,
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: variables,
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (F1: cabecera, listas, análisis y catálogos)', item: matriz },
    { name: '06 F1 por pasos (cabecera, listas, recuperación y retroactivo) con las nuevas de este repo', item: flujo },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rutasFinanciero },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
const deIsaac = logins.length + matriz.length + pasosF1.length;
console.log(`${salida}: ${total} peticiones (${deIsaac} de Isaac, 1 de login nuevo, ${previas.length + despues.length} nuevas funcionales y ${rutasFinanciero.length} de 403 nuevas).`);
