// Deriva la sub-colección de Newman del segundo lote del F1 (situación patrimonial e hijos, escenarios, plan de acción, periodos de
// inconsistencias y PDF) a partir de la colección de pruebas integrales de Isaac (docs/pruebas-integrales/postman/coleccion.json en
// Isaac-Hernandez-A/h3ga-backend, 464 peticiones). NO modifica la colección de Isaac: solo la lee y escribe otro archivo.
//
//   node scripts/postman/diagnosticos-f1-lote2/generar-coleccion.mjs <coleccion-de-isaac.json> <salida.json> [--semilla <semilla.json>]
//
// Las 18 rutas del lote existen aquí con la misma URL, así que se conservan con sus pruebas sin cambiar la URL:
//   - 01 Acceso: los 4 logins (supervisor, asesor 1, asesor 2, auxiliar); aquí POST /auth/login responde 201 y se acepta 200 o 201,
//   - 02 Matriz de acceso: las 54 de las 18 rutas de este lote (5 de situación patrimonial e hijos, 4 de escenarios, 4 de plan de acción,
//     4 de periodos y 1 del PDF; x asesor, auxiliar y supervisor = administrador),
//   - 06 F1 por pasos: los 8 pasos de Isaac que usan rutas de este lote (PDF sin diagnóstico y con faltantes, escenario, situación
//     patrimonial, hijos, plan, periodo y PDF completo) y 3 de apoyo de rutas del primer lote que el PDF completo necesita (crear el
//     diagnóstico, sus campos obligatorios y el análisis retroactivo).
// Nuevas: lo que Isaac no prueba en este lote (lecturas vacías, 409 sin diagnóstico, orden único de escenarios, null que borra, valores
// por omisión, validaciones, hijos sin situación patrimonial, faltantes del PDF, alcance del asesor 2, el auxiliar y el administrador) y
// 403 del administrador financiero.
//
// Necesita en la API el primer lote del F1 (cabecera, listas, análisis) y los PR de este lote. Los datos y las credenciales de la corrida
// los siembra `scripts/postman/avisos/sembrar.mjs`; con --semilla se fija `clienteId` (cliente del asesor 1 con el auxiliar autorizado).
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

// Rutas de este lote (sin el PDF del F0, que es /diagnostico-inicial/pdf).
const esDeEsteLote = (i) => {
  const ruta = url(i).replace('{{baseUrl}}', '');
  return /^\/clientes\/[^/]+\/(diagnostico\/(situacion-patrimonial(\/hijos)?|escenarios(\/[^/]+)?|plan-accion(\/[^/]+)?|pdf)|periodos-inconsistencias(\/[^/]+)?)$/.test(ruta);
};

const logins = carpeta('01').filter((i) => /^POST \/auth\/login \((Supervisor|Asesor 1|Asesor 2|Auxiliar)\)$/.test(i.name)).map(aceptar201);
const matriz = carpeta('02').filter(esDeEsteLote);
const f1 = carpeta('06');
const paso = (n, nombre) => {
  if (f1[n]?.name !== nombre) throw new Error(`06 F1 por pasos: en la posición ${n} se esperaba "${nombre}" y hay "${f1[n]?.name}"; ¿cambió la colección de Isaac?`);
  return f1[n];
};
const pasos = {
  pdfSinDiagnostico: paso(0, 'GET F1 en PDF sin diagnóstico creado: 409'),
  crear: paso(1, 'POST diagnóstico vacío'),
  pdfFaltantes: paso(5, 'GET F1 en PDF con faltantes: 409 y la lista de lo que falta'),
  campos: paso(6, 'PATCH diagnóstico: campos obligatorios del formato'),
  retroactivo: paso(17, 'PUT modalidad-40-retroactivo'),
  escenario: paso(19, 'POST escenario de pensión'),
  patrimonial: paso(20, 'PUT situacion-patrimonial'),
  hijos: paso(21, 'PUT situacion-patrimonial/hijos'),
  plan: paso(23, 'POST plan-accion'),
  periodo: paso(24, 'POST periodo con inconsistencia'),
  pdfCompleto: paso(26, 'GET F1 en PDF completo: 200'),
};
const verificar = (nombre, lista, esperadas) => {
  if (lista.length !== esperadas) throw new Error(`${nombre}: se esperaban ${esperadas} peticiones y hay ${lista.length}; ¿cambió la colección de Isaac?`);
};
verificar('login', logins, 4);
verificar('02 Matriz de acceso', matriz, 54);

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
const json = (o) => JSON.stringify(o);
const mensaje = (texto) => `pm.test('mensaje', () => pm.expect(pm.response.json().message).to.eql(${JSON.stringify(texto)}));`;

