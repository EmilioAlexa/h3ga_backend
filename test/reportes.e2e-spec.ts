import { Reloj } from '../src/common/fechas';
import request from 'supertest';
import { BaseF1, iniciarBaseF1 } from './f1-base';
import { textoDePdf } from './texto-de-pdf';

// Reporte operativo (cartera, finalizados, vencimientos, rechazo, clientes nuevos, trazabilidad y por asesor) con la aplicación real y PostgreSQL de pruebas,
// con la hora fijada por el Reloj compartido (hoy = domingo 2026-11-15 en Cancún) y llamado por las dos rutas: la propia
// (/gestion/reportes) y el alias de compatibilidad (/ruta/reportes). Solo datos ficticios; la prueba crea y borra lo suyo.
// El administrador ve toda la base: sus cifras se comparan contra una lectura previa a la siembra (diferencias).
jest.setTimeout(240_000);

const HOY = '2026-11-15';
const binario = (res: request.Response, cb: (err: Error | null, cuerpo: Buffer) => void) => {
  const partes: Buffer[] = [];
  res.on('data', (p: Buffer) => partes.push(p));
  res.on('end', () => cb(null, Buffer.concat(partes)));
};
const normalizado = (texto: string) => texto.replace(/\s+/g, ' ');
const fecha = (f: string) => new Date(`${f}T00:00:00Z`);

