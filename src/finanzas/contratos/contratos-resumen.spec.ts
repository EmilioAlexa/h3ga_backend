import {
  calcularResumenContratos,
  fechaMinimaTerminacion,
  terminoContractual,
  validarTerminoEstimado,
} from './contratos-resumen';
import type { ResumenContratoRow } from './contratos-resumen';

const date = (s: string) => new Date(s);
const row = (code = 'M10', period = '12 meses'): ResumenContratoRow => ({
  fecha_contrato: date('2026-01-15'),
  servicios: { codigo_folio: code },
  seguimiento_m10: code === 'M10' ? { periodo_contrato: period } : null,
  seguimiento_m40:
    code === 'M40'
      ? { fecha_inicio: null, fecha_fin: null, cantidad_meses: 12 }
      : null,
});

describe('Contract termination calendar and coverage', () => {
  it.each([
    ['2027-01-15', 12, '2028-01-14'],
    ['2027-01-31', 1, '2027-02-27'],
    ['2028-01-31', 1, '2028-02-28'],
    ['2028-02-29', 12, '2029-02-27'],
    ['2026-08-31', 6, '2027-02-27'],
    ['2026-12-15', 6, '2027-06-14'],
    ['2026-11-30', 3, '2027-02-27'],
    ['2027-03-01', 1, '2027-03-31'],
  ])('adds calendar months %s + %s - 1 day = %s', (start, months, expected) => {
    expect(
      fechaMinimaTerminacion(date(start), months).toISOString().slice(0, 10),
    ).toBe(expected);
  });
  it.each([0, -1, 1.5, 32768])(
    'rejects an invalid month count %s',
    (months) => {
      expect(() =>
        fechaMinimaTerminacion(date('2027-01-15'), months),
      ).toThrow();
    },
  );
  it('rejects a manual term earlier than the minimum; accepts equality and extensions', () => {
    expect(() =>
      validarTerminoEstimado(date('2027-01-15'), 12, date('2028-01-13')),
    ).toThrow('anterior');
    expect(
      validarTerminoEstimado(date('2027-01-15'), 12, date('2028-01-14')),
    ).toEqual(date('2028-01-14'));
    expect(
      validarTerminoEstimado(date('2027-01-15'), 12, date('2028-02-14')),
    ).toEqual(date('2028-02-14'));
    expect(
      validarTerminoEstimado(date('2027-01-15'), null, date('2027-01-15')),
    ).toEqual(date('2027-01-15'));
  });
  it('M10 uses contract start and an explicit period, not procedure or payment dates', () => {
    expect(terminoContractual(row())).toEqual({
      tipo: 'definido',
      fecha: '2027-01-14',
    });
    expect(terminoContractual(row('M10', 'Indefinido'))).toEqual({
      tipo: 'indefinido',
    });
    expect(terminoContractual(row('M10', ''))).toMatchObject({
      tipo: 'incompleto',
    });
    expect(terminoContractual(row('M10', '12 pagos'))).toMatchObject({
      tipo: 'incompleto',
    });
  });
  it('M40 uses explicit start and manual extension, and flags invalid historical dates', () => {
    const r = row('M40');
    r.seguimiento_m40!.fecha_inicio = date('2027-01-15');
    expect(terminoContractual(r)).toMatchObject({ fecha: '2028-01-14' });
    r.seguimiento_m40!.fecha_fin = date('2028-02-14');
    expect(terminoContractual(r)).toMatchObject({ fecha: '2028-02-14' });
    r.seguimiento_m40!.fecha_fin = date('2028-01-13');
    expect(terminoContractual(r)).toMatchObject({ tipo: 'incompleto' });
    r.seguimiento_m40!.cantidad_meses = null;
    expect(terminoContractual(r)).toMatchObject({
      tipo: 'incompleto',
      motivo: 'PERIODO_NO_VERIFICABLE',
    });
  });
  it('excludes APD, distinguishes explicit indefinite terms, and reports M40R coverage', () => {
    const summary = calcularResumenContratos(
      [row('APD'), row('M10', 'Indefinido'), row('M40R')],
      date('2026-12-07T15:00:00Z'),
    );
    expect(summary.por_finalizar).toMatchObject({
      cantidad: 0,
      no_aplica: 2,
      indefinidos_sin_termino: 1,
      contratos_sin_fecha_verificable: 0,
      completo: true,
    });
    expect(summary.por_finalizar.motivos_no_verificables).toEqual({});
  });
  it('reconciles all categories and includes today and day 30 only', () => {
    const rows = ['2026-12-07', '2027-01-06', '2026-12-06', '2027-01-07'].map(
      (end) => {
        const r = row('M40');
        r.fecha_contrato = date('2025-01-01');
        r.seguimiento_m40!.fecha_fin = date(end);
        return r;
      },
    );
    const summary = calcularResumenContratos(
      [...rows, row('APD'), row('M10', 'Indefinido')],
      date('2026-12-07T15:00:00Z'),
    );
    expect(summary.por_finalizar).toMatchObject({
      cantidad: 2,
      contratos_evaluables: 4,
      no_aplica: 1,
      indefinidos_sin_termino: 1,
      completo: true,
    });
    expect(summary.contratos_activos_evaluados).toBe(6);
  });
  it('uses Cancun midnight independently of UTC date', () => {
    const r = row('M40');
    r.fecha_contrato = date('2025-01-01');
    r.seguimiento_m40!.fecha_fin = date('2026-12-07');
    expect(
      calcularResumenContratos([r], date('2026-12-08T04:59:59Z')).por_finalizar
        .cantidad,
    ).toBe(1);
    expect(
      calcularResumenContratos([r], date('2026-12-08T05:00:00Z')).por_finalizar
        .cantidad,
    ).toBe(0);
  });
  it.each(['APD', 'M10', 'M40', 'M40R'])(
    '%s price is not inferred from a field with another meaning',
    (code) => {
      expect(
        calcularResumenContratos([row(code)]).valor_contratado,
      ).toMatchObject({
        total_calculado: '0.00',
        contratos_evaluables: 0,
        contratos_sin_importe_pactado: 1,
        completo: false,
        moneda: 'MXN',
      });
    },
  );
  it('empty active set has complete exact zero amounts and counts', () => {
    const result = calcularResumenContratos([]);
    expect(result.por_finalizar.completo).toBe(true);
    expect(result.valor_contratado).toMatchObject({
      total_calculado: '0.00',
      contratos_evaluables: 0,
      contratos_sin_importe_pactado: 0,
      completo: true,
    });
  });
});