const loginFinanciero = peticion('POST /auth/login (Administrador financiero)', 'POST', '/auth/login', null, [
  estado(200, 201),
  'const cuerpo = pm.response.json();',
  "pm.test('trae access_token', () => pm.expect(cuerpo.access_token).to.be.a('string').and.not.empty);",
  "pm.collectionVariables.set('tokenFinanciero', cuerpo.access_token);",
], '{"correo_electronico":"{{financieroCorreo}}","contrasena":"{{financieroContrasena}}"}');

const C = '/clientes/{{clienteId}}';
const D = `${C}/diagnostico`;
const P = `${D}/situacion-patrimonial`;
const E = `${D}/escenarios`;
const A = `${D}/plan-accion`;
const R = `${C}/periodos-inconsistencias`;
const A1 = 'tokenAsesor1';
const SIN_DIAGNOSTICO = 'Primero crea el diagnóstico especializado (F1).';

// Antes de crear el diagnóstico del cliente sembrado.
const sinDiagnostico = [
  peticion('[F1] GET escenarios sin diagnóstico (Asesor 1): []', 'GET', E, A1, [estado(200), "pm.test('vacía', () => pm.expect(pm.response.json()).to.eql([]));"]),
  peticion('[F1] GET plan-accion sin diagnóstico (Asesor 1): []', 'GET', A, A1, [estado(200), "pm.test('vacía', () => pm.expect(pm.response.json()).to.eql([]));"]),
  peticion('[F1] GET situacion-patrimonial sin crear (Asesor 1): 200 sin cuerpo', 'GET', P, A1, [estado(200), "pm.test('sin cuerpo', () => pm.expect(pm.response.text().trim()).to.eql(''));"]),
  peticion('[F1] GET hijos sin situación patrimonial (Asesor 1): []', 'GET', `${P}/hijos`, A1, [estado(200), "pm.test('vacía', () => pm.expect(pm.response.json()).to.eql([]));"]),
  peticion('[F1] POST escenario sin diagnóstico (Asesor 1): 409', 'POST', E, A1, [estado(409), mensaje(SIN_DIAGNOSTICO)], '{"nombre_escenario":"A","orden":1}'),
  peticion('[F1] POST plan-accion sin diagnóstico (Asesor 1): 409', 'POST', A, A1, [estado(409), mensaje(SIN_DIAGNOSTICO)], '{"accion":"A"}'),
  peticion('[F1] PUT situacion-patrimonial sin diagnóstico (Asesor 1): 409', 'PUT', P, A1, [estado(409), mensaje(SIN_DIAGNOSTICO)], '{}'),
  // Los periodos cuelgan del cliente: no exigen el diagnóstico.
  peticion('[F1] POST periodo sin diagnóstico (Asesor 1): 201, estatus pendiente y 0 semanas reconocidas', 'POST', R, A1, [
    estado(201),
    "const p = pm.response.json(); pm.collectionVariables.set('periodoTempId', p.id);",
    "pm.test('valores por omisión', () => { pm.expect(p.estatus).to.eql('pendiente'); pm.expect(p.semanas_reconocidas).to.eql(0); pm.expect(p.cliente_id).to.eql(pm.collectionVariables.get('clienteId')); });",
  ], json({ nombre_patron: 'Patrón temporal', periodo_reclamado: '2010', semanas_esperadas: 10, evidencia_disponible: 'Recibos', accion_sugerida: 'Aclarar' })),
  peticion('[F1] PATCH periodo (Asesor 1): lo omitido no se toca', 'PATCH', `${R}/{{periodoTempId}}`, A1, [
    estado(200),
    "pm.test('cambia el estatus y conserva el patrón', () => { const p = pm.response.json(); pm.expect(p.estatus).to.eql('en_tramite'); pm.expect(p.nombre_patron).to.eql('Patrón temporal'); });",
  ], '{"estatus":"en_tramite","semanas_reconocidas":5}'),
  peticion('[F1] PATCH periodo con nombre_patron null (Asesor 1): 400', 'PATCH', `${R}/{{periodoTempId}}`, A1, [estado(400)], '{"nombre_patron":null}'),
  peticion('[F1] POST periodo sin campos obligatorios (Asesor 1): 400', 'POST', R, A1, [estado(400)], '{}'),
  peticion('[F1] POST periodo con estatus inválido (Asesor 1): 400', 'POST', R, A1, [estado(400)], json({ nombre_patron: 'x', periodo_reclamado: 'x', semanas_esperadas: 1, evidencia_disponible: 'x', accion_sugerida: 'x', estatus: 'otro' })),
  peticion('[F1] GET periodos (Asesor 1): el temporal', 'GET', R, A1, [estado(200), "pm.test('uno', () => { const l = pm.response.json(); pm.expect(l).to.have.length(1); pm.expect(l[0].id).to.eql(pm.collectionVariables.get('periodoTempId')); });"]),
  peticion('[F1] PATCH periodo con un id que no es UUID (Asesor 1): 400', 'PATCH', `${R}/no-es-uuid`, A1, [estado(400)], '{}'),
  peticion('[F1] PATCH periodo inexistente (Asesor 1): 404', 'PATCH', `${R}/00000000-0000-4000-8000-000000000000`, A1, [estado(404)], '{}'),
  peticion('[F1] DELETE periodo (Asesor 1): 204', 'DELETE', `${R}/{{periodoTempId}}`, A1, [estado(204)]),
  peticion('[F1] DELETE periodo otra vez (Asesor 1): 404', 'DELETE', `${R}/{{periodoTempId}}`, A1, [estado(404)]),
  peticion('[alcance] GET periodos (Asesor 2, cliente ajeno): 404', 'GET', R, 'tokenAsesor2', [estado(404)]),
  peticion('[alcance] POST periodo (Asesor 2, cliente ajeno): 404', 'POST', R, 'tokenAsesor2', [estado(404)], json({ nombre_patron: 'x', periodo_reclamado: 'x', semanas_esperadas: 1, evidencia_disponible: 'x', accion_sugerida: 'x' })),
];

