// Genera la sub-colección de Newman de la regla D2 de Trámites: al pasar la etapa 2 a Finalizado se copian al cliente los datos
// corregidos de las correcciones F2 (CURP, RFC, fecha de nacimiento, sexo, nombre), en la misma transacción del cambio de estatus.
//
//   node scripts/postman/tramites-copia-cliente/generar-coleccion.mjs <salida.json>
//
// A diferencia de las otras sub-colecciones NO se deriva de la colección de Isaac: la regla D2 no tiene peticiones allá, así que
// todas son nuevas y no hace falta ningún archivo de entrada. Usa al asesor 1 y al cliente que siembra
// `scripts/postman/avisos/sembrar.mjs` (el entorno trae `baseUrl`, `asesor1Correo`, `asesor1Contrasena` y, en la semilla,
// `clienteId`: pásalo con --semilla). Los casos de dato inválido, vacío o igual no se pueden armar por la API (el alta y el PATCH de
// una corrección ya los rechazan con 400, que aquí también se prueba); se cubren en las pruebas unitarias y e2e (jest).
import { readFileSync, writeFileSync } from 'node:fs';

const [salida, ...resto] = process.argv.slice(2);
if (!salida) throw new Error('Uso: generar-coleccion.mjs <salida.json> [--semilla <semilla.json>]');
const iSemilla = resto.indexOf('--semilla');
const semilla = iSemilla >= 0 ? JSON.parse(readFileSync(resto[iSemilla + 1], 'utf-8')) : null;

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

const C = '/clientes/{{clienteId}}';
const T = { curp: 'Corrección de CURP', sexo: 'Corrección de Sexo / Género', nacimiento: 'Corrección de Fecha o Lugar de Nacimiento', nombre: 'Corrección de Nombre y/o Apellidos', rfc: 'Corrección de RFC', acta: 'Corrección de Acta de Nacimiento' };
// Se guarda cada id de tipo y cada corrección creada en variables de la colección.
const tipoDe = (clave) => `tipo_${clave}`;
const crear = (titulo, clave, dato, variable) =>
  peticion(`[D2] POST correcciones: ${titulo}`, 'POST', `${C}/correcciones`, 'tokenAsesor1', [
    estado(201),
    `pm.collectionVariables.set('${variable}', pm.response.json().id);`,
  ], `{"tipo_correccion_id": {{${tipoDe(clave)}}}, "dato_correcto": ${json(dato)}}`);
const cliente = (titulo, comprobacion) =>
  peticion(`[D2] GET cliente: ${titulo}`, 'GET', '/ruta/clientes/{{clienteId}}', 'tokenAsesor1', [estado(200), 'const c = pm.response.json();', comprobacion]);
const etapa = (titulo, cuerpo, codigo = 200, extra = []) =>
  peticion(`[D2] PATCH etapa 2: ${titulo}`, 'PATCH', `${C}/etapas/{{etapaDosId}}`, 'tokenAsesor1', [estado(codigo), ...extra], cuerpo);

