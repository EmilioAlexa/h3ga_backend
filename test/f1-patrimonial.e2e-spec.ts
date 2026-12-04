import { randomUUID } from 'node:crypto';
import { BaseF1, iniciarBaseF1 } from './f1-base';

// Situación patrimonial y sus hijos del F1 (GET y PUT de la situación; GET, POST y PUT de hijos) con las rutas de Isaac contra
// PostgreSQL de pruebas real. Portadas de las pruebas de secciones de Isaac, más: sin diagnóstico (409), 1:1, importes como número,
// hijos reemplazados, solo el asesor, pausados, concurrencia y que no se toque otro cliente. Crea sus datos y los borra.
jest.setTimeout(240_000);

describe('F1: situación patrimonial e hijos con PostgreSQL de pruebas', () => {
  let b: BaseF1;
  const base = (c: string) => `/clientes/${c}/diagnostico/situacion-patrimonial`;
  const conDiagnostico = async (s: string, extra: Record<string, unknown> = {}) => {
    const c = await b.cliente(b.asesorA, s, extra);
    const d = await b.prisma.diagnostico_especializado.create({ data: { cliente_id: c, asesor_id: b.asesorA }, select: { id: true } });
    return { c, d: d.id };
  };
  const filasHijos = (c: string) => b.prisma.situacion_patrimonial_hijos.findMany({ where: { situacion_patrimonial: { diagnostico_especializado: { cliente_id: c } } } });

  beforeAll(async () => {
    b = await iniciarBaseF1('PAT');
  }, 90_000);
  afterAll(async () => {
    if (b) await b.limpiar();
  }, 180_000);

  it('GET sin registro responde 200 vacío (null) y hijos []; sin diagnóstico también', async () => {
    const sinDiag = await b.cliente(b.asesorA, 'sin-diag');
    const { c } = await conDiagnostico('sin-pat');
    for (const cliente of [sinDiag, c]) {
      const r = await b.get(base(cliente), b.tokens.A).expect(200);
      expect(r.text === '' || r.body === null || Object.keys(r.body).length === 0).toBe(true);
      expect((await b.get(`${base(cliente)}/hijos`, b.tokens.A).expect(200)).body).toEqual([]);
    }
  });

  it('PUT crea (importes como número, enums, resto en null), es idempotente (1:1, mismo id) y reemplaza: lo no enviado vuelve a null', async () => {
    const { c, d } = await conDiagnostico('put');
    const cuerpo = { saldo_cuenta_individual: 150000.5, ingreso_mensual: 20000, bienes_patrimoniales: 'Casa', estado_salud: 'regular', estado_civil: 'casado', edad_conyuge: 58, seguros: 'GMM' };
    const r1 = await b.put(base(c), b.tokens.A, cuerpo).expect(200);
    expect(r1.body).toMatchObject({ diagnostico_f1_id: d, saldo_cuenta_individual: 150000.5, ingreso_mensual: 20000, estado_salud: 'regular', estado_civil: 'casado', edad_conyuge: 58, seguros: 'GMM', padecimientos: null, ingreso_conyuge: null });
    expect(typeof r1.body.saldo_cuenta_individual).toBe('number');
    expect((await b.get(base(c), b.tokens.A).expect(200)).body).toEqual(r1.body);
    const r2 = await b.put(base(c), b.tokens.A, { seguros: 'Vida' }).expect(200);
    expect(r2.body.id).toBe(r1.body.id);
    expect(r2.body).toMatchObject({ seguros: 'Vida', saldo_cuenta_individual: null, estado_civil: null, edad_conyuge: null, bienes_patrimoniales: null });
    expect(await b.prisma.situacion_patrimonial.count({ where: { diagnostico_f1_id: d } })).toBe(1);
    await b.put(base(c), b.tokens.A, {}).expect(200);
    expect((await b.get(base(c), b.tokens.A)).body).toMatchObject({ seguros: null });
  });

  it('PUT sin diagnóstico: 409 "Primero crea el diagnóstico especializado (F1)." y no crea filas', async () => {
    const c = await b.cliente(b.asesorA, 'put-sin-diag');
    const r = await b.put(base(c), b.tokens.A, { seguros: 'x' }).expect(409);
    expect(r.body.message).toBe('Primero crea el diagnóstico especializado (F1).');
    expect(await b.prisma.situacion_patrimonial.count()).toBeGreaterThanOrEqual(0);
    expect(await b.prisma.situacion_patrimonial.count({ where: { diagnostico_especializado: { cliente_id: c } } })).toBe(0);
  });

  it('validación 400 sin cambiar lo guardado: negativos, decimales de más, fuera de rango, enums, enteros, textos con NUL, tipos y campos extra', async () => {
    const { c } = await conDiagnostico('val');
    await b.put(base(c), b.tokens.A, { seguros: 'original' }).expect(200);
    const malos: object[] = [{ ingreso_mensual: -1 }, { ingreso_mensual: 1.234 }, { saldo_cuenta_individual: 10000000000 }, { ingreso_conyuge: 'mucho' }, { estado_salud: 'pésimo' }, { estado_civil: 'x' }, { edad_conyuge: 121 }, { edad_conyuge: -1 }, { edad_conyuge: 1.5 }, { seguros: `a${String.fromCharCode(0)}b` }, { padecimientos: 5 }, { diagnostico_f1_id: randomUUID() }, { id: randomUUID() }, { otro: 1 }];
    for (const malo of malos) expect({ malo, estado: (await b.put(base(c), b.tokens.A, malo)).status }).toEqual({ malo, estado: 400 });
    expect((await b.get(base(c), b.tokens.A)).body.seguros).toBe('original');
  });

  it('hijos: POST sin situación patrimonial 409; POST agrega (discapacidad false por omisión) y GET los lista en orden de captura', async () => {
    const { c } = await conDiagnostico('hijos-post');
    const sin = await b.post(`${base(c)}/hijos`, b.tokens.A, { edad: 5 }).expect(409);
    expect(sin.body.message).toBe('Primero registra la situación patrimonial.');
    await b.put(base(c), b.tokens.A, {}).expect(200);
    const h1 = await b.post(`${base(c)}/hijos`, b.tokens.A, { edad: 5 }).expect(201);
    expect(h1.body).toEqual({ id: expect.any(String), situacion_patrimonial_id: expect.any(String), edad: 5, tiene_discapacidad: false });
    await b.post(`${base(c)}/hijos`, b.tokens.A, { edad: 12, tiene_discapacidad: true }).expect(201);
    await b.post(`${base(c)}/hijos`, b.tokens.A, { edad: 0 }).expect(201);
    const lista = (await b.get(`${base(c)}/hijos`, b.tokens.A).expect(200)).body as Array<{ edad: number; tiene_discapacidad: boolean }>;
    expect(lista.map((h) => [h.edad, h.tiene_discapacidad])).toEqual([[5, false], [12, true], [0, false]]);
  });

  it('hijos: PUT reemplaza la lista completa, [] la vacía, y un PUT de la situación patrimonial conserva a los hijos', async () => {
    const { c } = await conDiagnostico('hijos-put');
    await b.put(base(c), b.tokens.A, {}).expect(200);
    const r = await b.put(`${base(c)}/hijos`, b.tokens.A, { items: [{ edad: 3 }, { edad: 7, tiene_discapacidad: true }] }).expect(200);
    expect(r.body.map((h: { edad: number }) => h.edad)).toEqual([3, 7]);
    const r2 = await b.put(`${base(c)}/hijos`, b.tokens.A, { items: [{ edad: 9 }] }).expect(200);
    expect(r2.body).toHaveLength(1);
    expect(await filasHijos(c)).toHaveLength(1);
    await b.put(base(c), b.tokens.A, { seguros: 'x' }).expect(200);
    expect(await filasHijos(c)).toHaveLength(1);
    expect((await b.put(`${base(c)}/hijos`, b.tokens.A, { items: [] }).expect(200)).body).toEqual([]);
    expect(await filasHijos(c)).toHaveLength(0);
  });

  it('hijos: PUT sin situación patrimonial 409 sin tocar nada; 400 por edad inválida o elementos mal formados sin cambiar la lista', async () => {
    const sin = await conDiagnostico('hijos-sin');
    expect((await b.put(`${base(sin.c)}/hijos`, b.tokens.A, { items: [] }).expect(409)).body.message).toBe('Primero registra la situación patrimonial.');
    const { c } = await conDiagnostico('hijos-400');
    await b.put(base(c), b.tokens.A, {}).expect(200);
    await b.put(`${base(c)}/hijos`, b.tokens.A, { items: [{ edad: 4 }] }).expect(200);
    const malos: object[] = [{ items: [{ edad: -1 }] }, { items: [{ edad: 121 }] }, { items: [{ edad: 1.5 }] }, { items: [{}] }, { items: [{ edad: 1, tiene_discapacidad: 'si' }] }, { items: [{ edad: 1, x: 1 }] }, { items: [null] }, { items: 'no' }, {}, { items: Array.from({ length: 101 }, () => ({ edad: 1 })) }];
    for (const malo of malos) expect({ malo, estado: (await b.put(`${base(c)}/hijos`, b.tokens.A, malo)).status }).toEqual({ malo, estado: 400 });
    for (const malo of [{}, { edad: 121 }, { edad: 'x' }, { edad: 1, extra: true }]) expect((await b.post(`${base(c)}/hijos`, b.tokens.A, malo)).status).toBe(400);
    expect((await filasHijos(c)).map((h) => h.edad)).toEqual([4]);
  });

  it('un reemplazo de hijos no toca a los de otro cliente ni a otra situación', async () => {
    const a = await conDiagnostico('aisl-a');
    const otro = await conDiagnostico('aisl-b');
    for (const x of [a, otro]) await b.put(base(x.c), b.tokens.A, {}).expect(200);
    await b.put(`${base(otro.c)}/hijos`, b.tokens.A, { items: [{ edad: 1 }, { edad: 2 }] }).expect(200);
    await b.put(`${base(a.c)}/hijos`, b.tokens.A, { items: [{ edad: 8 }] }).expect(200);
    await b.put(`${base(a.c)}/hijos`, b.tokens.A, { items: [] }).expect(200);
    expect(await filasHijos(otro.c)).toHaveLength(2);
  });

  it('PUT simultáneos de hijos: todos 200 y la lista queda exactamente con los elementos de uno de ellos', async () => {
    const { c } = await conDiagnostico('conc');
    await b.put(base(c), b.tokens.A, {}).expect(200);
    const juegos = [[{ edad: 1 }, { edad: 2 }, { edad: 3 }], [{ edad: 10 }, { edad: 20 }], [{ edad: 30 }]];
    const rs = await Promise.all(juegos.map((items) => b.put(`${base(c)}/hijos`, b.tokens.A, { items })));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    const final = (await filasHijos(c)).map((h) => h.edad).sort((x, y) => (x ?? 0) - (y ?? 0));
    expect(juegos.map((j) => j.map((x) => x.edad).sort((x, y) => x - y))).toContainEqual(final);
  });

  it('roles por ruta: asesor dueño 200; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; asesor ajeno e inexistente 404', async () => {
    const { c } = await conDiagnostico('roles');
    await b.autorizar(c, b.auxiliar, true);
    await b.put(base(c), b.tokens.A, {}).expect(200);
    const rutas: Array<[string, string, object | undefined, number]> = [
      ['get', base(c), undefined, 200], ['put', base(c), {}, 200],
      ['get', `${base(c)}/hijos`, undefined, 200], ['post', `${base(c)}/hijos`, { edad: 2 }, 201], ['put', `${base(c)}/hijos`, { items: [] }, 200],
    ];
    for (const [m, url, cuerpo, ok] of rutas) {
      const llamar = (u: string, t?: string) => (b as unknown as Record<string, (r: string, t?: string, c?: object) => Promise<{ status: number }>>)[m](u, t, cuerpo);
      const reemplazo = (u: string) => u.replace(c, randomUUID());
      expect({ m, url, r: [(await llamar(url, b.tokens.A)).status, (await llamar(url, b.tokens.aux)).status, (await llamar(url, b.tokens.admin)).status, (await llamar(url, b.tokens.fin)).status, (await llamar(url)).status, (await llamar(url, b.tokens.B)).status, (await llamar(reemplazo(url), b.tokens.A)).status] })
        .toEqual({ m, url, r: [ok, 403, 403, 403, 401, 404, 404] });
    }
  });

  it('un cliente pausado: GET lee y las tres escrituras dan 409 sin cambiar nada', async () => {
    const { c } = await conDiagnostico('pausado');
    await b.put(base(c), b.tokens.A, { seguros: 'antes' }).expect(200);
    await b.post(`${base(c)}/hijos`, b.tokens.A, { edad: 6 }).expect(201);
    await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
    expect((await b.get(base(c), b.tokens.A).expect(200)).body.seguros).toBe('antes');
    expect((await b.get(`${base(c)}/hijos`, b.tokens.A).expect(200)).body).toHaveLength(1);
    for (const r of [await b.put(base(c), b.tokens.A, { seguros: 'despues' }), await b.post(`${base(c)}/hijos`, b.tokens.A, { edad: 1 }), await b.put(`${base(c)}/hijos`, b.tokens.A, { items: [] })]) {
      expect(r.status).toBe(409);
      expect(r.body.message).toBe('El cliente está pausado.');
    }
    expect((await b.get(base(c), b.tokens.A)).body.seguros).toBe('antes');
    expect(await filasHijos(c)).toHaveLength(1);
  });

  it('ninguna entrada responde 500: JSON roto, cuerpos que no son objeto, ids inválidos y valores extremos', async () => {
    const { c } = await conDiagnostico('sin500');
    await b.put(base(c), b.tokens.A, {}).expect(200);
    const estados: Array<[string, number]> = [];
    for (const url of [base(c), `${base(c)}/hijos`]) {
      for (const crudo of ['', '{', 'null', '[]', '"texto"', '123', '{"items":{}}', '{"items":[null]}', '{"edad":1e309}']) {
        estados.push([`PUT ${url} ${crudo}`, (await b.put(url, b.tokens.A).set('Content-Type', 'application/json').send(crudo)).status]);
      }
    }
    estados.push(['POST hijo enorme', (await b.post(`${base(c)}/hijos`, b.tokens.A, { edad: 1e21 })).status]);
    estados.push(['PUT texto enorme', (await b.put(base(c), b.tokens.A, { bienes_patrimoniales: 'x'.repeat(200_000) })).status]);
    for (const id of ['no-es-uuid', '%00', '0']) estados.push([`GET ${id}`, (await b.get(base(id), b.tokens.A)).status]);
    for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
  });

  it('las escrituras recalculan el avance de la etapa 1 (situación patrimonial completa = una sección)', async () => {
    const { c } = await conDiagnostico('avance');
    await b.etapa(c, 1, 'Por iniciar', 0);
    await b.put(base(c), b.tokens.A, { seguros: 'x' }).expect(200);
    const etapa = await b.prisma.etapas_tramite.findFirstOrThrow({ where: { cliente_id: c, etapas_proceso: { numero_paso: 1 } }, select: { avance_porcentaje: true, estatus_tramite: { select: { nombre: true } } } });
    expect(etapa.estatus_tramite.nombre).toBe('En proceso asesor');
    expect(etapa.avance_porcentaje).toBeGreaterThanOrEqual(25);
  });
});