// Ya con el diagnóstico creado y sus campos obligatorios (pasos de apoyo de Isaac), antes de la situación patrimonial.
const conDiagnostico = [
  peticion('[F1] PUT hijos sin situación patrimonial (Asesor 1): 409', 'PUT', `${P}/hijos`, A1, [estado(409), mensaje('Primero registra la situación patrimonial.')], '{"items":[]}'),
  peticion('[F1] POST hijo sin situación patrimonial (Asesor 1): 409', 'POST', `${P}/hijos`, A1, [estado(409), mensaje('Primero registra la situación patrimonial.')], '{"edad":3}'),
];

const escenarios = [
  peticion('[F1] GET escenarios (Asesor 1): el de Isaac, con importes como número', 'GET', E, A1, [
    estado(200),
    "const l = pm.response.json(); pm.collectionVariables.set('escenarioId', l[0].id);",
    "pm.test('uno, orden 1, importes como número', () => { pm.expect(l).to.have.length(1); pm.expect(l[0].orden).to.eql(1); pm.expect(l[0].pension_mensual_estimada).to.eql(9000); pm.expect(l[0].meses_recuperacion_inversion).to.eql(80); });",
  ]),
  peticion('[F1] POST escenario con el mismo orden (Asesor 1): 409', 'POST', E, A1, [estado(409), mensaje('Ya existe un escenario con ese orden.')], '{"nombre_escenario":"Repetido","orden":1}'),
  peticion('[F1] POST escenario con orden 4 (Asesor 1): 400', 'POST', E, A1, [estado(400)], '{"nombre_escenario":"Fuera","orden":4}'),
  peticion('[F1] POST escenario sin nombre (Asesor 1): 400', 'POST', E, A1, [estado(400)], '{"orden":2}'),
  peticion('[F1] POST escenario con importe negativo (Asesor 1): 400', 'POST', E, A1, [estado(400)], '{"nombre_escenario":"Negativo","orden":2,"pension_mensual_estimada":-1}'),
  peticion('[F1] POST segundo escenario con orden 2 (Asesor 1): 201 con inversión 0 por omisión', 'POST', E, A1, [
    estado(201),
    "const e = pm.response.json(); pm.collectionVariables.set('escenario2Id', e.id);",
    "pm.test('inversión 0 por omisión, lo enviado como número y el resto en null', () => { pm.expect(e.inversion_total_estimada).to.eql(0); pm.expect(e.pension_mensual_estimada).to.eql(12000.5); pm.expect(e.salario_promedio_proyectado).to.eql(null); });",
  ], '{"nombre_escenario":"Modalidad 40","orden":2,"pension_mensual_estimada":12000.5,"incremento_mensual":3000}'),
  peticion('[F1] PATCH escenario 2 a orden 1 (Asesor 1): 409', 'PATCH', `${E}/{{escenario2Id}}`, A1, [estado(409)], '{"orden":1}'),
  peticion('[F1] PATCH escenario 2 con null (Asesor 1): borra el importe y conserva lo demás', 'PATCH', `${E}/{{escenario2Id}}`, A1, [
    estado(200),
    "pm.test('null borra, lo omitido queda', () => { const e = pm.response.json(); pm.expect(e.pension_mensual_estimada).to.eql(null); pm.expect(e.incremento_mensual).to.eql(3000); pm.expect(e.nombre_escenario).to.eql('Modalidad 40'); });",
  ], '{"pension_mensual_estimada":null}'),
  peticion('[F1] PATCH escenario con nombre null (Asesor 1): 400', 'PATCH', `${E}/{{escenario2Id}}`, A1, [estado(400)], '{"nombre_escenario":null}'),
  peticion('[F1] GET escenarios (Asesor 1): ordenados por orden', 'GET', E, A1, [estado(200), "pm.test('1 y 2', () => pm.expect(pm.response.json().map((e) => e.orden)).to.eql([1, 2]));"]),
  peticion('[F1] DELETE escenario 2 (Asesor 1): 204', 'DELETE', `${E}/{{escenario2Id}}`, A1, [estado(204)]),
  peticion('[F1] DELETE escenario 2 otra vez (Asesor 1): 404', 'DELETE', `${E}/{{escenario2Id}}`, A1, [estado(404)]),
  peticion('[F1] PATCH escenario con un id que no es UUID (Asesor 1): 400', 'PATCH', `${E}/no-es-uuid`, A1, [estado(400)], '{}'),
  peticion('[alcance] PATCH escenario de otro cliente (Asesor 2): 404', 'PATCH', `${E}/{{escenarioId}}`, 'tokenAsesor2', [estado(404)], '{"nombre_escenario":"hack"}'),
];

