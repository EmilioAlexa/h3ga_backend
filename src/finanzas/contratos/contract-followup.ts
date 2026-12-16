import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ContractCorrectionAudit } from './contract-correction-audit';
import { canonicalHash } from './contract-correction-plan';
import { ContractualConditionsStore } from './contractual-conditions';
import {
  fechaMinimaTerminacion,
  validarTerminoEstimado,
} from './contratos-resumen';
import { UpdateSeguimientoContratoDto } from './dto/update-seguimiento-contrato.dto';

export type ContractActor = {
  id: string;
  activo: boolean;
  roles: { nombre: string };
};
type Db = Prisma.TransactionClient | PrismaService;
type Value = string | number | null;
const apdDates = [
  'fecha_alta',
  'fecha_baja',
  'fecha_reingreso',
  'fecha_alta_reingreso',
  'fecha_baja_reingreso',
  'fecha_solicitud_recursos',
  'fecha_reflejo_recursos',
  'fecha_cobro_cliente',
];
export const followupTables: Record<string, string> = {
  APD: 'seguimiento_apd',
  M10: 'seguimiento_m10',
  M40: 'seguimiento_m40',
  M40R: 'seguimiento_m40_retroactiva',
};
export const followupMutable: Record<string, string[]> = {
  APD: [
    'proveedor_id',
    'modalidad_apd_id',
    ...apdDates,
    'porcentaje_cobro',
    'monto_cobro_esperado',
    'observaciones',
  ],
  M10: [
    'fecha_inicio_tramite',
    'fecha_tramite_pago',
    'monto_pago_inscripcion',
    'observaciones',
  ],
  M40: ['fecha_inicio', 'fecha_fin', 'observaciones'],
  M40R: [
    'fecha_solicitud',
    'fecha_inicio_retroactivo',
    'fecha_fin_retroactivo',
    'meses_retroactivos',
    'monto_estimado',
    'monto_confirmado',
    'observaciones',
  ],
};
const fields: Record<string, string[]> = {
  APD: ['tipo_venta_id', 'monto_recurso_cliente', ...followupMutable.APD],
  M10: ['monto_mensual', 'periodo_contrato', ...followupMutable.M10],
  M40: [
    'salario_diario',
    'monto_mensual',
    'cantidad_meses',
    ...followupMutable.M40,
  ],
  M40R: ['salario_diario', ...followupMutable.M40R],
};
export function requireContractRole(user: ContractActor, write = false) {
  if (
    !user?.activo ||
    !(
      write
        ? ['administrador', 'administrador financiero']
        : ['administrador', 'administrador financiero', 'asesor']
    ).includes(user.roles?.nombre)
  )
    throw new ForbiddenException(
      write
        ? 'Solo administración puede actualizar el seguimiento.'
        : 'No tienes acceso al seguimiento.',
    );
}
function scalar(value: unknown): Value {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Prisma.Decimal.isDecimal(value))
    return (value as Prisma.Decimal).toFixed(2);
  return value as string | number;
}
export function followupConflict(error: unknown): never {
  const e = error as any;
  if (
    ['P2034', 'P2028', '40P01', '40001', '55P03', 'P2002'].includes(e.code) ||
    ['40P01', '40001', '55P03'].includes(e.meta?.code)
  )
    throw new ConflictException(
      'Otra operación modificó el registro. Revisa los valores actuales y vuelve a intentar.',
    );
  throw error;
}
export class ContractFollowup {
  constructor(private readonly db: PrismaService) {}
  private async read(db: Db, id: string, user: ContractActor) {
    const row = await db.contratos.findFirst({
      where: {
        id,
        ...(user.roles.nombre === 'asesor' ? { asesor_id: user.id } : {}),
      },
      select: {
        id: true,
        folio: true,
        fecha_contrato: true,
        estado_contrato_id: true,
        servicios: { select: { codigo_folio: true } },
        seguimiento_apd: {
          include: {
            proveedores: true,
            modalidades_apd: true,
            tipos_venta: true,
          },
        },
        seguimiento_m10: true,
        seguimiento_m40: true,
        seguimiento_m40_retroactiva: true,
      },
    });
    if (!row) throw new NotFoundException('Contrato no encontrado');
    const code = row.servicios.codigo_folio ?? '';
    if (!followupTables[code])
      throw new BadRequestException(
        'El servicio no tiene un seguimiento contractual definido.',
      );
    const contract = (
      await new ContractualConditionsStore(db).attach([row], db)
    )[0];
    const data = (row as any)[followupTables[code]];
    const values: Record<string, Value> = Object.fromEntries(
      fields[code].map((k) => [k, scalar(data?.[k])]),
    );
    const conditions = {
      fecha_contrato: scalar(row.fecha_contrato),
      fecha_termino_estimada: scalar(contract.fecha_termino_estimada),
      plazo_indefinido: contract.plazo_indefinido,
      monto_mensual: scalar(
        row.seguimiento_m10?.monto_mensual ??
          row.seguimiento_m40?.monto_mensual,
      ),
      salario_diario: scalar(
        row.seguimiento_m40?.salario_diario ??
          row.seguimiento_m40_retroactiva?.salario_diario,
      ),
      periodo_contrato: row.seguimiento_m10?.periodo_contrato ?? null,
      cantidad_meses: row.seguimiento_m40?.cantidad_meses ?? null,
    };
    return {
      contract,
      code,
      data,
      values,
      conditions,
      version: canonicalHash({
        code,
        state: row.estado_contrato_id,
        values,
        conditions,
      }),
    };
  }
  async get(id: string, user: ContractActor) {
    requireContractRole(user);
    const ctx = await this.read(this.db, id, user);
    const administrative = user.roles.nombre !== 'asesor';
    const audit = administrative
      ? await new ContractCorrectionAudit(this.db).available()
      : false;
    const providers =
      ctx.code === 'APD' && administrative
        ? await this.db.proveedores.findMany({
            where: { activo: true },
            select: { id: true, nombre: true, descripcion: true, activo: true },
            orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
          })
        : [];
    const current = ctx.data?.proveedores;
    if (current && !providers.some((p) => p.id === current.id))
      providers.push(current);
    const modalities =
      ctx.code === 'APD' && administrative
        ? await this.db.modalidades_apd.findMany({
            where: { activo: true },
            select: { id: true, nombre: true, descripcion: true, activo: true },
            orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
          })
        : [];
    const assignedModality = ctx.data?.modalidades_apd;
    if (
      assignedModality &&
      !modalities.some((m) => m.id === assignedModality.id)
    )
      modalities.push(assignedModality);
    // One row per actual obligation. No sum, deduplication or reconciliation.
    const resources =
      ctx.code === 'APD'
        ? await this.db.pagos_programados.findMany({
            where: { contrato_id: id },
            select: {
              id: true,
              numero_pago: true,
              monto_recibido_beneficiario_apd: true,
            },
            orderBy: [{ numero_pago: 'asc' }, { id: 'asc' }],
          })
        : [];
    return {
      contrato_id: id,
      folio: ctx.contract.folio,
      modalidad: ctx.code,
      registrado: !!ctx.data,
      version: ctx.version,
      valores: ctx.values,
      condiciones: ctx.conditions,
      campos_editables:
        administrative && audit ? followupMutable[ctx.code] : [],
      motivo_bloqueo: !administrative
        ? 'El seguimiento es de consulta para tu perfil.'
        : !audit
          ? 'Las actualizaciones de seguimiento aún no están habilitadas.'
          : null,
      proveedor_actual: current ?? null,
      modalidad_apd_actual: ctx.data?.modalidades_apd ?? null,
      tipo_venta_actual: ctx.data?.tipos_venta ?? null,
      proveedores: providers,
      modalidades_apd: modalities,
      recursos_por_programacion: resources.map((r) => ({
        programacion_id: r.id,
        numero_pago: r.numero_pago,
        monto_recibido_beneficiario_apd: scalar(
          r.monto_recibido_beneficiario_apd,
        ),
      })),
      bloqueos:
        ctx.code === 'APD'
          ? {
              monto_recurso_cliente:
                'Cantidad recibida por el beneficiario registrada por contrato. Los importes por cobro se capturan en Programaciones; no se duplican aquí.',
            }
          : {},
    };
  }
  private validate(
    ctx: Awaited<ReturnType<ContractFollowup['read']>>,
    next: Record<string, Value>,
    changed: string[],
  ) {
    if (
      ctx.code === 'M40' &&
      changed.some((k) => ['fecha_inicio', 'fecha_fin'].includes(k))
    ) {
      const start = new Date(
        String(next.fecha_inicio ?? ctx.conditions.fecha_contrato) +
          'T00:00:00Z',
      );
      const months =
        ctx.conditions.plazo_indefinido === true
          ? null
          : ctx.conditions.cantidad_meses;
      if (months !== null && (!Number.isInteger(months) || months <= 0))
        throw new ConflictException(
          'El período contractual no es verificable; corrígelo antes de cambiar sus fechas.',
        );
      try {
        if (next.fecha_fin !== null)
          validarTerminoEstimado(
            start,
            months,
            new Date(String(next.fecha_fin) + 'T00:00:00Z'),
          );
        if (ctx.conditions.fecha_termino_estimada !== null)
          validarTerminoEstimado(
            start,
            months,
            new Date(
              String(ctx.conditions.fecha_termino_estimada) + 'T00:00:00Z',
            ),
          );
        else if (months !== null) fechaMinimaTerminacion(start, months);
      } catch {
        throw new BadRequestException(
          'Las fechas del seguimiento no son compatibles con el inicio y el período contractual.',
        );
      }
    }
    if (
      ctx.code === 'M40R' &&
      changed.some((k) =>
        ['fecha_inicio_retroactivo', 'fecha_fin_retroactivo'].includes(k),
      ) &&
      next.fecha_inicio_retroactivo !== null &&
      next.fecha_fin_retroactivo !== null &&
      String(next.fecha_fin_retroactivo) < String(next.fecha_inicio_retroactivo)
    )
      throw new BadRequestException(
        'El fin del período retroactivo no puede ser anterior a su inicio.',
      );
  }
  async update(
    id: string,
    dto: UpdateSeguimientoContratoDto,
    user: ContractActor,
  ) {
    requireContractRole(user, true);
    const reason = dto.motivo?.trim();
    if (!reason)
      throw new BadRequestException('Indica el motivo de actualización.');
    if (!(await new ContractCorrectionAudit(this.db).available()))
      throw new ServiceUnavailableException(
        'La actualización del seguimiento aún no está habilitada.',
      );
    const fingerprint = canonicalHash({
      operacion: 'seguimiento',
      ...dto,
      motivo: reason,
    });
    try {
      await this.db.$transaction(
        async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT id FROM public.contratos WHERE id=${id}::uuid FOR UPDATE`,
          );
          const ctx = await this.read(tx, id, user);
          const table = followupTables[ctx.code];
          await tx.$queryRaw(
            Prisma.sql`SELECT id FROM ${Prisma.raw('public.' + table)} WHERE contrato_id=${id}::uuid FOR UPDATE`,
          );
          // Contract is the common lock with initial corrections and state transitions.
          const audit = new ContractCorrectionAudit(tx);
          const previous = await audit.previous(id, dto.solicitud_id);
          if (previous) {
            if (
              previous.huella_solicitud !== fingerprint ||
              previous.cambiado_por !== user.id
            )
              throw new ConflictException(
                'La solicitud ya fue utilizada para otra operación.',
              );
            return;
          }
          if (ctx.version !== dto.version)
            throw new ConflictException(
              'El seguimiento cambió. Revisa los valores actuales antes de guardar.',
            );
          const keys = Object.keys(dto).filter(
            (k) =>
              !['version', 'motivo', 'solicitud_id'].includes(k) &&
              dto[k as keyof UpdateSeguimientoContratoDto] !== undefined,
          );
          if (
            !keys.length ||
            keys.some((k) => !followupMutable[ctx.code].includes(k))
          )
            throw new BadRequestException(
              'Campo no editable para esta modalidad de seguimiento.',
            );
          const next = { ...ctx.values };
          for (const key of keys) {
            const value = (dto as any)[key];
            if (value === undefined) continue;
            if (value === null) {
              next[key] = null;
              continue;
            }
            if (key.startsWith('monto_') || key === 'porcentaje_cobro') {
              const amount = new Prisma.Decimal(value);
              if (
                !amount.isFinite() ||
                amount.lt(0) ||
                (key === 'porcentaje_cobro' && amount.gt(100))
              )
                throw new BadRequestException(
                  'Importe o porcentaje fuera de rango.',
                );
              next[key] = amount.toFixed(2);
            } else next[key] = typeof value === 'string' ? value.trim() : value;
          }
          const changed = keys.filter((k) => next[k] !== ctx.values[k]);
          if (!changed.length)
            throw new BadRequestException('No hay cambios de seguimiento.');
          this.validate(ctx, next, changed);
          if (changed.includes('proveedor_id') && next.proveedor_id !== null) {
            await tx.$queryRaw(
              Prisma.sql`SELECT id FROM public.proveedores WHERE id=${Number(next.proveedor_id)}::smallint FOR SHARE`,
            );
            const provider = await tx.proveedores.findUnique({
              where: { id: Number(next.proveedor_id) },
              select: { activo: true },
            });
            if (!provider?.activo)
              throw new BadRequestException('Selecciona un proveedor activo.');
          }
          if (
            changed.includes('modalidad_apd_id') &&
            next.modalidad_apd_id !== null
          ) {
            await tx.$queryRaw(
              Prisma.sql`SELECT id FROM public.modalidades_apd WHERE id=${Number(next.modalidad_apd_id)}::smallint FOR SHARE`,
            );
            const modality = await tx.modalidades_apd.findUnique({
              where: { id: Number(next.modalidad_apd_id) },
              select: { activo: true },
            });
            if (!modality?.activo)
              throw new BadRequestException(
                'Selecciona una modalidad APD activa.',
              );
          }
          const data = Object.fromEntries(
            changed.map((k) => [
              k,
              k.startsWith('fecha_') && next[k] !== null
                ? new Date(String(next[k]) + 'T00:00:00Z')
                : next[k],
            ]),
          );
          const model = (tx as any)[table];
          if (ctx.data)
            await model.update({ where: { id: ctx.data.id }, data });
          else await model.create({ data: { contrato_id: id, ...data } });
          const changes = Object.fromEntries(
            changed.map((k) => [
              table + '.' + k,
              { anterior: ctx.values[k], nuevo: next[k] },
            ]),
          );
          await audit.append(
            id,
            user.id,
            dto.solicitud_id,
            dto.version,
            fingerprint,
            reason,
            changes,
          );
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 10000,
          timeout: 15000,
        },
      );
    } catch (error) {
      followupConflict(error);
    }
    return this.get(id, user);
  }
}
