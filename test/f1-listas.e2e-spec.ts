import { randomUUID } from 'node:crypto';
import { BaseF1, iniciarBaseF1 } from './f1-base';

// Las 11 listas completas del F1 (GET y PUT que reemplaza) con las rutas de Isaac contra PostgreSQL de pruebas real: motor
// genérico con lista blanca. Portadas de CP-122 a CP-124, más: todas las listas, reemplazo, «Otro», repetidos, catálogo
// inexistente, sin dueño (409), solo el asesor, pausados, concurrencia y que no se toque otro cliente. Crea sus datos y los borra.
jest.setTimeout(240_000);

interface Lista {
  clave: string;
  tabla: string;
  dueno: 'diagnostico' | 'recuperacion' | 'retroactivo';
  catalogo?: { columna: string; tabla: string };
  validos: object[]; // dos elementos válidos
  campoComun: string; // campo de texto que se devuelve tal cual
}
const LISTAS: Lista[] = [
  { clave: 'objetivos', tabla: 'diagnostico_objetivos', dueno: 'diagnostico', catalogo: { columna: 'objetivo_id', tabla: 'objetivo_diagnostico' }, validos: [], campoComun: 'detalle_otro' },
  { clave: 'estrategias-recomendadas', tabla: 'diagnostico_estrategias_recomendadas', dueno: 'diagnostico', catalogo: { columna: 'estrategia_id', tabla: 'estrategia_recomendada_tipo' }, validos: [], campoComun: 'detalle_otro' },
  { clave: 'inconsistencias-generales', tabla: 'diagnostico_inconsistencias_generales', dueno: 'diagnostico', catalogo: { columna: 'tipo_id', tabla: 'tipo_inconsistencia_detectada' }, validos: [], campoComun: 'detalle_otro' },
  { clave: 'objetivos-modalidad-10', tabla: 'diagnostico_objetivos_m10', dueno: 'diagnostico', catalogo: { columna: 'objetivo_id', tabla: 'objetivo_modalidad_10' }, validos: [], campoComun: 'detalle_otro' },
  { clave: 'objetivos-modalidad-40', tabla: 'diagnostico_objetivos_m40', dueno: 'diagnostico', catalogo: { columna: 'objetivo_id', tabla: 'objetivo_modalidad_40' }, validos: [], campoComun: 'detalle_otro' },
  { clave: 'recuperacion-gestiones', tabla: 'recuperacion_gestiones', dueno: 'recuperacion', catalogo: { columna: 'tipo_gestion_id', tabla: 'tipo_gestion_recuperacion' }, validos: [], campoComun: 'detalle_otro' },
  { clave: 'recuperacion-evidencias', tabla: 'recuperacion_evidencias', dueno: 'recuperacion', catalogo: { columna: 'tipo_evidencia_id', tabla: 'tipo_evidencia_recuperacion' }, validos: [], campoComun: 'detalle_otro' },
  { clave: 'documentos', tabla: 'diagnostico_documentos', dueno: 'diagnostico', catalogo: { columna: 'tipo_documento_id', tabla: 'tipo_documento_diagnostico' }, validos: [], campoComun: 'observaciones' },
  { clave: 'criterios-modalidad-10', tabla: 'modalidad10_criterios', dueno: 'diagnostico', validos: [{ criterio: 'Edad mínima', cumple: true, observaciones: 'ok' }, { criterio: 'Semanas', cumple: false }], campoComun: 'criterio' },
  { clave: 'criterios-modalidad-40', tabla: 'modalidad40_criterios', dueno: 'diagnostico', validos: [{ criterio: 'Baja del régimen', cumplimiento: 'cumple' }, { criterio: 'Plazo', cumplimiento: 'requiere_validar', observaciones: 'revisar' }], campoComun: 'criterio' },
  { clave: 'conveniencia-retroactivo', tabla: 'retroactivo_evaluacion_conveniencia', dueno: 'retroactivo', validos: [{ pregunta: '¿Conviene?', respuesta: true }, { pregunta: '¿Hay plazo?' }], campoComun: 'pregunta' },
];