const patrimonial = [
  peticion('[F1] PUT situacion-patrimonial incompleta (Asesor 1): 200 con los importes en null', 'PUT', P, A1, [estado(200), "pm.test('null en lo no enviado', () => { const p = pm.response.json(); pm.expect(p.saldo_cuenta_individual).to.eql(1); pm.expect(p.seguros).to.eql(null); });"], '{"saldo_cuenta_individual":1}'),
  peticion('[F1] GET PDF con la situación patrimonial incompleta (Asesor 1): 409 y la lista incluye seguros', 'GET', `${D}/pdf`, A1, [
    estado(409),
    "pm.test('faltan campos de la situación patrimonial', () => { const f = pm.response.json().faltantes; pm.expect(f.map((x) => x.seccion + '/' + x.campo)).to.include('situacion_patrimonial/seguros'); });",
  ]),
];
const tras20 = [
  peticion('[F1] GET situacion-patrimonial (Asesor 1): lo guardado por el último PUT', 'GET', P, A1, [
    estado(200),
    "pm.test('importes como número', () => { const p = pm.response.json(); pm.expect(p.saldo_cuenta_individual).to.eql(250000); pm.expect(p.estado_civil).to.eql('casado'); pm.expect(p.edad_conyuge).to.eql(57); });",
  ]),
  peticion('[F1] PUT situacion-patrimonial con un importe negativo (Asesor 1): 400', 'PUT', P, A1, [estado(400)], '{"ingreso_mensual":-5}'),
  peticion('[F1] PUT situacion-patrimonial con un estado civil inválido (Asesor 1): 400', 'PUT', P, A1, [estado(400)], '{"estado_civil":"complicado"}'),
  peticion('[F1] GET situacion-patrimonial tras los 400 (Asesor 1): no cambió', 'GET', P, A1, [estado(200), "pm.test('igual', () => pm.expect(pm.response.json().saldo_cuenta_individual).to.eql(250000));"]),
];
const hijos = [
  peticion('[F1] GET hijos (Asesor 1): los dos de Isaac en orden de captura', 'GET', `${P}/hijos`, A1, [estado(200), "pm.test('30 y 25', () => { const l = pm.response.json(); pm.expect(l.map((h) => h.edad)).to.eql([30, 25]); pm.expect(l[1].tiene_discapacidad).to.eql(true); });"]),
  peticion('[F1] POST hijo (Asesor 1): 201 sin discapacidad por omisión', 'POST', `${P}/hijos`, A1, [estado(201), "pm.test('edad 5 sin discapacidad', () => { const h = pm.response.json(); pm.expect(h.edad).to.eql(5); pm.expect(h.tiene_discapacidad).to.eql(false); });"], '{"edad":5}'),
  peticion('[F1] POST hijo con edad 121 (Asesor 1): 400', 'POST', `${P}/hijos`, A1, [estado(400)], '{"edad":121}'),
  peticion('[F1] PUT hijos con un elemento inválido (Asesor 1): 400 y la lista no cambia', 'PUT', `${P}/hijos`, A1, [estado(400)], '{"items":[{"edad":4},{"edad":-1}]}'),
  peticion('[F1] GET hijos tras el 400 (Asesor 1): siguen 3', 'GET', `${P}/hijos`, A1, [estado(200), "pm.test('3 hijos', () => pm.expect(pm.response.json()).to.have.length(3));"]),
  peticion('[F1] PUT hijos (Asesor 1): reemplaza la lista completa', 'PUT', `${P}/hijos`, A1, [estado(200), "pm.test('solo el nuevo', () => pm.expect(pm.response.json().map((h) => h.edad)).to.eql([8]));"], '{"items":[{"edad":8}]}'),
  peticion('[F1] PUT situacion-patrimonial otra vez (Asesor 1): conserva a los hijos', 'PUT', P, A1, [estado(200)], json({ saldo_cuenta_individual: 250000, aportaciones_voluntarias: 0, ahorros_inversiones_adicionales: 10000, bienes_patrimoniales: 'Casa ficticia', creditos_deudas_vigentes: 'Ninguno', ingreso_mensual: 18000, otras_fuentes_ingreso: 'Renta ficticia', ingreso_conyuge: 12000, seguros: 'GMM ficticio', estado_salud: 'bueno', padecimientos: 'Ninguno', estado_civil: 'casado' })),
  peticion('[F1] GET hijos (Asesor 1): el PUT de la situación no los borró', 'GET', `${P}/hijos`, A1, [estado(200), "pm.test('sigue 1', () => pm.expect(pm.response.json()).to.have.length(1));"]),
];

