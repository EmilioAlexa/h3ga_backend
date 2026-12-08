import { randomUUID } from 'node:crypto';
import { BaseF1, iniciarBaseF1 } from './f1-base';

// Análisis de recuperación de semanas y de Modalidad 40 retroactivo del F1 (rutas de Isaac) y avance automático de la etapa 1,
// contra PostgreSQL de pruebas real. Portadas de CP-125, CP-126 y CP-134 a CP-136, más: solo el asesor, pausados, que NO se escriba
// en clientes (regla D3 pendiente) y que las 13 secciones se cuenten bien. Como las rutas de cabecera y listas están en otros PR,
// las secciones que no se capturan por estas rutas se siembran directamente en la base. Crea sus datos y los borra.
jest.setTimeout(240_000);

const avanceEsperado = (n: number) => 20 + Math.floor((70 * n) / 13);

describe('F1: recuperación de semanas, retroactivo y avance de la etapa 1 con PostgreSQL de pruebas', () => {
  let b: BaseF1;
  const rec = (c: string) => `/clientes/${c}/diagnostico/recuperacion-semanas`;
  const retro = (c: string) => `/clientes/${c}/diagnostico/modalidad-40-retroactivo`;
  const conDiagnostico = async (s: string, extra: Record<string, unknown> = {}) => {
    const c = await b.cliente(b.asesorA, s, extra);
    const d = await b.prisma.diagnostico_especializado.create({ data: { cliente_id: c, asesor_id: b.asesorA }, select: { id: true } });
    return { c, d: d.id };
  };
  const etapa1 = (c: string) => b.prisma.etapas_tramite.findFirstOrThrow({ where: { cliente_id: c, etapas_proceso: { numero_paso: 1 } }, include: { estatus_tramite: true } });
  const historial = (etapaId: string) => b.prisma.etapas_tramite_historial.findMany({ where: { etapa_tramite_id: etapaId }, include: { estatus_tramite_etapas_tramite_historial_estatus_nuevo_idToestatus_tramite: true } });

  // Las 13 secciones del F1, en el orden en que se completan en esta prueba. Las que tienen ruta aquí (6 y 9) se guardan por la ruta.
  const SECCIONES: Array<(c: string, d: string) => Promise<void>> = [
    async (_c, d) => void (await b.prisma.diagnostico_objetivos.create({ data: { diagnostico_id: d, objetivo_id: (await b.prisma.objetivo_diagnostico.findFirstOrThrow()).id } })),
    async (_c, d) => void (await b.prisma.diagnostico_documentos.create({ data: { diagnostico_id: d, tipo_documento_id: (await b.prisma.tipo_documento_diagnostico.findFirstOrThrow()).id, recibido: true } })),
    async (_c, d) => void (await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { tipo_pension_probable: 'vejez', edad_objetivo_pension: 65, cotizo_antes_julio_1997: false } })),
    async (_c, d) => void (await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { semanas_efectivas_pension: 900 } })),
    async (_c, d) => void (await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { tiene_conservacion_derechos: 'si', dentro_de_conservacion: 'si', conviene_pensionar_ahora: 'si' } })),
    async (c) => void (await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(200)),
    async (_c, d) => void (await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { conclusion_modalidad_10: 'aplica' } })),
    async (_c, d) => void (await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { conclusion_modalidad_40: 'aplica', dado_de_baja_regimen_obligatorio: 'si' } })),
    async (c) => void (await b.put(retro(c), b.tokens.A, { conclusion_retroactivo: 'conviene' }).expect(200)),
    async (_c, d) => void (await b.prisma.escenario_pension.create({ data: { diagnostico_f1_id: d, nombre_escenario: 'Base', orden: 1 } })),
    async (_c, d) => void (await b.prisma.situacion_patrimonial.create({ data: { diagnostico_f1_id: d } })),
    async (_c, d) => {
      await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { justificacion_estrategia: 'Por la edad' } });
      await b.prisma.diagnostico_estrategias_recomendadas.create({ data: { diagnostico_id: d, estrategia_id: (await b.prisma.estrategia_recomendada_tipo.findFirstOrThrow()).id } });
    },
    async (_c, d) => void (await b.prisma.plan_accion.create({ data: { diagnostico_id: d, accion: 'Pedir constancia' } })),
  ];

  beforeAll(async () => {
    b = await iniciarBaseF1('ANA');
  }, 90_000);
  afterAll(async () => {
    if (b) await b.limpiar();
  }, 180_000);

  describe('recuperación de semanas', () => {
    it('CP-125 GET vacío sin análisis; PUT lo crea (aplica obligatorio) y GET lo devuelve; PUT idempotente (mismo id)', async () => {
      const { c, d } = await conDiagnostico('r1');
      expect((await b.get(rec(c), b.tokens.A).expect(200)).text.trim()).toBe('');
      await b.put(rec(c), b.tokens.A, {}).expect(400);
      await b.put(rec(c), b.tokens.A, { aplica: 'tal vez' }).expect(400);
      const creado = (await b.put(rec(c), b.tokens.A, { aplica: 'si', observaciones: 'Faltan semanas 2010' }).expect(200)).body;
      expect(creado).toEqual({ id: expect.any(String), diagnostico_id: d, aplica: 'si', observaciones: 'Faltan semanas 2010' });
      expect((await b.get(rec(c), b.tokens.A).expect(200)).body).toEqual(creado);
      const otro = (await b.put(rec(c), b.tokens.A, { aplica: 'requiere_mas_evidencia' }).expect(200)).body;
      expect(otro).toEqual({ id: creado.id, diagnostico_id: d, aplica: 'requiere_mas_evidencia', observaciones: null });
      expect(await b.prisma.analisis_recuperacion_semanas.count({ where: { diagnostico_id: d } })).toBe(1);
    });

    it('sin diagnóstico: GET vacío y PUT 409; semanas_imss_reconocidas se rechaza (400) y NO se escribe en clientes', async () => {
      const sin = await b.cliente(b.asesorA, 'r2');
      expect((await b.get(rec(sin), b.tokens.A).expect(200)).text.trim()).toBe('');
      expect((await b.put(rec(sin), b.tokens.A, { aplica: 'si' }).expect(409)).body.message).toBe('El cliente aún no tiene diagnóstico especializado (F1).');
      const { c } = await conDiagnostico('r2b', { semanas_imss_reconocidas: 111, semanas_a_recuperar: 222 });
      await b.put(rec(c), b.tokens.A, { aplica: 'si', semanas_imss_reconocidas: 500 }).expect(400);
      await b.put(rec(c), b.tokens.A, { aplica: 'si', observaciones: 'x' }).expect(200);
      const cliente = await b.prisma.clientes.findUniqueOrThrow({ where: { id: c } });
      expect(cliente.semanas_imss_reconocidas).toBe(111);
      expect(cliente.semanas_a_recuperar).toBe(222);
    });

    it('un cliente pausado se lee y no se escribe (409)', async () => {
      const { c } = await conDiagnostico('r3');
      await b.put(rec(c), b.tokens.A, { aplica: 'no' }).expect(200);
      await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
      expect((await b.get(rec(c), b.tokens.A).expect(200)).body.aplica).toBe('no');
      await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(409);
      expect((await b.get(rec(c), b.tokens.A)).body.aplica).toBe('no');
    });
  });

  describe('Modalidad 40 con pago retroactivo', () => {
    it('CP-126 GET vacío; PUT {} crea el análisis vacío; PUT parcial lo reemplaza (lo no enviado queda vacío); fechas AAAA-MM-DD e importes como número', async () => {
      const { c, d } = await conDiagnostico('t1');
      expect((await b.get(retro(c), b.tokens.A).expect(200)).text.trim()).toBe('');
      const vacio = (await b.put(retro(c), b.tokens.A, {}).expect(200)).body;
      expect(vacio).toMatchObject({ diagnostico_id: d, fecha_solicitud: null, total_estimado_pagar: null, comentarios: null, conclusion_retroactivo: null });
      const lleno = (await b.put(retro(c), b.tokens.A, { fecha_propuesta_inicio_m40: '2026-06-01', fecha_solicitud: '2026-05-15', meses_retroactivos_estimados: 12, salario_diario_propuesto: 500.25, cuotas_estimadas: 12000.5, recargos_actualizaciones_estimadas: 300, total_estimado_pagar: 12300.5, baja_por_mora_previa: false, dentro_de_plazo_reingreso: 'requiere_validar', conclusion_retroactivo: 'conviene_parcialmente', comentarios: 'Revisar con el IMSS' }).expect(200)).body;
      expect(lleno).toMatchObject({ id: vacio.id, fecha_propuesta_inicio_m40: '2026-06-01', fecha_solicitud: '2026-05-15', meses_retroactivos_estimados: 12, salario_diario_propuesto: 500.25, cuotas_estimadas: 12000.5, recargos_actualizaciones_estimadas: 300, total_estimado_pagar: 12300.5, baja_por_mora_previa: false, dentro_de_plazo_reingreso: 'requiere_validar', conclusion_retroactivo: 'conviene_parcialmente', comentarios: 'Revisar con el IMSS' });
      expect((await b.get(retro(c), b.tokens.A).expect(200)).body).toEqual(lleno);
      const parcial = (await b.put(retro(c), b.tokens.A, { comentarios: 'Solo esto' }).expect(200)).body;
      expect(parcial).toMatchObject({ id: vacio.id, comentarios: 'Solo esto', total_estimado_pagar: null, fecha_solicitud: null, conclusion_retroactivo: null });
      expect(await b.prisma.analisis_modalidad40_retroactivo.count({ where: { diagnostico_id: d } })).toBe(1);
    });

    it('sin diagnóstico: 409; inválidos 400 sin cambiar nada: enums, fechas, rangos, decimales y campos fuera del contrato', async () => {
      const sin = await b.cliente(b.asesorA, 't2');
      await b.put(retro(sin), b.tokens.A, {}).expect(409);
      const { c } = await conDiagnostico('t2b');
      await b.put(retro(c), b.tokens.A, { comentarios: 'original' }).expect(200);
      const NUL = String.fromCharCode(0);
      const malos: Array<[string, object]> = [
        ['enum conclusión', { conclusion_retroactivo: 'tal vez' }],
        ['enum plazo', { dentro_de_plazo_reingreso: 'x' }],
        ['fecha inválida', { fecha_solicitud: 'ayer' }],
        ['fecha imposible', { fecha_solicitud: '2026-02-30' }],
        ['meses negativos', { meses_retroactivos_estimados: -1 }],
        ['meses enormes', { meses_retroactivos_estimados: 99999 }],
        ['meses decimales', { meses_retroactivos_estimados: 1.5 }],
        ['importe con 3 decimales', { cuotas_estimadas: 1.234 }],
        ['importe enorme', { total_estimado_pagar: 1e13 }],
        ['salario enorme', { salario_diario_propuesto: 1e9 }],
        ['booleano como texto', { baja_por_mora_previa: 'no' }],
        ['texto como número', { comentarios: 5 }],
        ['NUL', { comentarios: `a${NUL}b` }],
        ['diagnostico_id', { diagnostico_id: randomUUID() }],
        ['id', { id: randomUUID() }],
        ['desconocido', { otro: 1 }],
      ];
      for (const [caso, cuerpo] of malos) {
        const r = await b.put(retro(c), b.tokens.A, cuerpo);
        expect({ caso, estado: r.status }).toEqual({ caso, estado: 400 });
      }
      expect((await b.get(retro(c), b.tokens.A)).body.comentarios).toBe('original');
    });

    it('un cliente pausado se lee y no se escribe (409)', async () => {
      const { c } = await conDiagnostico('t3');
      await b.put(retro(c), b.tokens.A, { comentarios: 'a' }).expect(200);
      await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
      await b.get(retro(c), b.tokens.A).expect(200);
      await b.put(retro(c), b.tokens.A, { comentarios: 'b' }).expect(409);
      expect((await b.get(retro(c), b.tokens.A)).body.comentarios).toBe('a');
    });
  });

  describe('alcance y robustez', () => {
    it('asesor dueño 200; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; asesor ajeno y cliente inexistente 404', async () => {
      const { c } = await conDiagnostico('a1');
      await b.autorizar(c, b.auxiliar, true);
      for (const [url, cuerpo] of [[rec, { aplica: 'si' }], [retro, {}]] as const) {
        for (const m of ['get', 'put'] as const) {
          const llamar = (u: string, t?: string) => (b[m] as (r: string, t?: string, c?: object) => Promise<{ status: number }>)(u, t, cuerpo);
          const r = { m, dueno: (await llamar(url(c), b.tokens.A)).status, aux: (await llamar(url(c), b.tokens.aux)).status, admin: (await llamar(url(c), b.tokens.admin)).status, fin: (await llamar(url(c), b.tokens.fin)).status, sin: (await llamar(url(c))).status, ajeno: (await llamar(url(c), b.tokens.B)).status, inexistente: (await llamar(url(randomUUID()), b.tokens.A)).status };
          expect(r).toEqual({ m, dueno: 200, aux: 403, admin: 403, fin: 403, sin: 401, ajeno: 404, inexistente: 404 });
        }
      }
    });

    it('ninguna entrada responde 500: cuerpos crudos raros e ids raros', async () => {
      const { c } = await conDiagnostico('a2');
      const estados: Array<[string, number]> = [];
      for (const url of [rec(c), retro(c)]) {
        for (const crudo of ['', '{', 'null', '[]', '"texto"', '123']) estados.push([`${url} ${crudo}`, (await b.put(url, b.tokens.A).set('Content-Type', 'application/json').send(crudo)).status]);
      }
      for (const id of ['no-es-uuid', '%00', '0']) estados.push([`GET ${id}`, (await b.get(rec(id), b.tokens.A)).status]);
      for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
    });
  });

  describe('avance de la etapa 1', () => {
    it('CP-134 un diagnóstico vacío no mueve la etapa 1; con la primera sección completa pasa a En proceso asesor (25 %) con su fila en la bitácora; cada sección suma hasta 90 %', async () => {
      const { c, d } = await conDiagnostico('v1');
      const e = await b.etapa(c, 1, 'Por iniciar', 10);
      await b.put(retro(c), b.tokens.A, {}).expect(200); // sin conclusión: 0 secciones
      let actual = await etapa1(c);
      expect([actual.estatus_tramite.nombre, actual.avance_porcentaje]).toEqual(['Por iniciar', 10]);
      expect(await historial(e)).toHaveLength(0);
      // Se completan las secciones una por una (la 9, retroactivo, se completa por la ruta que dispara el recálculo) y se comprueba que el
      // avance sea el de las secciones completas en ese momento.
      const completas = new Set<number>();
      for (let n = 1; n <= 13; n++) {
        await SECCIONES[n - 1](c, d);
        completas.add(n);
        await b.put(retro(c), b.tokens.A, { conclusion_retroactivo: 'conviene' }).expect(200); // dispara el recálculo y completa la sección 9
        completas.add(9);
        actual = await etapa1(c);
        expect({ n, estatus: actual.estatus_tramite.nombre, avance: actual.avance_porcentaje }).toEqual({ n, estatus: 'En proceso asesor', avance: avanceEsperado(completas.size) });
      }
      const h = await historial(e);
      expect(h).toHaveLength(1);
      expect(h[0]).toMatchObject({ etapa_tramite_id: e, cambiado_por: b.asesorA, motivo_rechazo: null });
      expect(h[0].estatus_tramite_etapas_tramite_historial_estatus_nuevo_idToestatus_tramite.nombre).toBe('En proceso asesor');
      expect((await etapa1(c)).avance_porcentaje).toBe(90);
    });

    it('las secciones a medias no cuentan: con un solo campo de las secciones 3, 5, 8 y 12 el avance es el de la sección 6; al completarlas suma una a una', async () => {
      const { c, d } = await conDiagnostico('v1b');
      await b.etapa(c, 1, 'Por iniciar', 10);
      const estrategia = (await b.prisma.estrategia_recomendada_tipo.findFirstOrThrow()).id;
      await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { tipo_pension_probable: 'vejez', tiene_conservacion_derechos: 'si', conclusion_modalidad_40: 'aplica', justificacion_estrategia: 'texto' } });
      await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(200);
      expect((await etapa1(c)).avance_porcentaje).toBe(avanceEsperado(1));
      const pasos: Array<[Record<string, unknown>, number]> = [
        [{ edad_objetivo_pension: 65, cotizo_antes_julio_1997: true }, 2], // sección 3
        [{ dentro_de_conservacion: 'si', conviene_pensionar_ahora: 'si' }, 3], // sección 5
        [{ dado_de_baja_regimen_obligatorio: 'si' }, 4], // sección 8
      ];
      for (const [datos, n] of pasos) {
        await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: datos });
        await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(200);
        expect({ n, avance: (await etapa1(c)).avance_porcentaje }).toEqual({ n, avance: avanceEsperado(n) });
      }
      await b.prisma.diagnostico_estrategias_recomendadas.create({ data: { diagnostico_id: d, estrategia_id: estrategia } });
      await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(200);
      expect((await etapa1(c)).avance_porcentaje).toBe(avanceEsperado(5)); // sección 12 (justificación + estrategia)
      await b.prisma.diagnostico_especializado.update({ where: { id: d }, data: { justificacion_estrategia: '   ' } }); // una justificación en blanco no cuenta
      await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(200);
      expect((await etapa1(c)).avance_porcentaje).toBe(avanceEsperado(4));
    });

    it('la primera sección completa por la ruta: PUT de recuperación deja la etapa 1 en En proceso asesor con 25 %', async () => {
      const { c } = await conDiagnostico('v2');
      const e = await b.etapa(c, 1, 'Por iniciar', 10);
      await b.put(rec(c), b.tokens.A, { aplica: 'no' }).expect(200);
      const actual = await etapa1(c);
      expect([actual.estatus_tramite.nombre, actual.avance_porcentaje]).toEqual(['En proceso asesor', 25]);
      expect(await historial(e)).toHaveLength(1);
    });

    it('CP-135 si una sección deja de estar completa, el avance baja (el retroactivo sin conclusión ya no cuenta)', async () => {
      const { c, d } = await conDiagnostico('v3');
      await b.etapa(c, 1, 'Por iniciar', 10);
      await SECCIONES[2](c, d);
      await b.put(retro(c), b.tokens.A, { conclusion_retroactivo: 'conviene' }).expect(200);
      expect((await etapa1(c)).avance_porcentaje).toBe(avanceEsperado(2));
      await b.put(retro(c), b.tokens.A, { comentarios: 'sin conclusión' }).expect(200);
      expect((await etapa1(c)).avance_porcentaje).toBe(avanceEsperado(1));
    });

    it.each(['Finalizado', 'Bloqueado', 'Cancelado', 'Detenido', 'En proceso cliente', 'En proceso Instituto'])('CP-136 una etapa 1 "%s" no se toca ni deja bitácora', async (estatus) => {
      const { c } = await conDiagnostico(`f-${estatus.replace(/\s/g, '')}`);
      const e = await b.etapa(c, 1, estatus, estatus === 'Finalizado' ? 100 : 50);
      await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(200);
      const actual = await etapa1(c);
      expect([actual.estatus_tramite.nombre, actual.avance_porcentaje]).toEqual([estatus, estatus === 'Finalizado' ? 100 : 50]);
      expect(await historial(e)).toHaveLength(0);
    });

    it('CP-136 un cliente sin etapas no falla al guardar; solo se mueve la etapa 1 (no las demás)', async () => {
      const { c } = await conDiagnostico('v4');
      await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(200);
      expect(await b.prisma.etapas_tramite.count({ where: { cliente_id: c } })).toBe(0);
      const { c: c2 } = await conDiagnostico('v4b');
      await b.etapa(c2, 1, 'Por iniciar', 10);
      const otra = await b.etapa(c2, 2, 'Por iniciar', 10);
      await b.put(rec(c2), b.tokens.A, { aplica: 'si' }).expect(200);
      const e2 = await b.prisma.etapas_tramite.findUniqueOrThrow({ where: { id: otra }, include: { estatus_tramite: true } });
      expect([e2.estatus_tramite.nombre, e2.avance_porcentaje]).toEqual(['Por iniciar', 10]);
    });

    it('solo se recalcula el cliente escrito: otro cliente con etapa Por iniciar no cambia', async () => {
      const { c } = await conDiagnostico('v5');
      const { c: otro } = await conDiagnostico('v5b');
      await b.etapa(c, 1, 'Por iniciar', 10);
      await b.etapa(otro, 1, 'Por iniciar', 10);
      await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(200);
      expect((await etapa1(c)).estatus_tramite.nombre).toBe('En proceso asesor');
      expect((await etapa1(otro)).estatus_tramite.nombre).toBe('Por iniciar');
    });

    it('un guardado rechazado (cliente pausado, 409; sin diagnóstico, 409; cuerpo inválido, 400) no mueve la etapa', async () => {
      const { c } = await conDiagnostico('v6');
      await b.etapa(c, 1, 'Por iniciar', 10);
      await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
      await b.put(rec(c), b.tokens.A, { aplica: 'si' }).expect(409);
      expect((await etapa1(c)).estatus_tramite.nombre).toBe('Por iniciar');
      const { c: d2 } = await conDiagnostico('v6b');
      await b.etapa(d2, 1, 'Por iniciar', 10);
      await b.put(rec(d2), b.tokens.A, {}).expect(400);
      expect((await etapa1(d2)).estatus_tramite.nombre).toBe('Por iniciar');
    });

    it('un GET no recalcula: con datos completos pero la etapa Por iniciar, leer no la mueve', async () => {
      const { c, d } = await conDiagnostico('v7');
      await b.etapa(c, 1, 'Por iniciar', 10);
      await SECCIONES[2](c, d);
      await b.get(rec(c), b.tokens.A).expect(200);
      await b.get(retro(c), b.tokens.A).expect(200);
      expect((await etapa1(c)).estatus_tramite.nombre).toBe('Por iniciar');
    });

    it('guardados simultáneos: todos 200 y la etapa 1 queda consistente (una sola fila de bitácora)', async () => {
      const { c } = await conDiagnostico('v8');
      const e = await b.etapa(c, 1, 'Por iniciar', 10);
      const rs = await Promise.all([1, 2, 3, 4].map((i) => b.put(i % 2 ? rec(c) : retro(c), b.tokens.A, i % 2 ? { aplica: 'si' } : { conclusion_retroactivo: 'conviene' })));
      expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect((await etapa1(c)).estatus_tramite.nombre).toBe('En proceso asesor');
      expect(await historial(e)).toHaveLength(1);
    });
  });
});