interface Reporte {
  periodo: string; desde: string; hasta: string; hoy: string; alcance: string;
  cartera: { estatus: string[]; etapas: { numero_paso: number; nombre: string; total: number; por_estatus: Record<string, number> }[] };
  finalizados: { total: number; lista: { cliente: string; numero_paso: number; etapa: string; fecha_completada: string }[] };
  vencimientos: { vencidos: number; por_vencer: number; lista: { cliente: string; numero_paso: number; etapa: string; fecha_compromiso: string; situacion: string }[] };
  rechazo: { tasa: number; bloqueos: number; etapas_con_cambios: number; motivos: { motivo: string; total: number }[] };
  clientes_nuevos: { total: number; por_regimen: { regimen: string; total: number }[] };
  trazabilidad: { total: number; lista: { cliente: string; numero_paso: number; etapa: string; estatus_anterior: string | null; estatus_nuevo: string; fecha: string; asesor: string }[] };
  por_asesor?: { asesor_id: string | null; asesor: string; clientes: number; avance_promedio: number }[];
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
    it('asesor y administrador: 200; el administrador se serializa como supervisor y solo él recibe por_asesor', async () => {
      const a = await reporte(tA, '?periodo=mensual');
      const s = await reporte(tAdmin, '?periodo=mensual');
      expect([a.alcance, s.alcance]).toEqual(['asesor', 'supervisor']);
      expect(a.por_asesor).toBeUndefined();
      expect(Array.isArray(s.por_asesor)).toBe(true);
      const comunes = ['periodo', 'desde', 'hasta', 'hoy', 'alcance', 'cartera', 'finalizados', 'vencimientos', 'rechazo', 'clientes_nuevos', 'trazabilidad'];
      expect(Object.keys(a)).toEqual(comunes);
      expect(Object.keys(s)).toEqual([...comunes, 'por_asesor']);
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

  describe('rechazo, trazabilidad y por asesor', () => {
    interface Cambio { dueno: string | null; cliente: string; paso: number; anterior: string | null; nuevo: string; motivo: string | null; local: string; id: string }
    const cambios: Cambio[] = [];
    const M = (texto: string) => `${base.prefix} ${texto}`;
    const redondear = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
    const local = (dia: string, hora = '09:00:00') => `${dia}T${hora}`;
    let nombreEtapa: Map<number, string>;
    let asesorC: string;
    let clienteSinAsesor: string;
    let antesPorAsesor: Reporte; // administrador, mensual, antes de sembrar este bloque

    async function etapa(clienteId: string, paso: number, avance = 0, estatus = 'En proceso asesor') {
      sembradas.push({ dueno: '', paso, estatus });
      return base.etapa(clienteId, paso, estatus, avance);
    }
    // Crea los cambios de historial de una etapa. `fecha` va en hora local de Cancún (UTC-5, sin horario de verano).
    async function cambiar(etapaId: string, dueno: string | null, clienteSufijo: string, paso: number, lista: [string | null, string, string | null, string][]) {
      for (const [anterior, nuevo, motivo, fechaLocal] of lista) {
        const est = async (n: string) => (await base.prisma.estatus_tramite.findFirstOrThrow({ where: { nombre: n }, select: { id: true } })).id;
        const fila = await base.prisma.etapas_tramite_historial.create({
          data: {
            etapa_tramite_id: etapaId, estatus_anterior_id: anterior ? await est(anterior) : null, estatus_nuevo_id: await est(nuevo),
            motivo_rechazo: motivo, cambiado_por: base.asesorA, fecha_cambio: new Date(`${fechaLocal}-05:00`),
          },
          select: { id: true },
        });
        cambios.push({ dueno, cliente: nombreDe(clienteSufijo), paso, anterior, nuevo, motivo, local: fechaLocal, id: fila.id });
      }
    }
    const enRango = (c: Cambio, desde: string, hasta: string) => c.paso <= 4 && c.local.slice(0, 10) >= desde && c.local.slice(0, 10) <= hasta;
    const esBloqueo = (c: Cambio) => c.nuevo === 'Bloqueado' && (c.motivo ?? '').trim() !== '';
    // Cálculo independiente del SQL: lo esperado se obtiene filtrando lo sembrado.
    function esperado(dueno: string | null | undefined, desde: string, hasta: string) {
      const propios = cambios.filter((c) => enRango(c, desde, hasta) && (dueno === undefined || c.dueno === dueno));
      const etapas = new Set(propios.map((c) => `${c.cliente}/${c.paso}`)).size;
      const bloqueos = propios.filter(esBloqueo);
      const cuenta = new Map<string, number>();
      for (const b of bloqueos) cuenta.set(b.motivo!.trim(), (cuenta.get(b.motivo!.trim()) ?? 0) + 1);
      const motivos = [...cuenta].map(([motivo, total]) => ({ motivo, total })).sort((x, y) => y.total - x.total || (x.motivo < y.motivo ? -1 : 1)).slice(0, 5);
      const ordenados = [...propios].sort((x, y) => (x.local < y.local ? 1 : x.local > y.local ? -1 : x.id < y.id ? 1 : -1));
      return { etapas, bloqueos: bloqueos.length, tasa: etapas > 0 ? redondear(bloqueos.length / etapas, 4) : 0, motivos, total: propios.length, ordenados };
    }

    beforeAll(async () => {
      antesPorAsesor = await reporte(tAdmin, '?periodo=mensual');
      nombreEtapa = new Map((await base.prisma.etapas_proceso.findMany({ select: { numero_paso: true, nombre: true } })).map((e) => [e.numero_paso, e.nombre]));
      const nuevoCliente = (sufijo: string, extra: Record<string, unknown> = {}) => base.cliente(asesorA, sufijo, { fecha_ingreso: fecha('2020-01-01'), ...extra });
      const B = (anterior: string | null, motivo: string | null, dia: string, hora?: string): [string | null, string, string | null, string] => [anterior, 'Bloqueado', motivo, local(dia, hora)];

      const r1 = await nuevoCliente('r1');
      const E1 = await etapa(r1, 0, 33);
      await cambiar(E1, asesorA, 'r1', 0, [
        [null, 'Por iniciar', null, local('2026-11-01', '00:00:00')], // primer instante del mes en Cancún (UTC-5)
        B('Por iniciar', M('Falta CURP'), '2026-11-10', '10:00:00'),
        ['Bloqueado', 'En proceso asesor', null, local('2026-11-12')],
        B('En proceso asesor', M('Falta CURP'), '2026-10-31', '23:59:59'), // último segundo de octubre: fuera del mes (en UTC ya sería noviembre)
      ]);
      const E2 = await etapa(r1, 1, 50);
      await cambiar(E2, asesorA, 'r1', 1, [
        B('Por iniciar', M('Falta CURP'), '2026-11-11'),
        B('Por iniciar', `  ${M('Falta CURP')}  `, '2026-11-13', '10:00:00'), // se agrupa con btrim
        B('En proceso asesor', '', '2026-11-13', '10:00:00'), // motivo vacío: no es rechazo
        B('En proceso cliente', '   ', '2026-11-13', '10:00:00'), // solo espacios: no es rechazo
        B('Detenido', null, '2026-11-13', '10:00:00'), // sin motivo: no es rechazo
        ['Bloqueado', 'Finalizado', M('ignorado'), local('2026-11-14', '08:00:00')], // motivo, pero no es un cambio a Bloqueado
      ]);
      const r2 = await nuevoCliente('r2', { pausado: true }); // pausado: el reporte no lo filtra
      const E3 = await etapa(r2, 2);
      await cambiar(E3, asesorA, 'r2', 2, [B('Por iniciar', M('M-a'), '2026-11-05'), B('Por iniciar', M('M-a'), '2026-11-30', '23:59:59')]); // el 30 a las 23:59:59 sigue dentro del mes
      const E4 = await etapa(r2, 3);
      await cambiar(E4, asesorA, 'r2', 3, [B('Por iniciar', M('M-b'), '2026-11-06'), B('Por iniciar', M('M-b'), '2026-11-07')]);
      const r3 = await nuevoCliente('r3');
      await cambiar(await etapa(r3, 4), asesorA, 'r3', 4, [B('Por iniciar', M('M-c'), '2026-11-08')]);
      await cambiar(await etapa(r3, 1), asesorA, 'r3', 1, [B('Por iniciar', M('M-e'), '2026-11-08')]);
      const r4 = await nuevoCliente('r4');
      await cambiar(await etapa(r4, 0), asesorA, 'r4', 0, [B('Por iniciar', M('M-d'), '2026-11-08')]);
      await cambiar(await etapa(r4, 2), asesorA, 'r4', 2, [B('Por iniciar', M('M-f'), '2026-11-09', '00:00:00')]); // primer instante de la semana
      const r5 = await nuevoCliente('r5');
      await cambiar(await etapa(r5, 5, 100), asesorA, 'r5', 5, [B('Por iniciar', M('M-a'), '2026-11-09')]); // etapa 5: fuera del reporte
      await cambiar(await etapa(r5, 0), asesorA, 'r5', 0, [['Por iniciar', 'En proceso asesor', null, local('2026-11-03')]]);
      await etapa(r5, 1, 100, 'No aplica'); // no entra en el promedio
      const r6 = await nuevoCliente('r6');
      await cambiar(await etapa(r6, 0), asesorA, 'r6', 0, [B('Por iniciar', M('M-x'), '2026-12-01', '00:00:00')]); // primer instante de diciembre
      await cambiar(await etapa(r6, 1), asesorA, 'r6', 1, [B('Por iniciar', M('M-y'), '2026-10-31', '23:59:59')]);
      // 18 etapas más con un cambio sin rechazo (el denominador de la tasa), con horas distintas para fijar el orden.
      let n = 0;
      for (const [sufijo, pasos] of [['x1', [0, 1, 2, 3, 4]], ['x2', [0, 1, 2, 3, 4]], ['x3', [0, 1, 2, 3, 4]], ['x4', [0, 1, 2]]] as const) {
        const id = await nuevoCliente(sufijo);
        for (const paso of pasos) {
          n += 1;
          await cambiar(await etapa(id, paso, 7 * n), asesorA, sufijo, paso, [['Por iniciar', 'En proceso asesor', null, local('2026-11-02', `${String(n).padStart(2, '0')}:00:00`)]]);
        }
      }
      // Asesor B: un solo cambio con rechazo.
      const rb = await base.cliente(asesorB, 'rb', { fecha_ingreso: fecha('2020-01-01') });
      await cambiar(await etapa(rb, 0, 80), asesorB, 'rb', 0, [B('Por iniciar', M('M-b'), '2026-11-04')]);
      // Asesor C: un cliente sin etapas (avance 0). Cliente sin asesor: aparece como "Sin asesor".
      asesorC = await base.usuario('asesor', 'asesorC');
      await base.cliente(asesorC, 'c1', { fecha_ingreso: fecha('2020-01-01') });
      clienteSinAsesor = await base.cliente(asesorA, 'sa', { fecha_ingreso: fecha('2020-01-01'), asesor_id: null });
      await cambiar(await etapa(clienteSinAsesor, 0, 40), null, 'sa', 0, [B('Por iniciar', M('Sin asesor'), '2026-03-10', '12:00:00')]);
    });

    it('semilla: lo sembrado coincide con lo calculado a mano para el mes', () => {
      const e = esperado(asesorA, '2026-11-01', '2026-11-30');
      expect([e.etapas, e.bloqueos, e.total, e.tasa]).toEqual([27, 11, 36, 0.4074]);
    });

    describe('rechazo', () => {
      it.each([
        ['mensual', '', '2026-11-01', '2026-11-30'],
        ['semanal', '', '2026-11-09', '2026-11-15'],
        ['trimestral', '', '2026-10-01', '2026-12-31'],
        ['mensual', '&fecha=2026-03-20', '2026-03-01', '2026-03-31'],
      ])('asesor, %s%s: bloqueos, etapas, tasa y motivos coinciden con lo sembrado', async (periodo, extra, desde, hasta) => {
        const r = await reporte(tA, `?periodo=${periodo}${extra}`);
        const e = esperado(asesorA, desde, hasta);
        expect(r.rechazo).toEqual({ tasa: e.tasa, bloqueos: e.bloqueos, etapas_con_cambios: e.etapas, motivos: e.motivos });
      });
      it('mes: 11 bloqueos entre 27 etapas = 0.4074 (4 decimales) y top 5 de motivos con empate por orden alfabético', async () => {
        const r = await reporte(tA, '?periodo=mensual');
        expect(r.rechazo.bloqueos).toBe(11);
        expect(r.rechazo.etapas_con_cambios).toBe(27);
        expect(r.rechazo.tasa).toBe(0.4074);
        // Falta CURP suma 3 (con btrim); el motivo vacío, de espacios y nulo, la etapa 5, el 31 de octubre y el 1 de diciembre no cuentan.
        expect(r.rechazo.motivos).toEqual([
          { motivo: M('Falta CURP'), total: 3 }, { motivo: M('M-a'), total: 2 }, { motivo: M('M-b'), total: 2 }, { motivo: M('M-c'), total: 1 }, { motivo: M('M-d'), total: 1 },
        ]);
      });
      it('semana: la tasa puede pasar de 1 porque cuenta bloqueos entre etapas con cambios (4 / 3 = 1.3333)', async () => {
        const r = await reporte(tA, '?periodo=semanal');
        expect([r.rechazo.bloqueos, r.rechazo.etapas_con_cambios, r.rechazo.tasa]).toEqual([4, 3, 1.3333]);
        expect(r.rechazo.motivos).toEqual([{ motivo: M('Falta CURP'), total: 3 }, { motivo: M('M-f'), total: 1 }]);
      });
      it('trimestre: incluye el 31 de octubre y el 1 de diciembre (14 / 29 = 0.4828)', async () => {
        const r = await reporte(tA, '?periodo=trimestral');
        expect([r.rechazo.bloqueos, r.rechazo.etapas_con_cambios, r.rechazo.tasa]).toEqual([14, 29, 0.4828]);
        expect(r.rechazo.motivos[0]).toEqual({ motivo: M('Falta CURP'), total: 4 });
      });
      it('periodo sin cambios: tasa 0 sin dividir entre cero y motivos vacíos', async () => {
        const r = await reporte(tA, '?periodo=semanal&fecha=2025-06-10');
        expect(r.rechazo).toEqual({ tasa: 0, bloqueos: 0, etapas_con_cambios: 0, motivos: [] });
      });
      it('los clientes pausados se cuentan (r2 está pausado y aporta 4 de los 11 bloqueos)', async () => {
        expect((await reporte(tA, '?periodo=mensual')).rechazo.bloqueos).toBe(11);
        expect(await base.prisma.clientes.count({ where: { asesor_id: asesorA, pausado: true } })).toBeGreaterThan(0);
      });
      it('asesor B solo ve lo suyo y el administrador suma a todos (diferencias contra antes de sembrar)', async () => {
        const b = await reporte(tB, '?periodo=mensual');
        expect(b.rechazo).toEqual({ tasa: 1, bloqueos: 1, etapas_con_cambios: 1, motivos: [{ motivo: M('M-b'), total: 1 }] });
        const s = await reporte(tAdmin, '?periodo=mensual');
        expect(s.rechazo.bloqueos - antesPorAsesor.rechazo.bloqueos).toBe(12);
        expect(s.rechazo.etapas_con_cambios - antesPorAsesor.rechazo.etapas_con_cambios).toBe(28);
      });
    });

    describe('trazabilidad', () => {
      const proyectar = (c: Cambio) => ({
        cliente: c.cliente, numero_paso: c.paso, etapa: nombreEtapa.get(c.paso), estatus_anterior: c.anterior, estatus_nuevo: c.nuevo, fecha: c.local.slice(0, 10),
      });
      it('mes: el total cuenta los 36 cambios y la lista trae solo los 20 más recientes, con desempate por id descendente', async () => {
        const r = await reporte(tA, '?periodo=mensual');
        const e = esperado(asesorA, '2026-11-01', '2026-11-30');
        expect(r.trazabilidad.total).toBe(36);
        expect(r.trazabilidad.lista).toHaveLength(20);
        expect(r.trazabilidad.lista.map(({ asesor: _a, ...resto }) => resto)).toEqual(e.ordenados.slice(0, 20).map(proyectar));
        expect(r.trazabilidad.lista.every((f) => f.asesor === `Prueba ${base.prefix}-asesorA`)).toBe(true);
        // El primero es el del 30 a las 23:59:59 (fecha local, no la UTC del 1 de diciembre) y los cuatro del día 13 salen en orden de id descendente.
        expect(r.trazabilidad.lista[0].fecha).toBe('2026-11-30');
        const trece = e.ordenados.filter((c) => c.local.startsWith('2026-11-13')).map((c) => c.anterior);
        expect(r.trazabilidad.lista.filter((f) => f.fecha === '2026-11-13').map((f) => f.estatus_anterior)).toEqual(trece);
      });
      it('el primer registro de una etapa trae estatus_anterior nulo', async () => {
        const r = await reporte(tA, '?periodo=semanal&fecha=2026-11-01');
        const nulo = r.trazabilidad.lista.find((f) => f.estatus_anterior === null);
        expect(nulo).toEqual({ cliente: nombreDe('r1'), numero_paso: 0, etapa: 'Diagnóstico inicial', estatus_anterior: null, estatus_nuevo: 'Por iniciar', fecha: '2026-11-01', asesor: `Prueba ${base.prefix}-asesorA` });
      });
      it.each([['semanal', '', '2026-11-09', '2026-11-15', 9], ['trimestral', '', '2026-10-01', '2026-12-31', 39]] as const)('%s%s: total %i y lista dentro del rango', async (periodo, extra, desde, hasta, total) => {
        const r = await reporte(tA, `?periodo=${periodo}${extra}`);
        const e = esperado(asesorA, desde, hasta);
        expect([r.trazabilidad.total, e.total]).toEqual([total, total]);
        expect(r.trazabilidad.lista).toHaveLength(Math.min(20, total));
        expect(r.trazabilidad.lista.map(({ asesor: _a, ...resto }) => resto)).toEqual(e.ordenados.slice(0, 20).map(proyectar));
      });
      it('periodo sin cambios: total 0 y lista vacía', async () => {
        expect((await reporte(tA, '?periodo=semanal&fecha=2025-06-10')).trazabilidad).toEqual({ total: 0, lista: [] });
      });
      it('asesor B ve solo su cambio; el administrador ve a todos (diferencia de total contra antes de sembrar)', async () => {
        const b = await reporte(tB, '?periodo=mensual');
        expect(b.trazabilidad.total).toBe(1);
        expect(b.trazabilidad.lista).toEqual([{ cliente: nombreDe('rb'), numero_paso: 0, etapa: 'Diagnóstico inicial', estatus_anterior: 'Por iniciar', estatus_nuevo: 'Bloqueado', fecha: '2026-11-04', asesor: `Prueba ${base.prefix}-asesorB` }]);
        const s = await reporte(tAdmin, '?periodo=mensual');
        expect(s.trazabilidad.total - antesPorAsesor.trazabilidad.total).toBe(37);
      });
      it('cliente sin asesor: LEFT JOIN, sale como "Sin asesor" y solo lo ve el administrador', async () => {
        const s = await reporte(tAdmin, '?periodo=semanal&fecha=2026-03-10');
        const fila = s.trazabilidad.lista.find((f) => f.cliente === nombreDe('sa'));
        expect(fila).toEqual({ cliente: nombreDe('sa'), numero_paso: 0, etapa: 'Diagnóstico inicial', estatus_anterior: 'Por iniciar', estatus_nuevo: 'Bloqueado', fecha: '2026-03-10', asesor: 'Sin asesor' });
        expect(s.rechazo.motivos.map((m) => m.motivo)).toContain(M('Sin asesor'));
        expect((await reporte(tA, '?periodo=semanal&fecha=2026-03-10')).trazabilidad.total).toBe(0);
      });
    });

    describe('por_asesor', () => {
      const promedioEsperado = async (asesor: string) => {
        const filas = await base.prisma.etapas_tramite.findMany({
          where: { clientes: { asesor_id: asesor } },
          select: { avance_porcentaje: true, etapas_proceso: { select: { numero_paso: true } }, estatus_tramite: { select: { categoria: true } } },
        });
        const validas = filas.filter((f) => f.etapas_proceso.numero_paso <= 4 && f.estatus_tramite.categoria !== 'no_aplica');
        return validas.length === 0 ? 0 : redondear(validas.reduce((s, f) => s + f.avance_porcentaje, 0) / validas.length, 1);
      };
      it('el administrador lo recibe y el asesor no', async () => {
        expect(Array.isArray((await reporte(tAdmin, '?periodo=mensual')).por_asesor)).toBe(true);
        for (const periodo of ['mensual', 'semanal', 'trimestral']) expect('por_asesor' in (await reporte(tA, `?periodo=${periodo}`))).toBe(false);
        expect('por_asesor' in (await reporte(tB, '?periodo=mensual'))).toBe(false);
      });
      it('cada asesor: clientes distintos y avance promedio de etapas 0 a 4 sin "No aplica" (redondeado a 1)', async () => {
        const filas = (await reporte(tAdmin, '?periodo=mensual')).por_asesor as { asesor_id: string | null; asesor: string; clientes: number; avance_promedio: number }[];
        for (const [id, sufijo] of [[asesorA, 'asesorA'], [asesorB, 'asesorB'], [asesorC, 'asesorC']] as const) {
          const fila = filas.find((f) => f.asesor_id === id);
          expect(fila).toEqual({
            asesor_id: id, asesor: `Prueba ${base.prefix}-${sufijo}`,
            clientes: await base.prisma.clientes.count({ where: { asesor_id: id } }), avance_promedio: await promedioEsperado(id),
          });
          expect(Number.isInteger(fila!.clientes)).toBe(true);
        }
      });
      it('B: 80 de avance entre 31 etapas = 2.6 (1 decimal), C sin etapas = 0, y un valor con No aplica o etapa 5 no entra', async () => {
        const filas = (await reporte(tAdmin, '?periodo=mensual')).por_asesor!;
        expect(filas.find((f) => f.asesor_id === asesorB)!.avance_promedio).toBe(2.6);
        expect(filas.find((f) => f.asesor_id === asesorC)).toMatchObject({ clientes: 1, avance_promedio: 0 });
        // A: la etapa 5 (100) y la etapa "No aplica" (100) quedan fuera; si entraran el promedio subiría.
        const fila = filas.find((f) => f.asesor_id === asesorA)!;
        expect(fila.avance_promedio).toBe(await promedioEsperado(asesorA));
        const todas = await base.prisma.etapas_tramite.findMany({ where: { clientes: { asesor_id: asesorA } }, select: { avance_porcentaje: true } });
        expect(redondear(todas.reduce((s, f) => s + f.avance_porcentaje, 0) / todas.length, 1)).not.toBe(fila.avance_promedio);
      });
      it('clientes sin asesor: fila "Sin asesor" con asesor_id nulo, al final', async () => {
        const filas = (await reporte(tAdmin, '?periodo=mensual')).por_asesor!;
        const ultima = filas[filas.length - 1];
        expect([ultima.asesor_id, ultima.asesor]).toEqual([null, 'Sin asesor']);
        const previa = (await base.prisma.clientes.count({ where: { asesor_id: null } })) - 1; // sin el sembrado aquí
        expect(ultima.clientes).toBe(previa + 1);
        if (previa === 0) expect(ultima.avance_promedio).toBe(40);
      });
      it('no depende del periodo y no filtra pausados', async () => {
        const mensual = (await reporte(tAdmin, '?periodo=mensual')).por_asesor!;
        const semanal = (await reporte(tAdmin, '?periodo=semanal&fecha=2025-06-10')).por_asesor!;
        expect(semanal).toEqual(mensual);
        expect(mensual.find((f) => f.asesor_id === asesorA)!.clientes).toBe(await base.prisma.clientes.count({ where: { asesor_id: asesorA } }));
      });
    });

    describe('sin N+1', () => {
      it('el número de consultas no crece con los cambios del historial: 11 para el asesor y 12 para el administrador, y la trazabilidad es una sola', async () => {
        const consultas: string[] = [];
        const original = base.prisma.$queryRaw.bind(base.prisma);
        const espia = jest.spyOn(base.prisma, '$queryRaw').mockImplementation(((q: { strings: string[] }) => {
          consultas.push(q.strings.join('?'));
          return original(q as never);
        }) as never);
        try {
          const llamadas = async (token: string, consulta: string) => { consultas.length = 0; await reporte(token, consulta); return [...consultas]; };
          const pocoA = await llamadas(tA, '?periodo=semanal&fecha=2025-06-10'); // sin cambios
          const muchoA = await llamadas(tA, '?periodo=trimestral'); // 39 cambios
          const pocoS = await llamadas(tAdmin, '?periodo=semanal&fecha=2025-06-10');
          const muchoS = await llamadas(tAdmin, '?periodo=trimestral');
          expect([pocoA.length, muchoA.length, pocoS.length, muchoS.length]).toEqual([11, 11, 12, 12]);
          for (const q of [muchoA, muchoS]) {
            expect(q.filter((s) => s.includes('COUNT(*) OVER ()'))).toHaveLength(1);
            expect(q.filter((s) => s.includes('etapas_tramite_historial'))).toHaveLength(3); // totales y motivos del rechazo + trazabilidad
          }
          expect(muchoA.filter((s) => s.includes('AS promedio'))).toHaveLength(0);
          expect(muchoS.filter((s) => s.includes('AS promedio'))).toHaveLength(1);
        } finally {
          espia.mockRestore();
        }
      });
    });
  });

  // El PDF (/pdf en las dos rutas) imprime lo que devuelve el JSON del mismo usuario, con los mismos roles y la misma validación.
  describe('PDF', () => {
    const pdf = (consulta: string, token?: string) => {
      const r = request(base.app.getHttpServer()).get(`/api${RUTA}/pdf${consulta}`).buffer(true).parse(binario);
      return token ? r.set('Authorization', `Bearer ${token}`) : r;
    };
    it('sin token: 401; auxiliar administrativo y administrador financiero: 403', async () => {
      expect((await pdf('?periodo=mensual')).status).toBe(401);
      expect((await pdf('?periodo=mensual', tAux)).status).toBe(403);
      expect((await pdf('?periodo=mensual', tFin)).status).toBe(403);
    });
    it.each([
      ['sin periodo', ''],
      ['periodo inválido', '?periodo=anual'],
      ['formato de fecha inválido', '?periodo=mensual&fecha=15/11/2026'],
      ['fecha inexistente', '?periodo=mensual&fecha=2026-02-30'],
      ['parámetro desconocido', '?periodo=mensual&foo=1'],
    ])('400: %s', async (_caso, consulta) => {
      expect((await pdf(consulta, tA)).status).toBe(400);
    });
    it('asesor: PDF con el nombre de archivo, solo sus clientes, las cifras del JSON y sin avance por asesor', async () => {
      const res = await pdf('?periodo=mensual&fecha=2026-11-12', tA);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toBe('attachment; filename="Reporte-operativo-mensual-2026-11-01.pdf"');
      const bytes = res.body as Buffer;
      expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(res.headers['content-length']).toBe(String(bytes.length));
      const texto = normalizado(await textoDePdf(bytes));
      const datos = await reporte(tA, '?periodo=mensual&fecha=2026-11-12');
      expect(texto).toContain('Asesor: solo sus clientes');
      expect(texto).toContain('01/11/2026 al 30/11/2026');
      expect(texto).toContain('15/11/2026'); // generado el (Reloj fijo)
      expect(texto).toContain(`Trámites finalizados ${datos.finalizados.total}`);
      expect(texto).toContain(`Vencidos ${datos.vencimientos.vencidos}`);
      expect(texto).toContain(`Por vencer ${datos.vencimientos.por_vencer}`);
      expect(texto).toContain(`Clientes nuevos ${datos.clientes_nuevos.total}`);
      expect(texto).toContain(`Trazabilidad de etapas (${datos.trazabilidad.total})`);
      for (const f of datos.finalizados.lista) expect(texto).toContain(nombreDe(f.cliente.split('-').pop()!));
      expect(texto).toContain(nombreDe('f1'));
      expect(texto).toContain(nombreDe('v1'));
      for (const { sufijo } of idsB) expect(texto).not.toContain(nombreDe(sufijo));
      expect(texto).not.toContain('Avance promedio por asesor');
      expect(texto).not.toMatch(/undefined|null|NaN/);
    });
    it('administrador: PDF de supervisor con el avance por asesor; ve lo que el JSON le devuelve', async () => {
      const res = await pdf('?periodo=trimestral', tAdmin);
      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="Reporte-operativo-trimestral-2026-10-01.pdf"');
      const texto = normalizado(await textoDePdf(res.body as Buffer));
      const datos = await reporte(tAdmin, '?periodo=trimestral');
      expect(texto).toContain('Supervisor: todos los clientes');
      expect(texto).toContain('Avance promedio por asesor');
      expect(texto).toContain(`Trazabilidad de etapas (${datos.trazabilidad.total})`);
      expect(texto).toContain('01/10/2026 al 31/12/2026');
    });
    it('sin fecha usa la semana de hoy (Reloj fijo): del 09 al 15 de noviembre', async () => {
      const res = await pdf('?periodo=semanal', tA);
      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="Reporte-operativo-semanal-2026-11-09.pdf"');
      const texto = normalizado(await textoDePdf(res.body as Buffer));
      expect(texto).toContain('09/11/2026 al 15/11/2026');
      expect(texto).toContain(nombreDe('f2'));
    });
  });
});