const plan = [
  peticion('[F1] GET plan-accion (Asesor 1): la de Isaac con estatus pendiente y fecha AAAA-MM-DD', 'GET', A, A1, [
    estado(200),
    "const l = pm.response.json(); pm.collectionVariables.set('planId', l[0].id);",
    "pm.test('una acción pendiente con fecha', () => { pm.expect(l).to.have.length(1); pm.expect(l[0].estatus).to.eql('pendiente'); pm.expect(l[0].fecha_objetivo).to.eql('2026-12-15'); });",
  ]),
  peticion('[F1] PATCH plan-accion (Asesor 1): hecho, sin fecha y con observaciones', 'PATCH', `${A}/{{planId}}`, A1, [
    estado(200),
    "pm.test('cambia lo enviado y conserva la acción', () => { const a = pm.response.json(); pm.expect(a.estatus).to.eql('hecho'); pm.expect(a.fecha_objetivo).to.eql(null); pm.expect(a.observaciones).to.eql('Entregada'); pm.expect(a.accion).to.eql('Acción del plan ficticia'); });",
  ], '{"estatus":"hecho","fecha_objetivo":null,"observaciones":"Entregada"}'),
  peticion('[F1] PATCH plan-accion con estatus inválido (Asesor 1): 400', 'PATCH', `${A}/{{planId}}`, A1, [estado(400)], '{"estatus":"terminado"}'),
  peticion('[F1] PATCH plan-accion con acción null (Asesor 1): 400', 'PATCH', `${A}/{{planId}}`, A1, [estado(400)], '{"accion":null}'),
  peticion('[F1] POST plan-accion con fecha imposible (Asesor 1): 400', 'POST', A, A1, [estado(400)], '{"accion":"x","fecha_objetivo":"2026-02-30"}'),
  peticion('[F1] POST plan-accion sin acción (Asesor 1): 400', 'POST', A, A1, [estado(400)], '{}'),
  peticion('[F1] POST segunda acción (Asesor 1): 201 y GET en orden de captura', 'POST', A, A1, [estado(201), "pm.collectionVariables.set('plan2Id', pm.response.json().id);"], '{"accion":"Segunda acción ficticia","estatus":"en_proceso"}'),
  peticion('[F1] GET plan-accion (Asesor 1): las dos en orden de captura', 'GET', A, A1, [estado(200), "pm.test('orden de captura', () => pm.expect(pm.response.json().map((a) => a.accion)).to.eql(['Acción del plan ficticia', 'Segunda acción ficticia']));"]),
  peticion('[F1] DELETE plan-accion 2 (Asesor 1): 204', 'DELETE', `${A}/{{plan2Id}}`, A1, [estado(204)]),
  peticion('[F1] DELETE plan-accion 2 otra vez (Asesor 1): 404', 'DELETE', `${A}/{{plan2Id}}`, A1, [estado(404)]),
  peticion('[alcance] DELETE plan-accion de otro cliente (Asesor 2): 404', 'DELETE', `${A}/{{planId}}`, 'tokenAsesor2', [estado(404)]),
];

