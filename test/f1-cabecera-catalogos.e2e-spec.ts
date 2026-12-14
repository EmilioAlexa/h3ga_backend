import { randomUUID } from 'node:crypto';
import { fechaLocal } from '../src/common/fechas';
import { BaseF1, iniciarBaseF1 } from './f1-base';

// Cabecera del diagnóstico especializado (F1) y sus 8 catálogos con las rutas de Isaac contra PostgreSQL de pruebas real. Portadas de
// CP-113 a CP-118, más: solo el asesor (auxiliar, administrador y financiero 403), clientes pausados (se leen, no se escriben),
// las fechas como AAAA-MM-DD y las cantidades como número. Crea sus datos y los borra.
jest.setTimeout(180_000);

const CATALOGOS = [
  ['/catalogos/estrategias-recomendadas', 'estrategia_recomendada_tipo'],
  ['/catalogos/objetivos-diagnostico', 'objetivo_diagnostico'],
  ['/catalogos/tipos-inconsistencia', 'tipo_inconsistencia_detectada'],
  ['/catalogos/tipos-gestion-recuperacion', 'tipo_gestion_recuperacion'],
  ['/catalogos/tipos-evidencia-recuperacion', 'tipo_evidencia_recuperacion'],
  ['/catalogos/objetivos-modalidad-10', 'objetivo_modalidad_10'],
  ['/catalogos/objetivos-modalidad-40', 'objetivo_modalidad_40'],
  ['/catalogos/documentos-diagnostico', 'tipo_documento_diagnostico'],
] as const;