describe('Saldo por cobrar programado', () => {
  const obligation = (monto_esperado: string | null, state = 'Pendiente',
    payments: [string, string][] = []) => ({
    monto_esperado,
    estados_pago_programado: { nombre: state },
    pagos: payments.map(([monto, nombre]) => ({ monto, estados_pago: { nombre } })),
  });

  it('adds positive balances per obligation, including overdue and legitimate repetitions', () => {
    const repeated = obligation('10.05');
    const summary = calcularResumenContratos([
      { ...row('APD'), pagos_programados: [
        repeated, repeated,
        obligation('50.00', 'Vencido', [
          ['10.20', 'Validado'], ['15.30', 'Validado'],
          ['50.00', 'Pendiente de revision financiera'], ['25.00', 'Rechazado'],
        ]),
        obligation('9.20', 'Cubierto', [['9.20', 'Validado']]),
        obligation(null, 'Cancelado'),
      ] },
      row('M40R'),
    ]).saldo_por_cobrar_programado;
    expect(summary).toMatchObject({
      total_calculado: '44.60', moneda: 'MXN', completo: true,
      obligaciones_programadas: 5, obligaciones_evaluables: 4,
      obligaciones_con_saldo: 3, contratos_sin_programacion: 1,
      obligaciones_canceladas: 1, obligaciones_no_evaluables: 0,
    });
  });

  it('reports missing, invalid and overpaid obligations without treating a partial sum as complete', () => {
    const summary = calcularResumenContratos([{ ...row(), pagos_programados: [
      obligation('7.01'), obligation(null), obligation('-1.00'),
      obligation('1.01', 'Pendiente', [['2.01', 'Validado']]),
    ] }]).saldo_por_cobrar_programado;
    expect(summary).toMatchObject({
      total_calculado: '7.01', completo: false, obligaciones_no_evaluables: 3,
      motivos_no_evaluables: { IMPORTE_NO_DEFINIDO: 1, IMPORTE_INVALIDO: 1, SOBREPAGO: 1 },
    });
  });

  it('an empty universe measures zero programmed balance without inventing obligations', () => {
    expect(calcularResumenContratos([row()]).saldo_por_cobrar_programado)
      .toMatchObject({
        total_calculado: '0.00', obligaciones_programadas: 0,
        contratos_sin_programacion: 1, completo: true,
      });
  });
});