// La etapa 1 del cliente se crea con el primer GET de sus etapas (en el primer lote lo hace un paso de Isaac): se consulta antes de las
// escrituras de este lote para que el avance automático pueda moverla.
const etapaInicial = peticion('[etapa 1] GET etapas (Asesor 1): la etapa 1 está Por iniciar con un diagnóstico vacío', 'GET', `${C}/etapas`, A1, [
  estado(200),
  "const e1 = pm.response.json().etapas.find((e) => e.numero_paso === 1);",
  "pm.test('Por iniciar', () => pm.expect(e1.estatus_id).to.eql(2));",
]);

const tras24 = [
  peticion('[F1] GET periodos (Asesor 1): el de Isaac', 'GET', R, A1, [estado(200), "pm.test('uno con valores por omisión', () => { const l = pm.response.json(); pm.expect(l).to.have.length(1); pm.expect(l[0].estatus).to.eql('pendiente'); pm.expect(l[0].semanas_reconocidas).to.eql(0); });"]),
];
const pdf = [
  peticion('[F1] GET PDF completo (Asesor 1): 200, tamaño razonable y nombre de archivo', 'GET', `${D}/pdf`, A1, [
    estado(200),
    "pm.test('pesa más de 5 KB', () => pm.expect(pm.response.stream.length).to.be.above(5000));",
    "pm.test('adjunto con nombre del cliente', () => pm.expect(pm.response.headers.get('Content-Disposition')).to.match(/^attachment; filename=\"Diagnostico-especializado-F1-[A-Za-z0-9-]+\\.pdf\"$/));",
  ]),
  peticion('[alcance] GET PDF (Asesor 2, cliente ajeno): 404', 'GET', `${D}/pdf`, 'tokenAsesor2', [estado(404)]),
  peticion('[alcance] GET PDF (Auxiliar autorizado): 403', 'GET', `${D}/pdf`, 'tokenAuxiliar', [estado(403)]),
  peticion('[alcance] GET PDF (Administrador): 403', 'GET', `${D}/pdf`, 'tokenSupervisor', [estado(403)]),
  peticion('[alcance] GET situacion-patrimonial (Asesor 2, cliente ajeno): 404', 'GET', P, 'tokenAsesor2', [estado(404)]),
  peticion('[alcance] PUT hijos (Asesor 2, cliente ajeno): 404', 'PUT', `${P}/hijos`, 'tokenAsesor2', [estado(404)], '{"items":[]}'),
  peticion('[alcance] GET escenarios (Auxiliar autorizado): 403', 'GET', E, 'tokenAuxiliar', [estado(403)]),
  peticion('[alcance] POST plan-accion (Administrador): 403', 'POST', A, 'tokenSupervisor', [estado(403)], '{"accion":"x"}'),
  peticion('[alcance] DELETE periodo (Auxiliar autorizado): 403', 'DELETE', `${R}/00000000-0000-4000-8000-000000000000`, 'tokenAuxiliar', [estado(403)]),
  peticion('[etapa 1] GET etapas (Asesor 1): En proceso asesor y avance en rango tras todos los guardados', 'GET', `${C}/etapas`, A1, [
    estado(200),
    "const e1 = pm.response.json().etapas.find((e) => e.numero_paso === 1);",
    "pm.test('En proceso asesor con avance de 25 a 90', () => { pm.expect(e1.estatus_id).to.eql(4); pm.expect(e1.avance_porcentaje).to.be.within(25, 90); });",
  ]),
];

