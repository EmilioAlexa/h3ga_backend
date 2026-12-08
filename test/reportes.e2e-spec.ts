import { Reloj } from '../src/common/fechas';
import { BaseF1, iniciarBaseF1 } from './f1-base';

// Reporte operativo (cartera, finalizados, vencimientos y clientes nuevos) con la aplicación real y PostgreSQL de pruebas,
// con la hora fijada por el Reloj compartido (hoy = domingo 2026-11-15 en Cancún) y llamado por las dos rutas: la propia
// (/gestion/reportes) y el alias de compatibilidad (/ruta/reportes). Solo datos ficticios; la prueba crea y borra lo suyo.
// El administrador ve toda la base: sus cifras se comparan contra una lectura previa a la siembra (diferencias).
jest.setTimeout(240_000);

const HOY = '2026-11-15';
const fecha = (f: string) => new Date(`${f}T00:00:00Z`);

interface Reporte {
  periodo: string; desde: string; hasta: string; hoy: string; alcance: string;
  cartera: { estatus: string[]; etapas: { numero_paso: number; nombre: string; total: number; por_estatus: Record<string, number> }[] };
  finalizados: { total: number; lista: { cliente: string; numero_paso: number; etapa: string; fecha_completada: string }[] };
  vencimientos: { vencidos: number; por_vencer: number; lista: { cliente: string; numero_paso: number; etapa: string; fecha_compromiso: string; situacion: string }[] };
  clientes_nuevos: { total: number; por_regimen: { regimen: string; total: number }[] };
  por_asesor?: unknown;
}
interface EtapaSembrada { paso: number; estatus: string; compromiso?: string; completada?: string }

