import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CorrectCondicionesContratoDto } from './dto/correct-condiciones-contrato.dto';
import { ContractCorrectionAudit } from './contract-correction-audit';
import { ContractualConditionsStore } from './contractual-conditions';
import {
  canonicalHash,
  correctionFields,
  fieldsForModality,
  planCorrection,
  ConditionValues,
} from './contract-correction-plan';
type Actor = { id: string; activo: boolean; roles: { nombre: string } };
const initial: Record<string, string[]> = {
  seguimiento_apd: ['tipo_venta_id'],
  seguimiento_m10: ['monto_mensual', 'periodo_contrato'],
  seguimiento_m40: ['salario_diario', 'monto_mensual', 'cantidad_meses'],
  seguimiento_m40_retroactiva: ['salario_diario'],
};
const modalityTable: Record<string, string> = {
  APD: 'seguimiento_apd',
  M10: 'seguimiento_m10',
  M40: 'seguimiento_m40',
  M40R: 'seguimiento_m40_retroactiva',
};
const quote = (s: string) => '"' + s.replace(/"/g, '""') + '"';
export class ContractCorrection {
  constructor(private readonly db: PrismaService) {}
  private authorize(user: Actor) {
    if (
      !user?.activo ||
      !['administrador', 'administrador financiero'].includes(
        user.roles?.nombre,
      )
    )
      throw new ForbiddenException(
        'Solo administración puede corregir condiciones',
      );
  }
  private async read(db: Prisma.TransactionClient | PrismaService, id: string) {
    const row = await db.contratos.findUnique({
      where: { id },
      select: {
        id: true,
        fecha_contrato: true,
        estado_contrato_id: true,
        estados_contratos: { select: { nombre: true } },
        servicios: { select: { codigo_folio: true } },
        seguimiento_apd: true,
        seguimiento_m10: true,
        seguimiento_m40: true,
        seguimiento_m40_retroactiva: true,
      },
    });
    if (!row) throw new NotFoundException('Contrato no encontrado');
    const contract = (
      await new ContractualConditionsStore(db).attach([row], db)
    )[0];
    const code = row.servicios.codigo_folio ?? '';
    const values: ConditionValues = {
      fecha_contrato: row.fecha_contrato.toISOString().slice(0, 10),
      salario_diario:
        (
          row.seguimiento_m40?.salario_diario ??
          row.seguimiento_m40_retroactiva?.salario_diario
        )?.toFixed(2) ?? null,
      monto_mensual:
        (
          row.seguimiento_m10?.monto_mensual ??
          row.seguimiento_m40?.monto_mensual
        )?.toFixed(2) ?? null,
      periodo_contrato:
        row.seguimiento_m10?.periodo_contrato ??
        (row.seguimiento_m40?.cantidad_meses != null
          ? row.seguimiento_m40.cantidad_meses + ' meses'
          : contract.plazo_indefinido === true
            ? 'Indefinido'
            : null),
      plazo_indefinido: contract.plazo_indefinido,
      fecha_termino_estimada:
        contract.fecha_termino_estimada?.toISOString().slice(0, 10) ?? null,
      tipo_venta_id: row.seguimiento_apd?.tipo_venta_id ?? null,
    };
    return {
      contract,
      code,
      values,
      version: canonicalHash({ code, state: row.estado_contrato_id, values }),
    };
  }
  private async dependencies(
    db: Prisma.TransactionClient | PrismaService,
    id: string,
    context: Awaited<ReturnType<ContractCorrection['read']>>,
  ) {
    const refs = await db.$queryRaw<
      {
        table_name: string;
        schema_name: string;
        column_name: string;
        columns: number;
        target: string;
      }[]
    >(Prisma.sql`
   SELECT cl.relname AS table_name,ns.nspname AS schema_name,a.attname AS column_name,array_length(c.conkey,1) AS columns,
    target.attname AS target FROM pg_constraint c JOIN pg_class cl ON cl.oid=c.conrelid JOIN pg_namespace ns ON ns.oid=cl.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    JOIN pg_attribute target ON target.attrelid=c.confrelid AND target.attnum=c.confkey[1]
    WHERE c.contype='f' AND c.confrelid='public.contratos'::regclass`);
    if (!refs.length)
      return 'No se pudieron verificar las referencias del contrato.';
    for (const ref of refs) {
      if (
        ref.columns !== 1 ||
        ref.target !== 'id' ||
        ref.schema_name !== 'public'
      )
        return 'Existe una dependencia contractual no verificable.';
      if (
        Object.keys(initial).includes(ref.table_name) ||
        [
          'historial_estados_contrato',
          'historial_correcciones_contrato',
        ].includes(ref.table_name)
      )
        continue;
      const rows = await db.$queryRaw<{ total: number }[]>(
        Prisma.sql`SELECT COUNT(*)::int AS total FROM ${Prisma.raw(quote(ref.schema_name) + '.' + quote(ref.table_name))} WHERE ${Prisma.raw(quote(ref.column_name))}=${id}::uuid`,
      );
      if (rows[0]?.total === undefined)
        return 'No se pudieron verificar las dependencias.';
      if (rows[0].total > 0)
        return 'El contrato tiene movimientos, documentos, configuraciones u otras referencias que impiden corregir sus condiciones.';
    }
    for (const [table, allowed] of Object.entries(initial)) {
      const row = (context.contract as any)[table];
      if (!row) continue;
      if (table !== modalityTable[context.code])
        return 'Hay un seguimiento incompatible con la modalidad contractual.';
      if (
        Object.entries(row).some(
          ([key, value]) =>
            !['id', 'contrato_id', ...allowed].includes(key) &&
            value !== null &&
            value !== undefined &&
            !(typeof value === 'string' && !value.trim()),
        )
      )
        return 'El seguimiento ya tiene actividad posterior; no es seguro corregir sus condiciones iniciales.';
    }
    return null;
  }
  async options(id: string, user: Actor) {
    this.authorize(user);
    const context = await this.read(this.db, id);
    const dependency = await this.dependencies(this.db, id, context);
    const ready =
      (await new ContractCorrectionAudit(this.db).available()) &&
      (await new ContractualConditionsStore(this.db).available());
    const reason =
      context.contract.estados_contratos.nombre !== 'Activo'
        ? 'Solo se corrigen condiciones iniciales de contratos Activo.'
        : !modalityTable[context.code]
          ? 'Modalidad no verificable.'
          : (dependency ??
            (!ready
              ? 'La corrección de condiciones aún no está habilitada.'
              : null));
    const sales =
      context.code === 'APD'
        ? await this.db.tipos_venta.findMany({
            where: {
              activo: true,
              OR: [
                { nombre: { equals: 'Cambaceo', mode: 'insensitive' } },
                { nombre: { equals: 'Marketing', mode: 'insensitive' } },
              ],
            },
            select: { id: true, nombre: true },
            orderBy: { nombre: 'asc' },
          })
        : [];
    if (
      context.code === 'APD' &&
      context.values.tipo_venta_id &&
      !sales.some((s) => s.id === context.values.tipo_venta_id)
    ) {
      const current = await this.db.tipos_venta.findUnique({
        where: { id: Number(context.values.tipo_venta_id) },
        select: { id: true, nombre: true },
      });
      if (current) sales.push(current);
    }
    return {
      modalidad: context.code,
      valores: context.values,
      version: context.version,
      disponible: reason === null,
      campos_editables: reason ? [] : fieldsForModality(context.code),
      motivo_bloqueo: reason,
      tipos_venta: sales,
    };
  }
  async correct(id: string, dto: CorrectCondicionesContratoDto, user: Actor) {
    this.authorize(user);
    const reason = typeof dto.motivo === 'string' ? dto.motivo.trim() : '';
    if (!reason)
      throw new BadRequestException('Indica el motivo de corrección');
    const keys = Object.keys(dto).filter(
      (k) => !['version', 'solicitud_id', 'motivo'].includes(k),
    );
    if (keys.some((k) => !(correctionFields as readonly string[]).includes(k)))
      throw new BadRequestException('Campo no editable');
    await new ContractCorrectionAudit(this.db).requireReady();
    await new ContractualConditionsStore(this.db).requireReady();
    const fingerprint = canonicalHash({ ...dto, motivo: reason });
    try {
      await this.db.$transaction(
        async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT id FROM public.contratos WHERE id=${id}::uuid FOR UPDATE`,
          );
          for (const table of Object.keys(initial).sort())
            await tx.$queryRaw(
              Prisma.sql`SELECT id FROM ${Prisma.raw('public.' + quote(table))} WHERE contrato_id=${id}::uuid FOR UPDATE`,
            );
          const context = await this.read(tx, id);
          const audit = new ContractCorrectionAudit(tx);
          const previous = await audit.previous(id, dto.solicitud_id);
          if (previous) {
            if (
              previous.huella_solicitud !== fingerprint ||
              previous.cambiado_por !== user.id
            )
              throw new ConflictException(
                'La solicitud ya se utilizó para otra corrección',
              );
            return;
          }
          if (
            context.contract.estados_contratos.nombre !== 'Activo' ||
            !modalityTable[context.code]
          )
            throw new ConflictException(
              'El contrato no admite correcciones iniciales',
            );
          if (context.version !== dto.version)
            throw new ConflictException(
              'Las condiciones cambiaron. Vuelve a abrir el editor antes de corregirlas.',
            );
          const dependency = await this.dependencies(tx, id, context);
          if (dependency) throw new ConflictException(dependency);
          const plan = planCorrection(context.values, dto, context.code);
          if (dto.tipo_venta_id !== undefined) {
            const sale = await tx.tipos_venta.findUnique({
              where: { id: dto.tipo_venta_id },
              select: { activo: true, nombre: true },
            });
            if (
              !sale?.activo ||
              !['cambaceo', 'marketing'].includes(sale.nombre.toLowerCase())
            )
              throw new BadRequestException('Tipo de venta no disponible');
          }
          const assignments: Prisma.Sql[] = [];
          if ('fecha_contrato' in plan.changes)
            assignments.push(
              Prisma.sql`fecha_contrato=${new Date(String(plan.next.fecha_contrato) + 'T00:00:00Z')}::date`,
            );
          if ('fecha_termino_estimada' in plan.changes)
            assignments.push(
              Prisma.sql`fecha_termino_estimada=${plan.next.fecha_termino_estimada ? new Date(String(plan.next.fecha_termino_estimada) + 'T00:00:00Z') : null}::date`,
            );
          if ('plazo_indefinido' in plan.changes)
            assignments.push(
              Prisma.sql`plazo_indefinido=${plan.next.plazo_indefinido}`,
            );
          if (assignments.length)
            await tx.$executeRaw(
              Prisma.sql`UPDATE public.contratos SET ${Prisma.join(assignments)} WHERE id=${id}::uuid`,
            );
          const data: Record<string, unknown> = {};
          for (const k of [
            'monto_mensual',
            'salario_diario',
            'tipo_venta_id',
          ] as const)
            if (k in plan.changes) data[k] = plan.next[k];
          if ('periodo_contrato' in plan.changes) {
            if (context.code === 'M10')
              data.periodo_contrato = plan.next.periodo_contrato;
            else if (context.code === 'M40')
              data.cantidad_meses =
                plan.next.periodo_contrato === 'Indefinido'
                  ? null
                  : Number(String(plan.next.periodo_contrato).split(' ')[0]);
          }
          const table = modalityTable[context.code];
          if (Object.keys(data).length) {
            const model = (tx as any)[table];
            const row = (context.contract as any)[table];
            if (row) await model.update({ where: { id: row.id }, data });
            else await model.create({ data: { contrato_id: id, ...data } });
          }
          await audit.append(
            id,
            user.id,
            dto.solicitud_id,
            dto.version,
            fingerprint,
            reason,
            plan.changes,
          );
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 10000,
          timeout: 15000,
        },
      );
    } catch (error) {
      const e = error as any;
      if (
        ['P2034', 'P2028', '40P01', '40001', '55P03'].includes(e.code) ||
        ['40P01', '40001', '55P03'].includes(e.meta?.code)
      )
        throw new ConflictException(
          'Otra operación está modificando el contrato; reintenta con los valores actuales.',
        );
      throw error;
    }
  }
}
