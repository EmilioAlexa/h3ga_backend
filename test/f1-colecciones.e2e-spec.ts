import { randomUUID } from 'node:crypto';
import { BaseF1, iniciarBaseF1 } from './f1-base';

// Escenarios de pensión, plan de acción y periodos de inconsistencias del F1 (GET, POST, PATCH y DELETE de cada uno) con las rutas de
// Isaac contra PostgreSQL de pruebas real. Portadas de las pruebas de secciones de Isaac, más: orden único de escenarios (409 y
// simultáneos), valores por omisión, null que borra, 404 de elementos ajenos, solo el asesor, pausados y sin 500. Crea sus datos y los borra.
jest.setTimeout(240_000);

describe('F1: escenarios, plan de acción y periodos con PostgreSQL de pruebas', () => {
  let b: BaseF1;
  const esc = (c: string, id = '') => `/clientes/${c}/diagnostico/escenarios${id ? `/${id}` : ''}`;
  const plan = (c: string, id = '') => `/clientes/${c}/diagnostico/plan-accion${id ? `/${id}` : ''}`;
  const per = (c: string, id = '') => `/clientes/${c}/periodos-inconsistencias${id ? `/${id}` : ''}`;
  const conDiagnostico = async (s: string) => {
    const c = await b.cliente(b.asesorA, s);
    const d = await b.prisma.diagnostico_especializado.create({ data: { cliente_id: c, asesor_id: b.asesorA }, select: { id: true } });
    return { c, d: d.id };
  };
  const periodoValido = { nombre_patron: 'Patrón SA', periodo_reclamado: '2001-2003', semanas_esperadas: 100, evidencia_disponible: 'Recibos', accion_sugerida: 'Aclarar' };
  const NUL = String.fromCharCode(0);

  beforeAll(async () => {
    b = await iniciarBaseF1('COL');
  }, 90_000);
  afterAll(async () => {
    if (b) {
      await b.prisma.periodos_inconsistencias.deleteMany({ where: { clientes: { apellido_paterno: { startsWith: b.prefix } } } });
      await b.limpiar();
    }
  }, 180_000);

  it('escenarios: sin diagnóstico GET [] y POST 409; POST crea (importes como número, orden), GET ordena por orden y PATCH/DELETE operan', async () => {
    const sin = await b.cliente(b.asesorA, 'esc-sin');
    expect((await b.get(esc(sin), b.tokens.A).expect(200)).body).toEqual([]);
    expect((await b.post(esc(sin), b.tokens.A, { nombre_escenario: 'A', orden: 1 }).expect(409)).body.message).toBe('Primero crea el diagnóstico especializado (F1).');
    const { c } = await conDiagnostico('esc');
    const e2 = await b.post(esc(c), b.tokens.A, { nombre_escenario: 'Modalidad 40', orden: 2, semanas_proyectadas: 1000, pension_mensual_estimada: 15000.5, incremento_mensual: 3000, meses_recuperacion_inversion: 12.5, meses_modalidad_10: 12 }).expect(201);
    expect(e2.body).toMatchObject({ nombre_escenario: 'Modalidad 40', orden: 2, semanas_proyectadas: 1000, pension_mensual_estimada: 15000.5, meses_recuperacion_inversion: 12.5, inversion_total_estimada: 0, beneficio_a_5_anios: null });
    expect(typeof e2.body.pension_mensual_estimada).toBe('number');
    const e1 = await b.post(esc(c), b.tokens.A, { nombre_escenario: 'Base', orden: 1 }).expect(201);
    expect((await b.get(esc(c), b.tokens.A).expect(200)).body.map((e: { orden: number }) => e.orden)).toEqual([1, 2]);
    const p = await b.patch(esc(c, e1.body.id), b.tokens.A, { nombre_escenario: 'Base editado', salario_promedio_proyectado: 800.25 }).expect(200);
    expect(p.body).toMatchObject({ nombre_escenario: 'Base editado', salario_promedio_proyectado: 800.25, orden: 1 });
    const nulo = await b.patch(esc(c, e2.body.id), b.tokens.A, { semanas_proyectadas: null, pension_mensual_estimada: null }).expect(200);
    expect(nulo.body).toMatchObject({ semanas_proyectadas: null, pension_mensual_estimada: null, incremento_mensual: 3000, nombre_escenario: 'Modalidad 40' });
    expect((await b.patch(esc(c, e1.body.id), b.tokens.A, {}).expect(200)).body).toMatchObject({ nombre_escenario: 'Base editado' });
    await b.del(esc(c, e1.body.id), b.tokens.A).expect(204);
    expect((await b.get(esc(c), b.tokens.A)).body).toHaveLength(1);
    await b.post(esc(c), b.tokens.A, { nombre_escenario: 'Nuevo uno', orden: 1 }).expect(201); // el orden se liberó
  });

  it('escenarios: orden repetido 409 (POST y PATCH), orden fuera de 1 a 3 y datos inválidos 400, nombre y orden no se pueden borrar', async () => {
    const { c, d } = await conDiagnostico('esc-orden');
    const a = await b.post(esc(c), b.tokens.A, { nombre_escenario: 'A', orden: 1 }).expect(201);
    const bb = await b.post(esc(c), b.tokens.A, { nombre_escenario: 'B', orden: 2 }).expect(201);
    expect((await b.post(esc(c), b.tokens.A, { nombre_escenario: 'C', orden: 1 }).expect(409)).body.message).toBe('Ya existe un escenario con ese orden.');
    expect((await b.patch(esc(c, bb.body.id), b.tokens.A, { orden: 1 }).expect(409)).body.message).toBe('Ya existe un escenario con ese orden.');
    expect((await b.patch(esc(c, bb.body.id), b.tokens.A, { orden: 2, nombre_escenario: 'B2' }).expect(200)).body.nombre_escenario).toBe('B2'); // su propio orden no choca
    const base = { nombre_escenario: 'x', orden: 3 };
    const malos: object[] = [{ orden: 1 }, { nombre_escenario: 'x' }, { nombre_escenario: '', orden: 3 }, { nombre_escenario: 'x', orden: 0 }, { nombre_escenario: 'x', orden: 4 }, { nombre_escenario: 'x', orden: 1.5 }, { ...base, inversion_total_estimada: -1 }, { ...base, pension_mensual_estimada: 1.234 }, { ...base, meses_recuperacion_inversion: 1.25 }, { ...base, semanas_proyectadas: 3e9 }, { ...base, meses_modalidad_10: 40000 }, { nombre_escenario: `a${NUL}`, orden: 3 }, { ...base, diagnostico_f1_id: randomUUID() }, { ...base, id: randomUUID() }];
    for (const malo of malos) expect({ malo, estado: (await b.post(esc(c), b.tokens.A, malo)).status }).toEqual({ malo, estado: 400 });
    for (const malo of [{ nombre_escenario: null }, { nombre_escenario: '' }, { orden: null }, { orden: 9 }, { x: 1 }]) expect({ malo, estado: (await b.patch(esc(c, a.body.id), b.tokens.A, malo)).status }).toEqual({ malo, estado: 400 });
    expect(await b.prisma.escenario_pension.count({ where: { diagnostico_f1_id: d } })).toBe(2);
  });

  it('escenarios: POST simultáneos con el mismo orden: uno 201 y el resto 409, una sola fila', async () => {
    const { c, d } = await conDiagnostico('esc-conc');
    const rs = await Promise.all([1, 2, 3].map((n) => b.post(esc(c), b.tokens.A, { nombre_escenario: `S${n}`, orden: 1 })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await b.prisma.escenario_pension.count({ where: { diagnostico_f1_id: d } })).toBe(1);
  });

  it('periodos: cuelgan del cliente (POST sin diagnóstico 201), valores por omisión, orden de captura, PATCH parcial y DELETE', async () => {
    const c = await b.cliente(b.asesorA, 'per');
    expect((await b.get(per(c), b.tokens.A).expect(200)).body).toEqual([]);
    const p1 = await b.post(per(c), b.tokens.A, periodoValido).expect(201);
    expect(p1.body).toMatchObject({ cliente_id: c, ...periodoValido, semanas_reconocidas: 0, estatus: 'pendiente' });
    const p2 = await b.post(per(c), b.tokens.A, { ...periodoValido, periodo_reclamado: '2010', semanas_reconocidas: 40, estatus: 'en_tramite' }).expect(201);
    await b.post(per(c), b.tokens.A, { ...periodoValido, periodo_reclamado: '2015' }).expect(201);
    expect((await b.get(per(c), b.tokens.A)).body.map((p: { periodo_reclamado: string }) => p.periodo_reclamado)).toEqual(['2001-2003', '2010', '2015']);
    const e = await b.patch(per(c, p2.body.id), b.tokens.A, { estatus: 'recuperado', semanas_reconocidas: 100 }).expect(200);
    expect(e.body).toMatchObject({ estatus: 'recuperado', semanas_reconocidas: 100, periodo_reclamado: '2010', nombre_patron: 'Patrón SA' });
    expect((await b.patch(per(c, p2.body.id), b.tokens.A, {}).expect(200)).body.estatus).toBe('recuperado');
    await b.del(per(c, p1.body.id), b.tokens.A).expect(204);
    expect((await b.get(per(c), b.tokens.A)).body).toHaveLength(2);
    expect((await b.del(per(c, p1.body.id), b.tokens.A)).status).toBe(404);
  });

  it('periodos: validación 400 (faltantes, vacíos, null, rangos, enum, NUL, extra) sin cambiar lo guardado', async () => {
    const c = await b.cliente(b.asesorA, 'per-val');
    const p = await b.post(per(c), b.tokens.A, periodoValido).expect(201);
    const malos: object[] = [{}, { ...periodoValido, nombre_patron: '' }, { ...periodoValido, nombre_patron: null }, { ...periodoValido, semanas_esperadas: -1 }, { ...periodoValido, semanas_esperadas: 1.5 }, { ...periodoValido, semanas_esperadas: 3e9 }, { ...periodoValido, estatus: 'otro' }, { ...periodoValido, accion_sugerida: `a${NUL}` }, { ...periodoValido, cliente_id: randomUUID() }, { ...periodoValido, id: randomUUID() }, { ...periodoValido, nombre_patron: 'x'.repeat(501) }];
    for (const malo of malos) expect({ malo, estado: (await b.post(per(c), b.tokens.A, malo)).status }).toEqual({ malo, estado: 400 });
    for (const malo of [{ nombre_patron: null }, { periodo_reclamado: '' }, { semanas_esperadas: null }, { semanas_reconocidas: -3 }, { estatus: null }, { estatus: 'x' }, { z: 1 }]) expect({ malo, estado: (await b.patch(per(c, p.body.id), b.tokens.A, malo)).status }).toEqual({ malo, estado: 400 });
    const lista = (await b.get(per(c), b.tokens.A)).body;
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject(periodoValido);
  });

  it('plan de acción: sin diagnóstico 409; estatus pendiente por omisión, fecha AAAA-MM-DD, orden de captura, PATCH con null y DELETE', async () => {
    const sin = await b.cliente(b.asesorA, 'plan-sin');
    expect((await b.get(plan(sin), b.tokens.A).expect(200)).body).toEqual([]);
    expect((await b.post(plan(sin), b.tokens.A, { accion: 'x' }).expect(409)).body.message).toBe('Primero crea el diagnóstico especializado (F1).');
    const { c } = await conDiagnostico('plan');
    const a1 = await b.post(plan(c), b.tokens.A, { accion: 'Pedir constancia', fecha_objetivo: '2027-03-15', observaciones: 'urgente' }).expect(201);
    expect(a1.body).toMatchObject({ accion: 'Pedir constancia', fecha_objetivo: '2027-03-15', estatus: 'pendiente', observaciones: 'urgente' });
    const a2 = await b.post(plan(c), b.tokens.A, { accion: 'Segunda', estatus: 'en_proceso' }).expect(201);
    expect(a2.body).toMatchObject({ fecha_objetivo: null, estatus: 'en_proceso', observaciones: null });
    await b.post(plan(c), b.tokens.A, { accion: 'Tercera' }).expect(201);
    const lista = (await b.get(plan(c), b.tokens.A).expect(200)).body;
    expect(lista.map((a: { accion: string }) => a.accion)).toEqual(['Pedir constancia', 'Segunda', 'Tercera']);
    expect(lista[0].fecha_objetivo).toBe('2027-03-15');
    const e = await b.patch(plan(c, a1.body.id), b.tokens.A, { estatus: 'hecho', fecha_objetivo: null, observaciones: null }).expect(200);
    expect(e.body).toMatchObject({ estatus: 'hecho', fecha_objetivo: null, observaciones: null, accion: 'Pedir constancia' });
    expect((await b.patch(plan(c, a1.body.id), b.tokens.A, { fecha_objetivo: '2028-01-02' }).expect(200)).body.fecha_objetivo).toBe('2028-01-02');
    expect((await b.patch(plan(c, a1.body.id), b.tokens.A, {}).expect(200)).body.estatus).toBe('hecho');
    await b.del(plan(c, a2.body.id), b.tokens.A).expect(204);
    expect((await b.get(plan(c), b.tokens.A)).body).toHaveLength(2);
  });

  it('plan de acción: validación 400 (acción, fecha, estatus, NUL, extra) sin cambiar lo guardado', async () => {
    const { c } = await conDiagnostico('plan-val');
    const a = await b.post(plan(c), b.tokens.A, { accion: 'Original' }).expect(201);
    const malos: object[] = [{}, { accion: '' }, { accion: 5 }, { accion: 'x', fecha_objetivo: 'mañana' }, { accion: 'x', fecha_objetivo: '2027-02-30' }, { accion: 'x', estatus: 'terminado' }, { accion: `a${NUL}` }, { accion: 'x', observaciones: 5 }, { accion: 'x', diagnostico_id: randomUUID() }, { accion: 'x', id: randomUUID() }, { accion: 'x'.repeat(2001) }];
    for (const malo of malos) expect({ malo, estado: (await b.post(plan(c), b.tokens.A, malo)).status }).toEqual({ malo, estado: 400 });
    for (const malo of [{ accion: null }, { accion: '' }, { estatus: null }, { estatus: 'x' }, { fecha_objetivo: 'x' }, { y: 1 }]) expect({ malo, estado: (await b.patch(plan(c, a.body.id), b.tokens.A, malo)).status }).toEqual({ malo, estado: 400 });
    const lista = (await b.get(plan(c), b.tokens.A)).body;
    expect(lista).toHaveLength(1);
    expect(lista[0].accion).toBe('Original');
  });

  it('elementos de otro cliente, inexistentes o con id inválido: PATCH y DELETE dan 404 (400 si el id no es UUID) y no tocan nada', async () => {
    const a = await conDiagnostico('aj-a');
    const otro = await conDiagnostico('aj-b');
    const ea = (await b.post(esc(a.c), b.tokens.A, { nombre_escenario: 'A', orden: 1 }).expect(201)).body.id;
    const pa = (await b.post(plan(a.c), b.tokens.A, { accion: 'A' }).expect(201)).body.id;
    const ra = (await b.post(per(a.c), b.tokens.A, periodoValido).expect(201)).body.id;
    for (const [base, id, cuerpo] of [[esc, ea, { nombre_escenario: 'hack' }], [plan, pa, { accion: 'hack' }], [per, ra, { nombre_patron: 'hack' }]] as const) {
      expect((await b.patch(base(otro.c, id), b.tokens.A, cuerpo)).status).toBe(404);
      expect((await b.del(base(otro.c, id), b.tokens.A)).status).toBe(404);
      expect((await b.patch(base(a.c, randomUUID()), b.tokens.A, cuerpo)).status).toBe(404);
      expect((await b.del(base(a.c, randomUUID()), b.tokens.A)).status).toBe(404);
      for (const malo of ['no-es-uuid', '0', '%00']) {
        expect((await b.patch(base(a.c, malo), b.tokens.A, cuerpo)).status).toBe(400);
        expect((await b.del(base(a.c, malo), b.tokens.A)).status).toBe(400);
      }
    }
    expect((await b.get(esc(a.c), b.tokens.A)).body[0].nombre_escenario).toBe('A');
    expect((await b.get(plan(a.c), b.tokens.A)).body[0].accion).toBe('A');
    expect((await b.get(per(a.c), b.tokens.A)).body[0].nombre_patron).toBe('Patrón SA');
  });

  it('roles por ruta (las 12): asesor dueño ok; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; asesor ajeno e inexistente 404', async () => {
    const { c } = await conDiagnostico('roles');
    await b.autorizar(c, b.auxiliar, true);
    const ide = (await b.post(esc(c), b.tokens.A, { nombre_escenario: 'R', orden: 1 }).expect(201)).body.id;
    const idp = (await b.post(plan(c), b.tokens.A, { accion: 'R' }).expect(201)).body.id;
    const idr = (await b.post(per(c), b.tokens.A, periodoValido).expect(201)).body.id;
    const casos: Array<[string, (x: string, id?: string) => string, string, object | undefined, number]> = [
      ['get', esc, '', undefined, 200], ['post', esc, '', { nombre_escenario: 'Z', orden: 3 }, 201], ['patch', esc, ide, { nombre_escenario: 'R2' }, 200],
      ['get', plan, '', undefined, 200], ['post', plan, '', { accion: 'Z' }, 201], ['patch', plan, idp, { accion: 'R2' }, 200],
      ['get', per, '', undefined, 200], ['post', per, '', periodoValido, 201], ['patch', per, idr, { nombre_patron: 'R2' }, 200],
    ];
    for (const [m, base, id, cuerpo, ok] of casos) {
      const llamar = (url: string, t?: string) => (b as unknown as Record<string, (r: string, t?: string, c?: object) => Promise<{ status: number }>>)[m](url, t, cuerpo);
      const ajena = base(randomUUID(), id);
      const r = [(await llamar(base(c, id), b.tokens.aux)).status, (await llamar(base(c, id), b.tokens.admin)).status, (await llamar(base(c, id), b.tokens.fin)).status, (await llamar(base(c, id))).status, (await llamar(base(c, id), b.tokens.B)).status, (await llamar(ajena, b.tokens.A)).status];
      expect({ m, id: !!id, r }).toEqual({ m, id: !!id, r: [403, 403, 403, 401, 404, 404] });
      expect((await llamar(base(c, id), b.tokens.A)).status).toBe(ok);
    }
    for (const [base, id] of [[esc, ide], [plan, idp], [per, idr]] as const) {
      for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) expect((await b.del(base(c, id), t)).status).toBe(403);
      expect((await b.del(base(c, id))).status).toBe(401);
      expect((await b.del(base(c, id), b.tokens.B)).status).toBe(404);
      await b.del(base(c, id), b.tokens.A).expect(204);
    }
  });

  it('un cliente pausado: GET lee y las nueve escrituras dan 409 sin cambiar nada', async () => {
    const { c } = await conDiagnostico('pausado');
    const ide = (await b.post(esc(c), b.tokens.A, { nombre_escenario: 'P', orden: 1 }).expect(201)).body.id;
    const idp = (await b.post(plan(c), b.tokens.A, { accion: 'P' }).expect(201)).body.id;
    const idr = (await b.post(per(c), b.tokens.A, periodoValido).expect(201)).body.id;
    await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
    for (const url of [esc(c), plan(c), per(c)]) expect((await b.get(url, b.tokens.A).expect(200)).body).toHaveLength(1);
    const escrituras = [
      await b.post(esc(c), b.tokens.A, { nombre_escenario: 'N', orden: 2 }), await b.patch(esc(c, ide), b.tokens.A, { nombre_escenario: 'N' }), await b.del(esc(c, ide), b.tokens.A),
      await b.post(plan(c), b.tokens.A, { accion: 'N' }), await b.patch(plan(c, idp), b.tokens.A, { accion: 'N' }), await b.del(plan(c, idp), b.tokens.A),
      await b.post(per(c), b.tokens.A, periodoValido), await b.patch(per(c, idr), b.tokens.A, { nombre_patron: 'N' }), await b.del(per(c, idr), b.tokens.A),
    ];
    for (const r of escrituras) {
      expect(r.status).toBe(409);
      expect(r.body.message).toBe('El cliente está pausado.');
    }
    for (const url of [esc(c), plan(c), per(c)]) expect((await b.get(url, b.tokens.A)).body).toHaveLength(1);
  });

  it('el orden de captura se conserva aunque haya huecos: se borran filas de en medio, se limpian las tablas (VACUUM) y se agregan más', async () => {
    const { c } = await conDiagnostico('orden-huecos');
    const acciones = Array.from({ length: 10 }, (_v, i) => `Acción ${i + 1}`);
    const ids: Record<string, { plan: string; periodo: string }> = {};
    for (const accion of acciones) {
      const p = await b.post(plan(c), b.tokens.A, { accion }).expect(201);
      const r = await b.post(per(c), b.tokens.A, { ...periodoValido, periodo_reclamado: accion }).expect(201);
      ids[accion] = { plan: p.body.id, periodo: r.body.id };
    }
    // Huecos en medio: los espacios de las filas borradas quedan libres y los reutilizan las filas nuevas (por eso ctid no sirve).
    const borradas = ['Acción 2', 'Acción 3', 'Acción 5', 'Acción 8'];
    for (const accion of borradas) {
      await b.del(plan(c, ids[accion].plan), b.tokens.A).expect(204);
      await b.del(per(c, ids[accion].periodo), b.tokens.A).expect(204);
    }
    await b.prisma.$executeRawUnsafe('VACUUM plan_accion');
    await b.prisma.$executeRawUnsafe('VACUUM periodos_inconsistencias');
    const nuevas = ['Acción 11', 'Acción 12', 'Acción 13', 'Acción 14', 'Acción 15'];
    for (const accion of nuevas) {
      await b.post(plan(c), b.tokens.A, { accion }).expect(201);
      await b.post(per(c), b.tokens.A, { ...periodoValido, periodo_reclamado: accion }).expect(201);
    }
    const esperado = [...acciones.filter((a) => !borradas.includes(a)), ...nuevas];
    expect((await b.get(plan(c), b.tokens.A)).body.map((a: { accion: string }) => a.accion)).toEqual(esperado);
    expect((await b.get(per(c), b.tokens.A)).body.map((p: { periodo_reclamado: string }) => p.periodo_reclamado)).toEqual(esperado);
    // Editar una fila no la mueve.
    await b.patch(plan(c, ids['Acción 1'].plan), b.tokens.A, { estatus: 'hecho' }).expect(200);
    await b.patch(per(c, ids['Acción 1'].periodo), b.tokens.A, { estatus: 'recuperado' }).expect(200);
    expect((await b.get(plan(c), b.tokens.A)).body.map((a: { accion: string }) => a.accion)).toEqual(esperado);
    expect((await b.get(per(c), b.tokens.A)).body.map((p: { periodo_reclamado: string }) => p.periodo_reclamado)).toEqual(esperado);
  });

  it('una escritura que espera el bloqueo del cliente vuelve a comprobar la pausa: si se pausó mientras tanto, 409 y no escribe', async () => {
    const { c, d } = await conDiagnostico('bloqueo');
    let respuesta: Promise<{ status: number; body: { message?: string } }> | undefined;
    await b.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT id FROM clientes WHERE id = '${c}'::uuid FOR UPDATE`);
      respuesta = Promise.resolve(b.post(plan(c), b.tokens.A, { accion: 'tarde' }));
      await new Promise((r) => setTimeout(r, 800)); // la petición ya leyó "no pausado" y espera el bloqueo
      await tx.clientes.update({ where: { id: c }, data: { pausado: true } });
    });
    const r = await respuesta!;
    expect(r.status).toBe(409);
    expect(r.body.message).toBe('El cliente está pausado.');
    expect(await b.prisma.plan_accion.count({ where: { diagnostico_id: d } })).toBe(0);
  });

  it('ninguna entrada responde 500: JSON roto, cuerpos que no son objeto y valores extremos', async () => {
    const { c } = await conDiagnostico('sin500');
    const estados: Array<[string, number]> = [];
    for (const url of [esc(c), plan(c), per(c)]) {
      for (const crudo of ['', '{', 'null', '[]', '"texto"', '123', '{"orden":1e309}', '{"accion":null}']) {
        estados.push([`POST ${url} ${crudo}`, (await b.post(url, b.tokens.A).set('Content-Type', 'application/json').send(crudo)).status]);
      }
    }
    estados.push(['escenario enorme', (await b.post(esc(c), b.tokens.A, { nombre_escenario: 'x', orden: 1, semanas_proyectadas: 1e21, pension_mensual_estimada: 1e309 })).status]);
    estados.push(['plan enorme', (await b.post(plan(c), b.tokens.A, { accion: 'x'.repeat(300_000) })).status]);
    for (const id of ['no-es-uuid', '%00', '0']) for (const base of [esc, plan, per]) estados.push([`GET ${base(id)}`, (await b.get(base(id), b.tokens.A)).status]);
    for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
  });

  it('las escrituras recalculan el avance de la etapa 1 (el plan de acción es una sección) y los periodos no exigen etapa', async () => {
    const { c } = await conDiagnostico('avance');
    await b.etapa(c, 1, 'Por iniciar', 0);
    await b.post(per(c), b.tokens.A, periodoValido).expect(201);
    await b.post(plan(c), b.tokens.A, { accion: 'Algo' }).expect(201);
    const etapa = await b.prisma.etapas_tramite.findFirstOrThrow({ where: { cliente_id: c, etapas_proceso: { numero_paso: 1 } }, select: { avance_porcentaje: true, estatus_tramite: { select: { nombre: true } } } });
    expect(etapa.estatus_tramite.nombre).toBe('En proceso asesor');
    expect(etapa.avance_porcentaje).toBeGreaterThanOrEqual(25);
  });
});