describe.each(['/gestion/reportes', '/ruta/reportes'])('Reportes %s (aplicación real y base de pruebas)', (RUTA) => {
  let base: BaseF1;
  let asesorA: string, asesorB: string;
  let tA: string, tB: string, tAdmin: string, tAux: string, tFin: string;
  let nombresEstatus: string[];
  let regimenes: { id: number; nombre: string }[];
  let antes: Reporte; // administrador, mensual, antes de sembrar
  let antesTrimestre: Reporte;
  const sembradas: { dueno: string; paso: number; estatus: string }[] = [];
  const idsB: { id: string; sufijo: string }[] = [];
  const nombreDe = (sufijo: string) => `Rosa ${base.prefix}-${sufijo}`; // apellido materno nulo: concat_ws no pierde el nombre

  const reporte = async (token: string, consulta: string) => {
    const r = await base.get(`${RUTA}${consulta}`, token);
    expect(r.status).toBe(200);
    return r.body as Reporte;
  };
  // Cliente con sus etapas; todos con fecha_ingreso fuera de los periodos probados salvo que se indique.
  async function cliente(dueno: string, sufijo: string, etapas: EtapaSembrada[], extra: Record<string, unknown> = {}) {
    const id = await base.cliente(dueno, sufijo, { fecha_ingreso: fecha('2020-01-01'), ...extra });
    for (const e of etapas) {
      await base.etapa(id, e.paso, e.estatus, 0, {
        fecha_compromiso: e.compromiso ? fecha(e.compromiso) : null,
        fecha_completada: e.completada ? fecha(e.completada) : null,
      });
      sembradas.push({ dueno, paso: e.paso, estatus: e.estatus });
    }
    return id;
  }
  const conteoSembrado = (paso: number, estatus: string, dueno?: string) =>
    sembradas.filter((s) => s.paso === paso && s.estatus === estatus && (!dueno || s.dueno === dueno)).length;

  beforeAll(async () => {
    base = await iniciarBaseF1('reportes');
    jest.spyOn(base.app.get(Reloj), 'ahora').mockReturnValue(new Date(`${HOY}T09:00:00-05:00`));
    [asesorA, asesorB] = [base.asesorA, base.asesorB];
    [tA, tB, tAdmin, tAux, tFin] = [base.tokens.A, base.tokens.B, base.tokens.admin, base.tokens.aux, base.tokens.fin];
    nombresEstatus = (await base.prisma.estatus_tramite.findMany({ orderBy: { id: 'asc' }, select: { nombre: true } })).map((e) => e.nombre);
    regimenes = await base.prisma.regimen_principal.findMany({ orderBy: { id: 'asc' }, take: 2, select: { id: true, nombre: true } });
    antes = await reporte(tAdmin, '?periodo=mensual');
    antesTrimestre = await reporte(tAdmin, '?periodo=trimestral');

    // Asesor A: finalizados en los bordes de la semana (09 al 15), del mes y del trimestre.
    await cliente(asesorA, 'f1', [{ paso: 0, estatus: 'Finalizado', completada: '2026-11-09' }]); // inicio de la semana
    await cliente(asesorA, 'f2', [{ paso: 1, estatus: 'Finalizado', completada: '2026-11-15' }]); // fin de semana y hoy
    await cliente(asesorA, 'f3', [{ paso: 0, estatus: 'Finalizado', completada: '2026-11-08' }]); // un día antes de la semana
    await cliente(asesorA, 'f4', [{ paso: 0, estatus: 'Finalizado', completada: '2026-12-01' }]); // un día después del mes
    await cliente(asesorA, 'f5', [{ paso: 0, estatus: 'En proceso asesor', completada: '2026-11-12' }]); // no finalizada
    await cliente(asesorA, 'f6', [{ paso: 5, estatus: 'Finalizado', completada: '2026-11-10' }]); // etapa 5: fuera del reporte
    // Asesor A: vencimientos (hoy = 15; el límite de "por vencer" es 17).
    await cliente(asesorA, 'v1', [{ paso: 0, estatus: 'En proceso asesor', compromiso: '2026-11-14' }]); // vencido (ayer)
    await cliente(asesorA, 'v2', [{ paso: 1, estatus: 'Por iniciar', compromiso: HOY }]); // por vencer (hoy no es anterior a hoy)
    await cliente(asesorA, 'v3', [{ paso: 2, estatus: 'En proceso cliente', compromiso: '2026-11-17' }]); // por vencer (hoy + 2)
    await cliente(asesorA, 'v4', [{ paso: 3, estatus: 'Detenido', compromiso: '2026-11-18' }]); // hoy + 3: fuera
    await cliente(asesorA, 'v5', [
      { paso: 0, estatus: 'Finalizado', compromiso: '2026-11-10' },
      { paso: 1, estatus: 'Cancelado', compromiso: '2026-11-10' },
      { paso: 2, estatus: 'No aplica', compromiso: '2026-11-10' },
      { paso: 3, estatus: 'Por iniciar' }, // sin compromiso
      { paso: 4, estatus: 'Bloqueado', compromiso: '2026-11-01' }, // vencido y bloqueado cuenta
    ]);
    await cliente(asesorA, 'v6', [{ paso: 5, estatus: 'En proceso asesor', compromiso: '2026-11-10' }]); // etapa 5: fuera
    // Asesor A: clientes nuevos (noviembre 2026 y bordes).
    const nuevo = (sufijo: string, ingreso: string, regimen: number | null, pausado = false) =>
      base.cliente(asesorA, sufijo, { fecha_ingreso: fecha(ingreso), regimen_id: regimen, pausado });
    await nuevo('n1', '2026-11-01', regimenes[0].id); // primer día del mes
    await nuevo('n2', '2026-11-30', regimenes[0].id); // último día del mes
    await nuevo('n3', '2026-10-31', regimenes[0].id); // fuera (mes anterior)
    await nuevo('n4', '2026-12-01', regimenes[0].id); // fuera (mes siguiente)
    await nuevo('n5', HOY, null, true); // sin régimen y pausado: se cuenta
    await nuevo('n6', '2026-11-10', regimenes[1].id);
    // Asesor B: aislamiento y límite de 10 filas (3 clientes × etapas 0 a 4).
    await base.cliente(asesorB, 'nb', { fecha_ingreso: fecha('2026-11-10'), regimen_id: regimenes[0].id });
    for (const sufijo of ['b1', 'b2', 'b3']) {
      const id = await cliente(asesorB, `${sufijo}f`, [0, 1, 2, 3, 4].map((paso) => ({ paso, estatus: 'Finalizado', completada: '2026-11-03' })));
      idsB.push({ id, sufijo: `${sufijo}f` });
      await cliente(asesorB, `${sufijo}v`, [0, 1, 2, 3, 4].map((paso) => ({ paso, estatus: 'En proceso asesor', compromiso: '2026-10-01' })));
    }
    await base.autorizar((await base.prisma.clientes.findFirstOrThrow({ where: { apellido_paterno: `${base.prefix}-v1` }, select: { id: true } })).id, base.auxiliar, true);
  });

  afterAll(async () => {
    if (base) await base.limpiar();
  });

  describe('acceso', () => {
    it('sin token: 401', async () => { expect((await base.get(`${RUTA}?periodo=mensual`)).status).toBe(401); });
    it('auxiliar administrativo (incluso con un cliente autorizado) y administrador financiero: 403', async () => {
      expect((await base.get(`${RUTA}?periodo=mensual`, tAux)).status).toBe(403);
      expect((await base.get(`${RUTA}?periodo=mensual`, tFin)).status).toBe(403);
    });
    it('asesor y administrador: 200; el administrador se serializa como supervisor y no hay por_asesor todavía', async () => {
      const a = await reporte(tA, '?periodo=mensual');
      const s = await reporte(tAdmin, '?periodo=mensual');
      expect([a.alcance, s.alcance]).toEqual(['asesor', 'supervisor']);
      expect(a.por_asesor).toBeUndefined();
      expect(Object.keys(a)).toEqual(['periodo', 'desde', 'hasta', 'hoy', 'alcance', 'cartera', 'finalizados', 'vencimientos', 'clientes_nuevos']);
    });
    it.each([
      ['sin periodo', ''],
      ['periodo inválido', '?periodo=anual'],
      ['formato de fecha inválido', '?periodo=mensual&fecha=15/11/2026'],
      ['fecha inexistente', '?periodo=mensual&fecha=2026-02-30'],
      ['parámetro desconocido', '?periodo=mensual&limite=5'],
    ])('400: %s', async (_caso, consulta) => {
      expect((await base.get(`${RUTA}${consulta}`, tA)).status).toBe(400);
    });
    it('el mensaje de la fecha inexistente va en español', async () => {
      const r = await base.get(`${RUTA}?periodo=mensual&fecha=2026-02-30`, tA);
      expect(JSON.stringify(r.body)).toContain('fecha no es una fecha válida (AAAA-MM-DD).');
    });
  });

  describe('periodos', () => {
    it.each([
      ['semanal', '', '2026-11-09', '2026-11-15'],
      ['mensual', '', '2026-11-01', '2026-11-30'],
      ['trimestral', '', '2026-10-01', '2026-12-31'],
      ['trimestral', '&fecha=2026-09-30', '2026-07-01', '2026-09-30'],
      ['mensual', '&fecha=2026-12-31', '2026-12-01', '2026-12-31'],
    ])('%s%s', async (periodo, extra, desde, hasta) => {
      const r = await reporte(tA, `?periodo=${periodo}${extra}`);
      expect([r.periodo, r.desde, r.hasta, r.hoy]).toEqual([periodo, desde, hasta, HOY]);
    });
  });

  describe('cartera', () => {
    it('asesor: matriz etapas 0 a 4 x estatus con ceros, tal como se sembró', async () => {
      const r = await reporte(tA, '?periodo=mensual');
      expect(r.cartera.estatus).toEqual(nombresEstatus);
      expect(r.cartera.etapas.map((e) => e.numero_paso)).toEqual([0, 1, 2, 3, 4]);
      for (const etapa of r.cartera.etapas) {
        expect(Object.keys(etapa.por_estatus)).toEqual(nombresEstatus);
        for (const estatus of nombresEstatus) expect(etapa.por_estatus[estatus]).toBe(conteoSembrado(etapa.numero_paso, estatus, asesorA));
        expect(etapa.total).toBe(Object.values(etapa.por_estatus).reduce((s, n) => s + n, 0));
      }
      expect(r.cartera.etapas[0].por_estatus.Finalizado).toBe(4); // f1, f3, f4 y la etapa 0 de v5 (f6 es etapa 5)
    });
    it('administrador: suma de todos los asesores (diferencia contra antes de sembrar)', async () => {
      const r = await reporte(tAdmin, '?periodo=mensual');
      for (const [i, etapa] of r.cartera.etapas.entries()) {
        for (const estatus of nombresEstatus) {
          expect(etapa.por_estatus[estatus] - antes.cartera.etapas[i].por_estatus[estatus]).toBe(conteoSembrado(etapa.numero_paso, estatus));
        }
      }
    });
    it('la cartera no depende del periodo', async () => {
      const mensual = await reporte(tA, '?periodo=mensual');
      const semanal = await reporte(tA, '?periodo=semanal&fecha=2026-01-05');
      expect(semanal.cartera).toEqual(mensual.cartera);
    });
  });

  describe('finalizados', () => {
    it('semana: bordes inclusivos (09 y 15), sin el día anterior ni etapa 5', async () => {
      const r = await reporte(tA, '?periodo=semanal');
      expect(r.finalizados.total).toBe(2);
      expect(r.finalizados.lista).toEqual([
        { cliente: nombreDe('f2'), numero_paso: 1, etapa: 'Diagnóstico especializado', fecha_completada: '2026-11-15' },
        { cliente: nombreDe('f1'), numero_paso: 0, etapa: 'Diagnóstico inicial', fecha_completada: '2026-11-09' },
      ]);
    });
    it('mes: incluye el 08, deja fuera el 1 de diciembre y las no finalizadas; orden por fecha descendente', async () => {
      const r = await reporte(tA, '?periodo=mensual');
      expect(r.finalizados.total).toBe(3);
      expect(r.finalizados.lista.map((f) => [f.cliente, f.fecha_completada])).toEqual([
        [nombreDe('f2'), '2026-11-15'], [nombreDe('f1'), '2026-11-09'], [nombreDe('f3'), '2026-11-08'],
      ]);
    });
    it('trimestre y mes de otra fecha', async () => {
      expect((await reporte(tA, '?periodo=trimestral')).finalizados.total).toBe(4);
      const dic = await reporte(tA, '?periodo=mensual&fecha=2026-12-15');
      expect(dic.finalizados.lista.map((f) => f.cliente)).toEqual([nombreDe('f4')]);
      expect((await reporte(tA, '?periodo=trimestral&fecha=2026-09-15')).finalizados).toEqual({ total: 0, lista: [] });
    });
    it('el total cuenta todas aunque la lista se limite a 10; desempata por cliente y etapa', async () => {
      const r = await reporte(tB, '?periodo=mensual');
      expect(r.finalizados.total).toBe(15);
      expect(r.finalizados.lista).toHaveLength(10);
      const esperado = idsB.flatMap(({ id, sufijo }) => [0, 1, 2, 3, 4].map((paso) => ({ id, paso, cliente: nombreDe(sufijo) })))
        .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : x.paso - y.paso)).slice(0, 10);
      expect(r.finalizados.lista.map((f) => [f.cliente, f.numero_paso])).toEqual(esperado.map((e) => [e.cliente, e.paso]));
    });
    it('administrador: diferencia de total = lo sembrado (3 de A + 15 de B)', async () => {
      expect((await reporte(tAdmin, '?periodo=mensual')).finalizados.total - antes.finalizados.total).toBe(18);
      expect((await reporte(tAdmin, '?periodo=trimestral')).finalizados.total - antesTrimestre.finalizados.total).toBe(19);
    });
  });

  describe('vencimientos', () => {
    it('hoy = 15: vencido es anterior a hoy; por vencer llega a hoy + 2; excluye finalizada, cancelada, no aplica, sin compromiso, hoy + 3 y etapa 5', async () => {
      const r = await reporte(tA, '?periodo=mensual');
      expect(r.vencimientos.vencidos).toBe(2);
      expect(r.vencimientos.por_vencer).toBe(2);
      expect(r.vencimientos.lista).toEqual([
        { cliente: nombreDe('v5'), numero_paso: 4, etapa: 'Aclaración/recuperación de semanas', fecha_compromiso: '2026-11-01', situacion: 'vencido' },
        { cliente: nombreDe('v1'), numero_paso: 0, etapa: 'Diagnóstico inicial', fecha_compromiso: '2026-11-14', situacion: 'vencido' },
        { cliente: nombreDe('v2'), numero_paso: 1, etapa: 'Diagnóstico especializado', fecha_compromiso: HOY, situacion: 'por_vencer' },
        { cliente: nombreDe('v3'), numero_paso: 2, etapa: 'Corrección de datos personales', fecha_compromiso: '2026-11-17', situacion: 'por_vencer' },
      ]);
    });
    it('no depende del periodo consultado', async () => {
      const mensual = await reporte(tA, '?periodo=mensual');
      const otro = await reporte(tA, '?periodo=semanal&fecha=2026-01-05');
      expect(otro.vencimientos).toEqual(mensual.vencimientos);
    });
    it('los conteos incluyen todo aunque la lista traiga 10, y la lista va de la más atrasada', async () => {
      const r = await reporte(tB, '?periodo=mensual');
      expect(r.vencimientos.vencidos).toBe(15);
      expect(r.vencimientos.por_vencer).toBe(0);
      expect(r.vencimientos.lista).toHaveLength(10);
      expect(r.vencimientos.lista.every((f) => f.fecha_compromiso === '2026-10-01' && f.situacion === 'vencido')).toBe(true);
    });
    it('administrador: diferencia = 17 vencidos y 2 por vencer', async () => {
      const r = await reporte(tAdmin, '?periodo=mensual');
      expect(r.vencimientos.vencidos - antes.vencimientos.vencidos).toBe(17);
      expect(r.vencimientos.por_vencer - antes.vencimientos.por_vencer).toBe(2);
    });
  });

  describe('clientes nuevos', () => {
    it('mes: bordes inclusivos, "Sin régimen" y pausados incluidos; no cuenta el mes anterior ni el siguiente', async () => {
      const r = await reporte(tA, '?periodo=mensual');
      expect(r.clientes_nuevos.total).toBe(4);
      const esperado = new Map([[regimenes[0].nombre, 2], [regimenes[1].nombre, 1], ['Sin régimen', 1]]);
      expect(new Map(r.clientes_nuevos.por_regimen.map((f) => [f.regimen, f.total]))).toEqual(esperado);
      expect(r.clientes_nuevos.por_regimen[0]).toEqual({ regimen: regimenes[0].nombre, total: 2 }); // mayor total primero
    });
    it('semana (09 al 15): n5 (15) y n6 (10)', async () => {
      const r = await reporte(tA, '?periodo=semanal');
      expect(r.clientes_nuevos.total).toBe(2);
    });
    it('trimestre: suma octubre, noviembre y diciembre', async () => {
      expect((await reporte(tA, '?periodo=trimestral')).clientes_nuevos.total).toBe(6);
    });
    it('el asesor B solo ve el suyo y el administrador la suma', async () => {
      expect((await reporte(tB, '?periodo=mensual')).clientes_nuevos.total).toBe(1);
      expect((await reporte(tAdmin, '?periodo=mensual')).clientes_nuevos.total - antes.clientes_nuevos.total).toBe(5);
    });
  });
});