const coleccion = {
  info: { name: 'H3GA Trámites: copia de correcciones al cliente (regla D2)', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  variable: [{ key: 'clienteId', value: semilla?.clienteId ?? '' }],
  item: [
    {
      name: '00 Acceso',
      item: [
        peticion('POST /auth/login (Asesor 1)', 'POST', '/auth/login', null, [
          estado(200, 201),
          "pm.collectionVariables.set('tokenAsesor1', pm.response.json().access_token);",
        ], '{"correo_electronico":"{{asesor1Correo}}","contrasena":"{{asesor1Contrasena}}"}'),
      ],
    },
    {
      name: '01 Preparación',
      item: [
        peticion('GET /catalogos/estatus: ids de Finalizado y En proceso asesor', 'GET', '/catalogos/estatus', 'tokenAsesor1', [
          estado(200),
          'const e = pm.response.json();',
          "pm.collectionVariables.set('estatusFinalizado', e.find((x) => x.nombre === 'Finalizado').id);",
          "pm.collectionVariables.set('estatusEnProceso', e.find((x) => x.nombre === 'En proceso asesor').id);",
        ]),
        peticion('GET etapas del cliente: crea las 16 y guarda la del paso 2', 'GET', `${C}/etapas`, 'tokenAsesor1', [
          estado(200),
          'const lista = pm.response.json().etapas;',
          "pm.test('16 etapas', () => pm.expect(lista).to.have.lengthOf(16));",
          "pm.collectionVariables.set('etapaDosId', lista.find((x) => x.numero_paso === 2).id);",
        ]),
        peticion('GET /catalogos/tipos-correccion: ids de los tipos', 'GET', '/catalogos/tipos-correccion', 'tokenAsesor1', [
          estado(200),
          'const tipos = pm.response.json();',
          ...Object.entries(T).map(([clave, nombre]) => `pm.collectionVariables.set('${tipoDe(clave)}', tipos.find((x) => x.nombre === ${json(nombre)}).id);`),
        ]),
        cliente('línea base: sin CURP ni sexo', "pm.test('sin CURP ni sexo', () => { pm.expect(c.curp).to.eql(null); pm.expect(c.sexo).to.eql(null); });"),
      ],
    },
    {
      name: '11 Regla D2',
      item: [
        peticion('[D2] POST correcciones: una CURP inválida se rechaza con 400', 'POST', `${C}/correcciones`, 'tokenAsesor1', [estado(400)], `{"tipo_correccion_id": {{${tipoDe('curp')}}}, "dato_correcto": "CURP-MALA"}`),
        peticion('[D2] POST correcciones: un sexo vacío se rechaza con 400', 'POST', `${C}/correcciones`, 'tokenAsesor1', [estado(400)], `{"tipo_correccion_id": {{${tipoDe('sexo')}}}, "dato_correcto": "  "}`),
        crear('CURP válida', 'curp', 'PEPJ700517HQRRRN09', 'corrCurp'),
        crear('sexo mujer', 'sexo', 'mujer', 'corrSexo'),
        crear('fecha de nacimiento', 'nacimiento', '1970-05-17', 'corrNacimiento'),
        crear('nombre', 'nombre', 'María José', 'corrNombre'),
        crear('Acta (no modifica el expediente)', 'acta', 'lo que sea', 'corrActa'),
        etapa('a En proceso asesor (50): no copia nada', '{"estatus_id": {{estatusEnProceso}}, "avance_porcentaje": 50}'),
        cliente('sigue sin copiar mientras la etapa no está Finalizada', "pm.test('intacto', () => { pm.expect(c.curp).to.eql(null); pm.expect(c.sexo).to.eql(null); pm.expect(c.nombre).to.eql('Rosa'); });"),
        etapa('a Finalizado copia los datos corregidos', '{"estatus_id": {{estatusFinalizado}}}', 200, ["pm.test('etapa finalizada al 100', () => { const e = pm.response.json(); pm.expect(e.avance_porcentaje).to.eql(100); });"]),
        cliente('CURP, sexo, nacimiento y nombre copiados; el Acta no cambia nada', [
          "pm.test('copiados', () => { pm.expect(c.curp).to.eql('PEPJ700517HQRRRN09'); pm.expect(c.sexo).to.eql('mujer'); pm.expect(c.fecha_nacimiento).to.eql('1970-05-17'); pm.expect(c.nombre).to.eql('María José'); });",
          "pm.test('el RFC no se tocó', () => pm.expect(c.rfc).to.eql(null));",
        ].join('\n')),
        peticion('[D2] PATCH correcciones: se corrige el sexo a hombre', 'PATCH', `${C}/correcciones/{{corrSexo}}`, 'tokenAsesor1', [estado(200)], '{"dato_correcto": "hombre"}'),
        etapa('reabre a En proceso asesor (40)', '{"estatus_id": {{estatusEnProceso}}, "avance_porcentaje": 40}'),
        cliente('reabrir la etapa no copia: el sexo sigue en mujer', "pm.test('sexo intacto', () => pm.expect(c.sexo).to.eql('mujer'));"),
        etapa('a Finalizado otra vez copia el sexo nuevo y deja lo demás igual', '{"estatus_id": {{estatusFinalizado}}}'),
        cliente('el sexo cambió a hombre; el resto igual (dato igual no se reescribe)', "pm.test('hombre y lo demás igual', () => { pm.expect(c.sexo).to.eql('hombre'); pm.expect(c.curp).to.eql('PEPJ700517HQRRRN09'); pm.expect(c.nombre).to.eql('María José'); });"),
      ],
    },
    {
      name: '99 Limpieza',
      item: ['corrCurp', 'corrSexo', 'corrNacimiento', 'corrNombre', 'corrActa'].map((v) => peticion(`[D2] DELETE correcciones ${v}`, 'DELETE', `${C}/correcciones/{{${v}}}`, 'tokenAsesor1', [estado(200, 204)])),
    },
  ],
};
writeFileSync(salida, JSON.stringify(coleccion, null, 2));
console.log(`Colección escrita en ${salida}: ${coleccion.item.reduce((n, c) => n + c.item.length, 0)} peticiones.`);