const NIL = '00000000-0000-4000-8000-000000000000';
const rutasFinanciero = [
  ['GET', `/clientes/${NIL}/diagnostico/situacion-patrimonial`],
  ['PUT', `/clientes/${NIL}/diagnostico/situacion-patrimonial`, '{}'],
  ['GET', `/clientes/${NIL}/diagnostico/situacion-patrimonial/hijos`],
  ['POST', `/clientes/${NIL}/diagnostico/situacion-patrimonial/hijos`, '{"edad":1}'],
  ['PUT', `/clientes/${NIL}/diagnostico/situacion-patrimonial/hijos`, '{"items":[]}'],
  ['GET', `/clientes/${NIL}/diagnostico/escenarios`],
  ['POST', `/clientes/${NIL}/diagnostico/escenarios`, '{"nombre_escenario":"A","orden":1}'],
  ['PATCH', `/clientes/${NIL}/diagnostico/escenarios/${NIL}`, '{}'],
  ['DELETE', `/clientes/${NIL}/diagnostico/escenarios/${NIL}`],
  ['GET', `/clientes/${NIL}/diagnostico/plan-accion`],
  ['POST', `/clientes/${NIL}/diagnostico/plan-accion`, '{"accion":"A"}'],
  ['PATCH', `/clientes/${NIL}/diagnostico/plan-accion/${NIL}`, '{}'],
  ['DELETE', `/clientes/${NIL}/diagnostico/plan-accion/${NIL}`],
  ['GET', `/clientes/${NIL}/periodos-inconsistencias`],
  ['POST', `/clientes/${NIL}/periodos-inconsistencias`, '{}'],
  ['PATCH', `/clientes/${NIL}/periodos-inconsistencias/${NIL}`, '{}'],
  ['DELETE', `/clientes/${NIL}/periodos-inconsistencias/${NIL}`],
  ['GET', `/clientes/${NIL}/diagnostico/pdf`],
].map(([metodo, ruta, cuerpo]) => peticion(`[financiero] ${metodo} ${ruta.replaceAll(NIL, ':id')}`, metodo, ruta, 'tokenFinanciero', [estado(403)], cuerpo));
verificar('12 Administrador financiero', rutasFinanciero, 18);

