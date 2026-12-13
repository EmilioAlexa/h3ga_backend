import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { contractualConditions } from './contractual-conditions';
import { fechaMinimaTerminacion } from './contratos-resumen';
import { CorrectCondicionesContratoDto } from './dto/correct-condiciones-contrato.dto';

export const correctionFields = [
  'fecha_contrato',
  'salario_diario',
  'monto_mensual',
  'periodo_contrato',
  'plazo_indefinido',
  'fecha_termino_estimada',
  'tipo_venta_id',
] as const;
export type ConditionValues = Record<
  (typeof correctionFields)[number],
  string | number | boolean | null
>;
export function canonicalHash(value: unknown): string {
  const sort = (v: any): any =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sort(v[k])]),
          )
        : v;
  return createHash('sha256')
    .update(JSON.stringify(sort(value)))
    .digest('hex');
}
export function fieldsForModality(code: string) {
  return [
    'fecha_contrato',
    ...(['M40', 'M40R'].includes(code) ? ['salario_diario'] : []),
    ...(['M10', 'M40'].includes(code)
      ? [
          'monto_mensual',
          'periodo_contrato',
          'plazo_indefinido',
          'fecha_termino_estimada',
        ]
      : []),
    ...(code === 'APD' ? ['tipo_venta_id'] : []),
  ];
}
export function planCorrection(
  current: ConditionValues,
  dto: CorrectCondicionesContratoDto,
  code: string,
) {
  const allowed = fieldsForModality(code);
  const next = { ...current };
  for (const field of correctionFields) {
    if (dto[field] === undefined) continue;
    if (dto[field] === null || !allowed.includes(field))
      throw new BadRequestException(
        'Campo incompatible con la modalidad o valor nulo no permitido',
      );
    next[field] = dto[field]!;
  }
  if (typeof next.periodo_contrato === 'string')
    next.periodo_contrato = next.periodo_contrato.trim();
  for (const key of ['salario_diario', 'monto_mensual'] as const)
    if (typeof next[key] === 'string') {
      const digits = key === 'salario_diario' ? 8 : 10;
      if (
        !new RegExp('^\\d{1,' + digits + '}(?:\\.\\d{1,2})?$').test(
          next[key] as string,
        )
      )
        throw new BadRequestException('Importe fuera de rango');
      const [integer, decimal = ''] = String(next[key]).split('.');
      next[key] =
        integer.replace(/^0+(?=\d)/, '') + '.' + decimal.padEnd(2, '0');
    }
  const dateChanged = [
    'fecha_contrato',
    'periodo_contrato',
    'plazo_indefinido',
    'fecha_termino_estimada',
  ].some((k) => Object.prototype.hasOwnProperty.call(dto, k));
  if (['M10', 'M40'].includes(code) && dateChanged) {
    if (
      dto.periodo_contrato !== undefined &&
      dto.plazo_indefinido === undefined
    )
      next.plazo_indefinido = dto.periodo_contrato === 'Indefinido';
    if (dto.plazo_indefinido === true && dto.periodo_contrato === undefined)
      next.periodo_contrato = 'Indefinido';
    const start = new Date(String(next.fecha_contrato) + 'T00:00:00Z');
    const period = next.periodo_contrato as string | null;
    let manual = dto.fecha_termino_estimada;
    // An indefinite agreement may already have an explicitly approved manual end.
    // Changing its start must not silently erase that persisted condition.
    if (
      manual === undefined &&
      next.plazo_indefinido === true &&
      (current.plazo_indefinido === true ||
        current.periodo_contrato === 'Indefinido') &&
      current.fecha_termino_estimada
    )
      manual = String(current.fecha_termino_estimada);
    if (
      manual === undefined &&
      current.fecha_termino_estimada &&
      next.plazo_indefinido !== true
    ) {
      const oldMatch = String(current.periodo_contrato ?? '').match(
        /^([1-9]\d*)\s+mes(?:es)?$/i,
      );
      const newMatch = String(period ?? '').match(/^([1-9]\d*)\s+mes(?:es)?$/i);
      if (oldMatch && newMatch) {
        const oldMinimum = fechaMinimaTerminacion(
          new Date(String(current.fecha_contrato) + 'T00:00:00Z'),
          Number(oldMatch[1]),
        )
          .toISOString()
          .slice(0, 10);
        const newMinimum = fechaMinimaTerminacion(start, Number(newMatch[1]))
          .toISOString()
          .slice(0, 10);
        if (
          String(current.fecha_termino_estimada) > oldMinimum &&
          String(current.fecha_termino_estimada) >= newMinimum
        )
          manual = String(current.fecha_termino_estimada);
      }
    }
    const result = contractualConditions(
      {
        fecha_contrato: start,
        periodo_contrato: period ?? undefined,
        ...(typeof next.plazo_indefinido === 'boolean'
          ? { plazo_indefinido: next.plazo_indefinido }
          : {}),
        ...(manual ? { fecha_termino_estimada: manual } : {}),
      },
      code,
    );
    next.fecha_termino_estimada =
      result.fecha_termino_estimada?.toISOString().slice(0, 10) ?? null;
    next.plazo_indefinido = result.plazo_indefinido;
  }
  const changes = Object.fromEntries(
    correctionFields
      .filter((k) => next[k] !== current[k])
      .map((k) => [k, { anterior: current[k], nuevo: next[k] }]),
  );
  if (!Object.keys(changes).length)
    throw new BadRequestException('No hay condiciones modificadas');
  return { next, changes };
}
