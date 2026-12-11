import { Prisma } from '../../generated/prisma/client';
import {
  scheduledPaymentBalance,
  type ScheduledPaymentBalanceInput,
} from '../pagos-programados/scheduled-payment-balance';

export type ResumenContratoRow = {
  pagos_programados?: ScheduledPaymentBalanceInput[];
  monto_total_pactado?: Prisma.Decimal | string | null;
  fecha_termino_estimada?: Date | null;
  plazo_indefinido?: boolean | null;
  fecha_contrato: Date;
  servicios: { codigo_folio: string | null };
  seguimiento_m10: { periodo_contrato: string | null } | null;
  seguimiento_m40: {
    fecha_inicio: Date | null;
    fecha_fin: Date | null;
    cantidad_meses: number | null;
  } | null;
};

type Termino = {
  tipo: 'definido' | 'indefinido' | 'no_aplica' | 'incompleto';
  fecha?: string;
  motivo?: string;
};

function civil(date: Date): Date {
  if (!Number.isFinite(date.getTime()))
    throw new RangeError('Fecha civil inválida');
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/** Calendar-month addition clamps the target day before subtracting one day. */
export function fechaMinimaTerminacion(start: Date, months: number): Date {
  if (!Number.isInteger(months) || months < 1 || months > 32767) {
    throw new RangeError('Período contractual inválido');
  }
  const date = civil(start);
  const first = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1),
  );
  const lastDay = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  first.setUTCDate(first.getUTCDate() - 1);
  if (first.getUTCFullYear() > 9999)
    throw new RangeError('Término fuera de rango');
  return first;
}

export function validarTerminoEstimado(
  start: Date,
  months: number | null,
  manual: Date,
): Date {
  const minimum =
    months === null ? civil(start) : fechaMinimaTerminacion(start, months);
  const end = civil(manual);
  if (end < minimum)
    throw new RangeError('Fecha manual anterior al mínimo contractual');
  return end;
}

export function terminoContractual(row: ResumenContratoRow): Termino {
  const code = row.servicios.codigo_folio;
  if (code === 'APD' || code === 'M40R') return { tipo: 'no_aplica' };
  if (code !== 'M10' && code !== 'M40')
    return { tipo: 'incompleto', motivo: 'MODALIDAD_NO_VERIFICABLE' };
  const m40 = row.seguimiento_m40;
  const period = row.seguimiento_m10?.periodo_contrato?.trim();
  const match = period?.match(/^([1-9]\d*)\s+mes(?:es)?$/i);
  const months =
    code === 'M40' ? m40?.cantidad_meses : match ? Number(match[1]) : null;
  const legacyIndefinite =
    code === 'M10' && period?.toLowerCase() === 'indefinido';
  if (
    (row.plazo_indefinido === true && months != null) ||
    (row.plazo_indefinido === false && legacyIndefinite)
  ) {
    return { tipo: 'incompleto', motivo: 'PLAZO_CONTRADICTORIO' };
  }
  const indefinite = row.plazo_indefinido === true || legacyIndefinite;
  if (!indefinite && months == null)
    return { tipo: 'incompleto', motivo: 'PERIODO_NO_VERIFICABLE' };
  try {
    const start =
      code === 'M40'
        ? (m40?.fecha_inicio ?? row.fecha_contrato)
        : row.fecha_contrato;
    // Explicit contractual date wins. The old M40 date is a fallback only when
    // the term can be checked against an actual start and finite period.
    const manual =
      row.fecha_termino_estimada ?? (!indefinite ? m40?.fecha_fin : null);
    if (indefinite && !manual) return { tipo: 'indefinido' };
    const end = manual
      ? validarTerminoEstimado(start, indefinite ? null : months!, manual)
      : fechaMinimaTerminacion(start, months!);
    return { tipo: 'definido', fecha: end.toISOString().slice(0, 10) };
  } catch {
    return {
      tipo: 'incompleto',
      motivo: 'CONDICIONES_O_FECHA_MANUAL_INVALIDAS',
    };
  }
}