describe('F1: cabecera y catálogos con PostgreSQL de pruebas', () => {
  let b: BaseF1;
  const ruta = (c: string) => `/clientes/${c}/diagnostico`;
  const nuevo = (s: string, extra: Record<string, unknown> = {}) => b.cliente(b.asesorA, s, extra);
  const conDiagnostico = async (s: string) => {
    const c = await nuevo(s);
    await b.post(ruta(c), b.tokens.A, {}).expect(201);
    return c;
  };

  beforeAll(async () => {
    b = await iniciarBaseF1('CAB');
  }, 90_000);
  afterAll(async () => {
    if (b) await b.limpiar();
  }, 180_000);

  describe('POST', () => {
    it('CP-113 con {} crea el borrador: asesor_id es el asesor del cliente, fecha_analisis es hoy (Cancún) y lo demás queda vacío', async () => {
      const c = await nuevo('p1');
      const r = await b.post(ruta(c), b.tokens.A, {}).expect(201);
      expect(r.body).toMatchObject({ cliente_id: c, asesor_id: b.asesorA, fecha_analisis: fechaLocal(new Date()), tipo_pension_probable: null, edad_objetivo_pension: null, conclusion_modalidad_10: null, justificacion_estrategia: null, semanas_descontadas: 0, requiere_reactivacion: false });
    });

    it('CP-113 con datos los guarda (fechas AAAA-MM-DD, cantidades como número); un segundo POST da 409; asesor_id del cuerpo da 400', async () => {
      const c = await nuevo('p2');
      const r = await b.post(ruta(c), b.tokens.A, { fecha_analisis: '2026-10-01', tipo_pension_probable: 'cesantia', edad_objetivo_pension: 60, ultimo_salario_cotizado: 1234.5, fecha_ultima_baja: '2025-12-31', comentarios_cliente: 'Quiere pensionarse pronto' }).expect(201);
      expect(r.body).toMatchObject({ fecha_analisis: '2026-10-01', fecha_ultima_baja: '2025-12-31', tipo_pension_probable: 'cesantia', edad_objetivo_pension: 60, ultimo_salario_cotizado: 1234.5 });
      const otra = await b.post(ruta(c), b.tokens.A, {}).expect(409);
      expect(otra.body.message).toBe('El cliente ya tiene diagnóstico especializado (F1).');
      expect(await b.prisma.diagnostico_especializado.count({ where: { cliente_id: c } })).toBe(1);
      await b.post(ruta(await nuevo('p2b')), b.tokens.A, { asesor_id: b.asesorB }).expect(400);
    });

    it('dos POST simultáneos dejan un solo diagnóstico (uno 201 y el resto 409)', async () => {
      const c = await nuevo('p3');
      const rs = await Promise.all([1, 2, 3, 4].map(() => b.post(ruta(c), b.tokens.A, {})));
      expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      expect(await b.prisma.diagnostico_especializado.count({ where: { cliente_id: c } })).toBe(1);
    });

    it('un cliente pausado: 409 y no se crea', async () => {
      const c = await nuevo('p4', { pausado: true });
      const r = await b.post(ruta(c), b.tokens.A, {}).expect(409);
      expect(r.body.message).toBe('El cliente está pausado.');
      expect(await b.prisma.diagnostico_especializado.count({ where: { cliente_id: c } })).toBe(0);
    });
  });

  describe('GET', () => {
    it('CP-114 sin diagnóstico responde 200 con el cuerpo vacío; con diagnóstico, la fila; un cliente pausado se lee', async () => {
      const c = await nuevo('g1');
      const vacio = await b.get(ruta(c), b.tokens.A).expect(200);
      expect(vacio.text.trim()).toBe('');
      const creado = (await b.post(ruta(c), b.tokens.A, { edad_objetivo_pension: 62 }).expect(201)).body;
      expect((await b.get(ruta(c), b.tokens.A).expect(200)).body).toMatchObject({ id: creado.id, cliente_id: c, edad_objetivo_pension: 62 });
      await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
      expect((await b.get(ruta(c), b.tokens.A).expect(200)).body.id).toBe(creado.id);
    });
  });

  describe('PATCH', () => {
    it('CP-115 parcial: cambia solo lo enviado, null borra, {} no cambia nada ni actualizado_en; sin diagnóstico 404', async () => {
      const c = await conDiagnostico('u1');
      const primero = await b.patch(ruta(c), b.tokens.A, { tipo_pension_probable: 'vejez', conclusion_modalidad_10: 'aplica', comentarios_cliente: 'Primer comentario', ultimo_salario_cotizado: 800.25 }).expect(200);
      expect(primero.body).toMatchObject({ tipo_pension_probable: 'vejez', conclusion_modalidad_10: 'aplica', ultimo_salario_cotizado: 800.25 });
      const segundo = await b.patch(ruta(c), b.tokens.A, { comentarios_cliente: null, semanas_efectivas_pension: 900 }).expect(200);
      expect(segundo.body).toMatchObject({ comentarios_cliente: null, semanas_efectivas_pension: 900, tipo_pension_probable: 'vejez' });
      expect(Date.parse(segundo.body.actualizado_en)).toBeGreaterThan(Date.parse(primero.body.creado_en) - 1);
      const igual = await b.patch(ruta(c), b.tokens.A, {}).expect(200);
      expect(igual.body).toEqual(segundo.body);
      expect((await b.patch(ruta(await nuevo('u1b')), b.tokens.A, {}).expect(404)).body.message).toBe('Diagnóstico especializado no encontrado.');
    });

    it('CP-115 inválido responde 400 y no cambia nada: enumerados, rangos, fechas, decimales y campos fuera del contrato', async () => {
      const c = await conDiagnostico('u2');
      const antes = (await b.get(ruta(c), b.tokens.A)).body;
      const invalidos: Array<[string, unknown]> = [
        ['enum', { tipo_pension_probable: 'jubilacion' }],
        ['enum m10', { conclusion_modalidad_10: 'tal vez' }],
        ['edad negativa', { edad_objetivo_pension: -1 }],
        ['edad 200', { edad_objetivo_pension: 200 }],
        ['semanas negativas', { semanas_efectivas_pension: -5 }],
        ['semanas decimales', { semanas_efectivas_pension: 10.5 }],
        ['fecha inválida', { fecha_ultima_baja: 'ayer' }],
        ['fecha imposible', { fecha_ultima_baja: '2026-02-30' }],
        ['3 decimales', { ultimo_salario_cotizado: 1.234 }],
        ['dinero enorme', { ultimo_salario_cotizado: 1e12 }],
        ['booleano como texto', { cotizo_antes_julio_1997: 'si' }],
        ['texto como número', { comentarios_cliente: 5 }],
        ['asesor_id', { asesor_id: b.asesorB }],
        ['cliente_id', { cliente_id: randomUUID() }],
        ['id', { id: randomUUID() }],
        ['creado_en', { creado_en: '2020-01-01' }],
        ['desconocido', { otro: 1 }],
      ];
      for (const [caso, cuerpo] of invalidos) {
        const r = await b.patch(ruta(c), b.tokens.A, cuerpo as object);
        expect({ caso, estado: r.status }).toEqual({ caso, estado: 400 });
      }
      expect((await b.get(ruta(c), b.tokens.A)).body).toEqual(antes);
    });

    it('un cliente pausado: 409 y no cambia', async () => {
      const c = await conDiagnostico('u3');
      await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
      await b.patch(ruta(c), b.tokens.A, { edad_objetivo_pension: 70 }).expect(409);
      expect((await b.get(ruta(c), b.tokens.A)).body.edad_objetivo_pension).toBeNull();
    });

    it('dos PATCH simultáneos: todos 200 y la fila queda con uno de los valores', async () => {
      const c = await conDiagnostico('u4');
      const rs = await Promise.all([60, 61, 62, 63].map((e) => b.patch(ruta(c), b.tokens.A, { edad_objetivo_pension: e })));
      expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect([60, 61, 62, 63]).toContain((await b.get(ruta(c), b.tokens.A)).body.edad_objetivo_pension);
    });
  });

  describe('alcance', () => {
    it('CP-116 asesor dueño 200; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; asesor ajeno y cliente inexistente 404', async () => {
      const c = await conDiagnostico('a1');
      await b.autorizar(c, b.auxiliar, true);
      const llamadas: Array<['get' | 'patch', object?]> = [['get'], ['patch', { edad_objetivo_pension: 63 }]];
      for (const [m, cuerpo] of llamadas) {
        const llamar = (r: string, t?: string) => (b[m] as (r: string, t?: string, c?: object) => Promise<{ status: number }>)(r, t, cuerpo);
        expect({ m, dueno: (await llamar(ruta(c), b.tokens.A)).status }).toEqual({ m, dueno: 200 });
        for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) expect({ m, estado: (await llamar(ruta(c), t)).status }).toEqual({ m, estado: 403 });
        expect({ m, sinToken: (await llamar(ruta(c))).status }).toEqual({ m, sinToken: 401 });
        expect({ m, ajeno: (await llamar(ruta(c), b.tokens.B)).status }).toEqual({ m, ajeno: 404 });
        expect({ m, inexistente: (await llamar(ruta(randomUUID()), b.tokens.A)).status }).toEqual({ m, inexistente: 404 });
      }
      const sin = await nuevo('a1b');
      for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) await b.post(ruta(sin), t, {}).expect(403);
      await b.post(ruta(sin), undefined, {}).expect(401);
      await b.post(ruta(sin), b.tokens.B, {}).expect(404);
      await b.post(ruta('no-es-uuid'), b.tokens.A, {}).expect(404);
      expect(await b.prisma.diagnostico_especializado.count({ where: { cliente_id: sin } })).toBe(0);
    });

    it('CP-118 ninguna entrada responde 500 en POST y PATCH: cuerpos raros, textos enormes, NUL (400) y números extremos', async () => {
      const c = await conDiagnostico('a2');
      const estados: Array<[string, number]> = [];
      for (const crudo of ['', '{', 'null', '[]', '"texto"', '123']) {
        for (const m of ['patch', 'post'] as const) estados.push([`${m} ${crudo}`, (await b[m](ruta(c), b.tokens.A).set('Content-Type', 'application/json').send(crudo)).status]);
      }
      const NUL = String.fromCharCode(0);
      for (const cuerpo of [{ comentarios_cliente: 'x'.repeat(200_000) }, { comentarios_cliente: `a${NUL}b` }, { edad_objetivo_pension: 1e21 }, { ultimo_salario_cotizado: null, fecha_ultima_baja: null, tipo_pension_probable: null }]) {
        estados.push([JSON.stringify(cuerpo).slice(0, 40), (await b.patch(ruta(c), b.tokens.A, cuerpo)).status]);
      }
      expect((await b.patch(ruta(c), b.tokens.A, { comentarios_cliente: `a${NUL}b` })).status).toBe(400);
      for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
    });
  });

  describe('catálogos', () => {
    it('CP-117 los 8 devuelven la lista completa de su tabla ordenada por id, solo id y nombre, para asesor, auxiliar y administrador; financiero 403 y sin token 401', async () => {
      for (const [url, tabla] of CATALOGOS) {
        const filas = await b.prisma.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM ${tabla} ORDER BY id`);
        expect({ url, hay: filas.length > 0 }).toEqual({ url, hay: true });
        for (const t of [b.tokens.A, b.tokens.aux, b.tokens.admin]) {
          const r = await b.get(url, t);
          expect({ url, estado: r.status }).toEqual({ url, estado: 200 });
          const lista = r.body as Array<{ id: number; nombre: string }>;
          expect(lista.map((x) => x.id)).toEqual(filas.map((x) => x.id));
          for (const x of lista) expect(Object.keys(x).sort()).toEqual(['id', 'nombre']);
        }
        expect({ url, fin: (await b.get(url, b.tokens.fin)).status }).toEqual({ url, fin: 403 });
        expect({ url, sin: (await b.get(url)).status }).toEqual({ url, sin: 401 });
      }
      const docs = (await b.get('/catalogos/documentos-diagnostico', b.tokens.A)).body as Array<{ nombre: string }>;
      // Los 9 de siempre (ids 1 a 9, sin cambios) y los 6 de la columna «Diagnóstico de cliente» de la matriz (ids 10 a 15).
      expect(docs).toHaveLength(15);
      expect(docs[0].nombre).toBe('Constancia de semanas cotizadas IMSS');
      expect(docs.slice(0, 9).map((d) => d.nombre)).toEqual([
        'Constancia de semanas cotizadas IMSS', 'Reporte de semanas cotizadas', 'Historial laboral IMSS', 'Estado de cuenta AFORE', 'Comprobantes de pagos Modalidad 10',
        'Resoluciones, negativas o trámites previos', 'Recibos de nómina / pruebas laborales', 'Semanas ISSSTE o portabilidad', 'Comprobantes de pagos Modalidad 40 / 40 retroactivo',
      ]);
      expect(docs.slice(9).map((d) => d.nombre)).toEqual([
        'Acta de nacimiento certificada', 'CURP actualizada', 'Identificación oficial vigente (INE)', 'RFC / constancia de situación fiscal', 'Comprobante de domicilio reciente',
        'Número de Seguridad Social (NSS) / constancia (uno por cada número que tenga)',
      ]);
      expect(new Set(docs.map((d) => d.nombre)).size).toBe(15); // sin duplicados
    });
  });
});
