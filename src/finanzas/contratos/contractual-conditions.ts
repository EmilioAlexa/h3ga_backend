import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  fechaMinimaTerminacion,
  validarTerminoEstimado,
} from './contratos-resumen';

export type ContractualInput = {
  monto_total_pactado?: string;
  fecha_termino_estimada?: string;
  plazo_indefinido?: boolean;
  periodo_contrato?: string;
  fecha_contrato: Date;
  fecha_fin?: Date;
};
export type ContractualFields = {
  monto_total_pactado: Prisma.Decimal | null;
  fecha_termino_estimada: Date | null;
  plazo_indefinido: boolean | null;
};
export function contractualConditions(
  dto: ContractualInput,
  code: string,
): ContractualFields {
  if (
    dto.monto_total_pactado !== undefined &&
    (typeof dto.monto_total_pactado !== 'string' ||
      !/^\d{1,16}(?:\.\d{1,2})?$/.test(dto.monto_total_pactado))
  ) {
    throw new BadRequestException(
      'Monto total pactado: decimal MXN no negativo, hasta dos decimales',
    );
  }
  const amount = dto.monto_total_pactado === undefined
    ? null
    : new Prisma.Decimal(dto.monto_total_pactado);
  if (
    dto.plazo_indefinido !== undefined &&
    typeof dto.plazo_indefinido !== 'boolean'
  )
    throw new BadRequestException('Plazo indefinido invalido');
  const fields: ContractualFields = {
    monto_total_pactado: amount,
    fecha_termino_estimada: null,
    plazo_indefinido: null,
  };
  if (['APD', 'M40R'].includes(code)) {
    if (
      dto.fecha_termino_estimada !== undefined ||
      dto.plazo_indefinido !== undefined
    )
      throw new BadRequestException(
        'Terminacion contractual no aplica a esta modalidad',
      );
    return fields;
  }
  const period = dto.periodo_contrato?.trim();
  const explicitIndefinite = period === 'Indefinido';
  const match = period?.match(/^([1-9]\d*)\s+mes(?:es)?$/i);
  const months = match ? Number(match[1]) : null;
  if (period && !explicitIndefinite && (!months || months > 32767))
    throw new BadRequestException('Periodo contractual invalido');
  if (
    (dto.plazo_indefinido === true && months !== null) ||
    (dto.plazo_indefinido === false && explicitIndefinite)
  )
    throw new BadRequestException('Meses e indefinido son contradictorios');
  const indefinite = dto.plazo_indefinido ?? explicitIndefinite;
  if (!indefinite && months === null) {
    // Missing conditions remain unknown; this is not an indefinite agreement.
    if (
      dto.plazo_indefinido === false ||
      dto.fecha_termino_estimada !== undefined ||
      dto.fecha_fin
    )
      throw new BadRequestException('Falta un periodo contractual verificable');
    return fields;
  }
  fields.plazo_indefinido = indefinite;
  try {
    let manual: Date | null = null;
    if (dto.fecha_termino_estimada !== undefined) {
      if (
        typeof dto.fecha_termino_estimada !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dto.fecha_termino_estimada)
      )
        throw new Error();
      manual = new Date(dto.fecha_termino_estimada + 'T00:00:00Z');
      if (
        !Number.isFinite(manual.getTime()) ||
        manual.toISOString().slice(0, 10) !== dto.fecha_termino_estimada
      )
        throw new Error();
    } else if (code === 'M40' && dto.fecha_fin) manual = dto.fecha_fin;
    fields.fecha_termino_estimada = manual
      ? validarTerminoEstimado(
          dto.fecha_contrato,
          indefinite ? null : months!,
          manual,
        )
      : indefinite
        ? null
        : fechaMinimaTerminacion(dto.fecha_contrato, months!);
  } catch {
    throw new BadRequestException(
      'Fecha estimada invalida o anterior al minimo contractual',
    );
  }
  return fields;
}

const missing: ContractualFields = {
  monto_total_pactado: null,
  fecha_termino_estimada: null,
  plazo_indefinido: null,
};
type SqlClient = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;
/** Batched compatibility bridge: the generated client is deliberately not
 * regenerated while an unrelated schema discrepancy blocks migration. */
export class ContractualConditionsStore {
  private ready?: Promise<boolean>;
  constructor(private readonly db: SqlClient) {}
  available() {
    return (this.ready ??= this.check());
  }
  private async check() {
    const rows = await this.db.$queryRaw<Array<{ ready: boolean }>>`
      SELECT ((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='contratos'
        AND column_name IN ('monto_total_pactado','fecha_termino_estimada','plazo_indefinido'))=3
        AND EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.contratos'::regclass
          AND conname='ck_contratos_monto_total_pactado_no_negativo')) AS ready`;
    return rows[0]?.ready === true;
  }
  async requireReady() {
    if (!(await this.available()))
      throw new ServiceUnavailableException(
        'Condiciones contractuales pendientes de migracion verificada en Test',
      );
  }
  async attach<T extends { id: string }>(rows: T[], db: SqlClient = this.db) {
    if (!rows.length) return rows.map((row) => ({ ...row, ...missing }));
    if (!(await this.available()))
      return rows.map((row) => ({ ...row, ...missing }));
    const ids = Prisma.join(rows.map((row) => Prisma.sql`${row.id}::uuid`));
    const values = await db.$queryRaw<
      Array<ContractualFields & { id: string }>
    >(Prisma.sql`
      SELECT id,monto_total_pactado,fecha_termino_estimada,plazo_indefinido FROM public.contratos WHERE id IN (${ids})`);
    const byId = new Map(values.map((value) => [value.id, value]));
    return rows.map((row) => ({ ...row, ...missing, ...byId.get(row.id) }));
  }
  async persist(db: SqlClient, id: string, fields: ContractualFields) {
    const affected = await db.$executeRaw`UPDATE public.contratos SET
      monto_total_pactado=${fields.monto_total_pactado?.toFixed(2) ?? null}::numeric,
      fecha_termino_estimada=${fields.fecha_termino_estimada}::date,
      plazo_indefinido=${fields.plazo_indefinido}::boolean WHERE id=${id}::uuid`;
    if (affected !== 1)
      throw new ServiceUnavailableException(
        'No se guardaron las condiciones contractuales',
      );
  }
}