function resumirSaldoProgramado(rows: ResumenContratoRow[]) {
  let total = new Prisma.Decimal(0);
  const motivos = { IMPORTE_NO_DEFINIDO: 0, IMPORTE_INVALIDO: 0, SOBREPAGO: 0 };
  let obligaciones = 0;
  let evaluables = 0;
  let conSaldo = 0;
  let canceladas = 0;
  let noEvaluables = 0;
  let sinProgramacion = 0;
  for (const row of rows) {
    const programaciones = row.pagos_programados ?? [];
    if (programaciones.length === 0) sinProgramacion++;
    for (const obligacion of programaciones) {
      obligaciones++;
      const { saldo_pendiente_confirmado: saldo, motivo_saldo_no_disponible: motivo } =
        scheduledPaymentBalance(obligacion);
      if (motivo === 'CANCELADO') {
        canceladas++;
        continue;
      }
      if (saldo === null) {
        noEvaluables++;
        if (motivo !== null) motivos[motivo]++;
        continue;
      }
      evaluables++;
      const importe = new Prisma.Decimal(saldo);
      if (importe.gt(0)) {
        conSaldo++;
        total = total.plus(importe);
      }
    }
  }
  return {
    total_calculado: total.toFixed(2),
    moneda: 'MXN',
    obligaciones_programadas: obligaciones,
    obligaciones_evaluables: evaluables,
    obligaciones_con_saldo: conSaldo,
    obligaciones_canceladas: canceladas,
    obligaciones_no_evaluables: noEvaluables,
    contratos_sin_programacion: sinProgramacion,
    motivos_no_evaluables: motivos,
    completo: noEvaluables === 0,
  };
}

export function ventanaPorFinalizar(now: Date) {
  const today = civil(new Date(now.getTime() - 5 * 60 * 60 * 1000));
  const limit = new Date(today);
  limit.setUTCDate(limit.getUTCDate() + 30);
  return { today, limit };
}

export function terminoEnVentana(
  term: Termino,
  { today, limit }: ReturnType<typeof ventanaPorFinalizar>,
): boolean {
  if (term.tipo !== 'definido' || !term.fecha) return false;
  const end = new Date(term.fecha);
  return end >= today && end <= limit;
}

export function calcularResumenContratos(
  rows: ResumenContratoRow[],
  now = new Date(),
) {
  const window = ventanaPorFinalizar(now);
  const ending = {
    cantidad: 0,
    contratos_evaluables: 0,
    contratos_sin_fecha_verificable: 0,
    indefinidos_sin_termino: 0,
    no_aplica: 0,
    completo: true,
    motivos_no_verificables: {} as Record<string, number>,
  };
  for (const row of rows) {
    const term = terminoContractual(row);
    if (term.tipo === 'definido') {
      ending.contratos_evaluables++;
      if (terminoEnVentana(term, window)) ending.cantidad++;
    } else if (term.tipo === 'indefinido') ending.indefinidos_sin_termino++;
    else if (term.tipo === 'no_aplica') ending.no_aplica++;
    else {
      ending.contratos_sin_fecha_verificable++;
      const reason = term.motivo!;
      ending.motivos_no_verificables[reason] =
        (ending.motivos_no_verificables[reason] ?? 0) + 1;
    }
  }
  ending.completo = ending.contratos_sin_fecha_verificable === 0;
  let total = new Prisma.Decimal(0);
  let priced = 0;
  for (const row of rows) {
    if (row.monto_total_pactado == null) continue;
    try {
      const price = new Prisma.Decimal(row.monto_total_pactado);
      if (!price.isFinite() || price.isNegative() || price.decimalPlaces() > 2)
        continue;
      total = total.plus(price);
      priced++;
    } catch {
      /* Invalid historical prices remain unevaluable. */
    }
  }
  return {
    fecha_corte: window.today.toISOString().slice(0, 10),
    contratos_activos_evaluados: rows.length,
    por_finalizar: ending,
    saldo_por_cobrar_programado: resumirSaldoProgramado(rows),
    valor_contratado: {
      total_calculado: total.toFixed(2),
      moneda: 'MXN',
      contratos_evaluables: priced,
      contratos_sin_importe_pactado: rows.length - priced,
      completo: priced === rows.length,
      motivo: priced < rows.length ? 'CONTRATOS_SIN_PRECIO_REGISTRADO' : null,
    },
  };
}

export type ContratosResumen = ReturnType<typeof calcularResumenContratos>;