describe('F1: listas completas con PostgreSQL de pruebas', () => {
  let b: BaseF1;
  const ruta = (c: string, clave: string) => `/clientes/${c}/diagnostico/${clave}`;
  // Cliente con diagnóstico, análisis de recuperación y de retroactivo (lo que cuelga de cada dueño).
  const completo = async (s: string, extra: Record<string, unknown> = {}) => {
    const c = await b.cliente(b.asesorA, s, extra);
    const d = await b.prisma.diagnostico_especializado.create({ data: { cliente_id: c, asesor_id: b.asesorA }, select: { id: true } });
    await b.prisma.analisis_recuperacion_semanas.create({ data: { diagnostico_id: d.id, aplica: 'si' } });
    await b.prisma.analisis_modalidad40_retroactivo.create({ data: { diagnostico_id: d.id } });
    return { c, d: d.id };
  };
  const idsCatalogo = async (tabla: string) => (await b.prisma.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM ${tabla} ORDER BY id`)).map((f) => f.id);
  const elementos = async (l: Lista): Promise<object[]> => {
    if (!l.catalogo) return l.validos;
    const ids = await idsCatalogo(l.catalogo.tabla);
    return [{ [l.catalogo.columna]: ids[1], [l.campoComun]: 'Otro: detalle uno' }, { [l.catalogo.columna]: ids[0] }];
  };
  const columnaDueno = { diagnostico: 'diagnostico_id', recuperacion: 'analisis_id', retroactivo: 'retroactivo_id' } as const;
  const en = async (l: Lista, c: string) => {
    const d = await b.prisma.diagnostico_especializado.findUniqueOrThrow({ where: { cliente_id: c }, select: { id: true, analisis_recuperacion_semanas: { select: { id: true } }, analisis_modalidad40_retroactivo: { select: { id: true } } } });
    const dueno = l.dueno === 'diagnostico' ? d.id : l.dueno === 'recuperacion' ? d.analisis_recuperacion_semanas!.id : d.analisis_modalidad40_retroactivo!.id;
    return b.prisma.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * FROM ${l.tabla} WHERE ${columnaDueno[l.dueno]} = '${dueno}'::uuid`);
  };

  beforeAll(async () => {
    b = await iniciarBaseF1('LIS');
  }, 90_000);
  afterAll(async () => {
    if (b) await b.limpiar();
  }, 180_000);

  it('las 11 listas: GET vacío; PUT reemplaza (devuelve la lista nueva, ordenada); otro PUT reemplaza lo anterior; [] la vacía; GET lee lo guardado', async () => {
    const { c } = await completo('todas');
    for (const l of LISTAS) {
      const url = ruta(c, l.clave);
      expect({ clave: l.clave, vacio: (await b.get(url, b.tokens.A).expect(200)).body }).toEqual({ clave: l.clave, vacio: [] });
      const items = await elementos(l);
      const r = await b.put(url, b.tokens.A, { items }).expect(200);
      expect({ clave: l.clave, n: r.body.length }).toEqual({ clave: l.clave, n: items.length });
      expect((await b.get(url, b.tokens.A).expect(200)).body).toEqual(r.body);
      if (l.catalogo) {
        const ids = (r.body as Array<Record<string, number>>).map((f) => f[l.catalogo!.columna]);
        expect(ids).toEqual([...ids].sort((x, y) => x - y)); // ordenada por el catálogo
        expect((r.body as Array<Record<string, unknown>>).find((f) => f[l.campoComun] === 'Otro: detalle uno')).toBeDefined();
      } else {
        expect((r.body as Array<Record<string, unknown>>).map((f) => f[l.campoComun])).toEqual((items as Array<Record<string, unknown>>).map((i) => i[l.campoComun])); // orden de captura
        for (const f of r.body as Array<{ id: string }>) expect(f.id).toMatch(/^[0-9a-f-]{36}$/);
      }
      // reemplazo: solo queda el primer elemento
      const uno = await b.put(url, b.tokens.A, { items: [items[0]] }).expect(200);
      expect({ clave: l.clave, n: uno.body.length }).toEqual({ clave: l.clave, n: 1 });
      expect((await en(l, c)).length).toBe(1);
      await b.put(url, b.tokens.A, { items: [] }).expect(200);
      expect((await b.get(url, b.tokens.A)).body).toEqual([]);
      expect((await en(l, c)).length).toBe(0);
    }
  });

  it('una lista no toca las demás ni a otro cliente', async () => {
    const a = await completo('aislada-a');
    const otro = await completo('aislada-b');
    const objetivos = LISTAS[0];
    const documentos = LISTAS[7];
    await b.put(ruta(otro.c, 'objetivos'), b.tokens.A, { items: await elementos(objetivos) }).expect(200);
    await b.put(ruta(a.c, 'documentos'), b.tokens.A, { items: await elementos(documentos) }).expect(200);
    await b.put(ruta(a.c, 'objetivos'), b.tokens.A, { items: [] }).expect(200);
    expect((await b.get(ruta(a.c, 'documentos'), b.tokens.A)).body).toHaveLength(2);
    expect((await b.get(ruta(otro.c, 'objetivos'), b.tokens.A)).body).toHaveLength(2);
    expect((await b.get(ruta(a.c, 'objetivos'), b.tokens.A)).body).toEqual([]);
  });

  it('el valor de «Otro: detalle» y los textos se recortan y se guardan tal cual; los campos omitidos quedan en null', async () => {
    const { c } = await completo('otro');
    const ids = await idsCatalogo('objetivo_diagnostico');
    const r = await b.put(ruta(c, 'objetivos'), b.tokens.A, { items: [{ objetivo_id: ids[0], detalle_otro: '  Mudarme a Mérida  ' }, { objetivo_id: ids[1] }] }).expect(200);
    expect(r.body).toEqual([
      { diagnostico_id: expect.any(String), objetivo_id: ids[0], detalle_otro: 'Mudarme a Mérida' },
      { diagnostico_id: expect.any(String), objetivo_id: ids[1], detalle_otro: null },
    ]);
    const doc = await b.put(ruta(c, 'documentos'), b.tokens.A, { items: [{ tipo_documento_id: (await idsCatalogo('tipo_documento_diagnostico'))[0], recibido: true }] }).expect(200);
    expect(doc.body[0]).toMatchObject({ recibido: true, observaciones: null });
  });

  it('documentos del F1: acepta los 15 tipos (los 9 de siempre y los 6 de la matriz) y sigue rechazando uno fuera del catálogo', async () => {
    const { c } = await completo('doc15');
    const ids = await idsCatalogo('tipo_documento_diagnostico');
    expect(ids).toHaveLength(15);
    const r = await b.put(ruta(c, 'documentos'), b.tokens.A, { items: ids.map((id, i) => ({ tipo_documento_id: id, recibido: i % 2 === 0 })) }).expect(200);
    expect(r.body.map((x: { tipo_documento_id: number }) => x.tipo_documento_id).sort((a: number, z: number) => a - z)).toEqual([...ids].sort((a, z) => a - z));
    await b.put(ruta(c, 'documentos'), b.tokens.A, { items: [{ tipo_documento_id: Math.max(...ids) + 100, recibido: true }] }).expect(400);
  });

  it('CP-122 sin el dueño de la lista: GET responde [] y PUT 409 con el mensaje que dice qué falta', async () => {
    const sinDiag = await b.cliente(b.asesorA, 'sin-diag');
    const soloDiag = await b.cliente(b.asesorA, 'solo-diag');
    await b.prisma.diagnostico_especializado.create({ data: { cliente_id: soloDiag, asesor_id: b.asesorA } });
    for (const l of LISTAS) {
      expect((await b.get(ruta(sinDiag, l.clave), b.tokens.A).expect(200)).body).toEqual([]);
      const esperado = { diagnostico: 'Primero crea el diagnóstico especializado (F1).', recuperacion: 'Primero registra el análisis de recuperación de semanas.', retroactivo: 'Primero registra el análisis de Modalidad 40 con pago retroactivo.' }[l.dueno];
      const r = await b.put(ruta(sinDiag, l.clave), b.tokens.A, { items: [] }).expect(409);
      expect({ clave: l.clave, mensaje: r.body.message }).toEqual({ clave: l.clave, mensaje: esperado });
    }
    const rec = await b.put(ruta(soloDiag, 'recuperacion-gestiones'), b.tokens.A, { items: [] }).expect(409);
    expect(rec.body.message).toBe('Primero registra el análisis de recuperación de semanas.');
    const retro = await b.put(ruta(soloDiag, 'conveniencia-retroactivo'), b.tokens.A, { items: [] }).expect(409);
    expect(retro.body.message).toBe('Primero registra el análisis de Modalidad 40 con pago retroactivo.');
    await b.put(ruta(soloDiag, 'objetivos'), b.tokens.A, { items: [] }).expect(200);
  });

  it('validación: 400 sin cambiar lo guardado: no lista, elementos mal formados, repetidos, catálogo inexistente, más de 100, campos extra y NUL', async () => {
    const { c } = await completo('valida');
    const url = ruta(c, 'objetivos');
    const ids = await idsCatalogo('objetivo_diagnostico');
    await b.put(url, b.tokens.A, { items: [{ objetivo_id: ids[0] }] }).expect(200);
    const NUL = String.fromCharCode(0);
    const malos: Array<[string, unknown]> = [
      ['sin items', {}],
      ['items no es lista', { items: 'x' }],
      ['items null', { items: null }],
      ['elemento no objeto', { items: ['x'] }],
      ['id como texto', { items: [{ objetivo_id: '1' }] }],
      ['id cero', { items: [{ objetivo_id: 0 }] }],
      ['id decimal', { items: [{ objetivo_id: 1.5 }] }],
      ['id inexistente', { items: [{ objetivo_id: 32000 }] }],
      ['repetidos', { items: [{ objetivo_id: ids[0] }, { objetivo_id: ids[0] }] }],
      ['campo extra en el elemento', { items: [{ objetivo_id: ids[0], diagnostico_id: randomUUID() }] }],
      ['campo extra en el cuerpo', { items: [], otro: 1 }],
      ['detalle largo', { items: [{ objetivo_id: ids[0], detalle_otro: 'x'.repeat(1001) }] }],
      ['NUL', { items: [{ objetivo_id: ids[0], detalle_otro: `a${NUL}b` }] }],
      ['más de 100', { items: Array.from({ length: 101 }, (_, i) => ({ objetivo_id: i + 1 })) }],
    ];
    for (const [caso, cuerpo] of malos) {
      const r = await b.put(url, b.tokens.A, cuerpo as object);
      expect({ caso, estado: r.status }).toEqual({ caso, estado: 400 });
    }
    expect((await b.get(url, b.tokens.A)).body).toHaveLength(1);
    // criterios: el enumerado y los obligatorios
    await b.put(ruta(c, 'criterios-modalidad-40'), b.tokens.A, { items: [{ criterio: 'a', cumplimiento: 'tal vez' }] }).expect(400);
    await b.put(ruta(c, 'criterios-modalidad-40'), b.tokens.A, { items: [{ criterio: 'a' }] }).expect(400);
    await b.put(ruta(c, 'criterios-modalidad-10'), b.tokens.A, { items: [{ criterio: '  ' }] }).expect(400);
    await b.put(ruta(c, 'conveniencia-retroactivo'), b.tokens.A, { items: [{ respuesta: true }] }).expect(400);
  });

  it('un reemplazo que falla a la mitad (catálogo inexistente en el segundo elemento) no deja la lista a medias', async () => {
    const { c } = await completo('atomico');
    const url = ruta(c, 'objetivos');
    const ids = await idsCatalogo('objetivo_diagnostico');
    await b.put(url, b.tokens.A, { items: [{ objetivo_id: ids[0] }] }).expect(200);
    const r = await b.put(url, b.tokens.A, { items: [{ objetivo_id: ids[1] }, { objetivo_id: 32000 }] }).expect(400);
    expect(r.body.message).toBe('Algún elemento indicado no existe en el catálogo.');
    expect(((await b.get(url, b.tokens.A)).body as Array<{ objetivo_id: number }>).map((f) => f.objetivo_id)).toEqual([ids[0]]);
  });

  it('PUT simultáneos de la misma lista: todos 200 y la lista queda con exactamente los elementos de uno de ellos', async () => {
    const { c } = await completo('carrera');
    const ids = await idsCatalogo('objetivo_diagnostico');
    const juegos = [[ids[0]], [ids[1]], [ids[0], ids[1]], [ids[2]]];
    const rs = await Promise.all(juegos.map((j) => b.put(ruta(c, 'objetivos'), b.tokens.A, { items: j.map((id) => ({ objetivo_id: id })) })));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const final = ((await b.get(ruta(c, 'objetivos'), b.tokens.A)).body as Array<{ objetivo_id: number }>).map((f) => f.objetivo_id);
    expect(juegos.map((j) => [...j].sort((x, y) => x - y).join())).toContain(final.join());
  });

  it('CP-123 asesor dueño 200; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; asesor ajeno y cliente inexistente 404; en todas las listas', async () => {
    const { c } = await completo('roles');
    await b.autorizar(c, b.auxiliar, true);
    for (const l of LISTAS) {
      const url = ruta(c, l.clave);
      for (const [m, cuerpo] of [['get', undefined], ['put', { items: [] }]] as const) {
        const llamar = (u: string, t?: string) => (b[m] as (r: string, t?: string, c?: object) => Promise<{ status: number }>)(u, t, cuerpo);
        const r = {
          clave: l.clave,
          m,
          dueno: (await llamar(url, b.tokens.A)).status,
          aux: (await llamar(url, b.tokens.aux)).status,
          admin: (await llamar(url, b.tokens.admin)).status,
          fin: (await llamar(url, b.tokens.fin)).status,
          sin: (await llamar(url)).status,
          ajeno: (await llamar(url, b.tokens.B)).status,
          inexistente: (await llamar(ruta(randomUUID(), l.clave), b.tokens.A)).status,
        };
        expect(r).toEqual({ clave: l.clave, m, dueno: 200, aux: 403, admin: 403, fin: 403, sin: 401, ajeno: 404, inexistente: 404 });
      }
    }
  });

  it('un cliente pausado: GET lee y PUT da 409 sin cambiar la lista', async () => {
    const { c } = await completo('pausado');
    const ids = await idsCatalogo('objetivo_diagnostico');
    await b.put(ruta(c, 'objetivos'), b.tokens.A, { items: [{ objetivo_id: ids[0] }] }).expect(200);
    await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
    expect((await b.get(ruta(c, 'objetivos'), b.tokens.A).expect(200)).body).toHaveLength(1);
    const r = await b.put(ruta(c, 'objetivos'), b.tokens.A, { items: [] }).expect(409);
    expect(r.body.message).toBe('El cliente está pausado.');
    expect((await b.get(ruta(c, 'objetivos'), b.tokens.A)).body).toHaveLength(1);
  });

  it('CP-124 ninguna entrada responde 500 en las listas: cuerpos que no son objeto, JSON roto y valores extremos', async () => {
    const { c } = await completo('sin500');
    const estados: Array<[string, number]> = [];
    for (const l of LISTAS) {
      for (const crudo of ['', '{', 'null', '[]', '"texto"', '123', '{"items":{}}', '{"items":[null]}']) {
        estados.push([`${l.clave} ${crudo}`, (await b.put(ruta(c, l.clave), b.tokens.A).set('Content-Type', 'application/json').send(crudo)).status]);
      }
      estados.push([`${l.clave} enorme`, (await b.put(ruta(c, l.clave), b.tokens.A, { items: [{ objetivo_id: 1e21, criterio: 'x'.repeat(100_000), pregunta: 1e309 }] })).status]);
    }
    for (const id of ['no-es-uuid', '%00', '0']) estados.push([`GET ${id}`, (await b.get(ruta(id, 'objetivos'), b.tokens.A)).status]);
    for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
  });

  it('no existen rutas de lista fuera de la lista blanca: otra clave da 404 y no consulta tablas', async () => {
    const { c } = await completo('otra');
    for (const clave of ['clientes', 'usuarios', 'objetivos; drop table clientes', 'hijos', '..%2Fclientes']) {
      expect({ clave, estado: (await b.get(ruta(c, clave), b.tokens.A)).status }).toEqual({ clave, estado: 404 });
      expect({ clave, estado: (await b.put(ruta(c, clave), b.tokens.A, { items: [] })).status }).toEqual({ clave, estado: 404 });
    }
  });
});