const variables = semilla ? [{ key: 'clienteId', value: semilla.clienteId }] : [];

// Orden: sin diagnóstico -> PDF sin diagnóstico (Isaac) -> crear (Isaac) -> PDF con faltantes (Isaac) -> campos obligatorios y retroactivo
// (apoyo de Isaac) -> hijos sin situación -> escenario (Isaac y nuevas) -> situación patrimonial incompleta y el PDF 409 -> patrimonial
// (Isaac y nuevas) -> hijos (Isaac y nuevas) -> plan (Isaac y nuevas) -> periodo (Isaac) -> PDF completo (Isaac) y alcance.
const flujo = [
  ...sinDiagnostico,
  pasos.pdfSinDiagnostico,
  pasos.crear,
  etapaInicial,
  pasos.pdfFaltantes,
  pasos.campos,
  pasos.retroactivo,
  ...conDiagnostico,
  pasos.escenario,
  ...escenarios,
  ...patrimonial,
  pasos.patrimonial,
  ...tras20,
  pasos.hijos,
  ...hijos,
  pasos.plan,
  ...plan,
  pasos.periodo,
  ...tras24,
  pasos.pdfCompleto,
  ...pdf,
];
const nuevasFuncionales = flujo.length - 11;
const derivada = {
  info: {
    name: 'H3GA — F1 por pasos (lote 2): situación patrimonial, escenarios, plan de acción, periodos y PDF (derivada de la colección de Isaac)',
    description:
      `Sub-colección con ${logins.length + matriz.length + 11} peticiones de la colección de pruebas integrales de Isaac (matriz de acceso de las 18 rutas de este lote, 11 pasos de "06 F1 por pasos" y login), el login del administrador financiero, ${nuevasFuncionales} peticiones nuevas y ${rutasFinanciero.length} de 403 del financiero. Generada por scripts/postman/diagnosticos-f1-lote2/generar-coleccion.mjs; no edites la colección de Isaac. El rol supervisor de Isaac es el administrador de este repo. Necesita el primer lote del F1 en la API. El ThrottlerGuard global permite 5 solicitudes por minuto por IP: corre Newman con --delay-request 12500 o arranca la API con THROTTLE_GENERAL_LIMIT alto (el login conserva su límite de 5 por minuto).`,
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: variables,
  item: [
    { name: '00 Acceso', item: [...logins, loginFinanciero] },
    { name: '02 Matriz de acceso (F1 lote 2: patrimonial, escenarios, plan, periodos y PDF)', item: matriz },
    { name: '06 F1 por pasos (lote 2) con las nuevas de este repo', item: flujo },
    { name: '12 Administrador financiero (nuevas de este repo)', item: rutasFinanciero },
  ],
};
writeFileSync(salida, JSON.stringify(derivada, null, 2) + '\n');
const total = derivada.item.reduce((n, c) => n + c.item.length, 0);
const deIsaac = logins.length + matriz.length + 11;
console.log(`${salida}: ${total} peticiones (${deIsaac} de Isaac, 1 de login nuevo, ${nuevasFuncionales} nuevas funcionales y ${rutasFinanciero.length} de 403 nuevas).`);
