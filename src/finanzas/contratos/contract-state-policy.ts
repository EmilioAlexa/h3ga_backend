import { scheduledPaymentBalance, ScheduledPaymentBalanceInput } from '../pagos-programados/scheduled-payment-balance';
import { operationalScheduledState } from '../pagos-programados/scheduled-payment-status';

export type StateFinancialSnapshot = {
  obligaciones: (ScheduledPaymentBalanceInput & { fecha_vencimiento: Date | null })[];
  pagos: { estados_pago: { nombre: string } | null }[];
  comisiones?: number;
  cortes?: number;
  dispersiones?: number;
};

/** Only reads existing balances; an administrative state never settles a debt. */
export function contractStateFinancialPolicy(snapshot: StateFinancialSnapshot) {
  const counts = { pendientes: 0, vencidas: 0, cubiertas: 0, canceladas: 0,
    no_verificables: 0, pagos_en_revision: 0, pagos_validados: 0,
    comisiones: snapshot.comisiones ?? 0, cortes: snapshot.cortes ?? 0, dispersiones: snapshot.dispersiones ?? 0 };
  for (const obligation of snapshot.obligaciones) {
    const balance = scheduledPaymentBalance(obligation);
    const state = operationalScheduledState(obligation.estados_pago_programado?.nombre ?? null,
      obligation.fecha_vencimiento, balance);
    if (state === 'Cancelado') {
      counts.canceladas++;
      // A cancellation with payments is incompatible with the existing cancellation rules.
      if (obligation.pagos.length) counts.no_verificables++;
    } else if (balance.saldo_pendiente_confirmado === null || state === null) {
      counts.no_verificables++;
    } else if (state === 'Cubierto') counts.cubiertas++;
    else if (state === 'Vencido') counts.vencidas++;
    else counts.pendientes++;
  }
  for (const payment of snapshot.pagos) {
    const state = payment.estados_pago?.nombre;
    if (state === 'Validado') counts.pagos_validados++;
    else if (state !== 'Rechazado' && state !== 'Cancelado') counts.pagos_en_revision++;
  }
  const allowed = counts.pendientes === 0 && counts.vencidas === 0 &&
    counts.no_verificables === 0 && counts.pagos_en_revision === 0;
  return { permitido: allowed, dependencias: counts };
}
