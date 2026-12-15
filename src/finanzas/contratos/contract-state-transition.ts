import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ChangeEstadoContratoDto } from './dto/change-estado-contrato.dto';
import { ContractStateAudit } from './contract-state-audit';
import { contractStateFinancialPolicy } from './contract-state-policy';

type Actor = { id: string; activo: boolean; roles: { nombre: string } };

export class ContractStateTransition {
  constructor(private readonly db: PrismaService) {}
  private authorize(user: Actor) {
    if (!user?.activo || !['administrador','administrador financiero'].includes(user.roles?.nombre))
      throw new ForbiddenException('Solo administración puede cambiar el estado contractual');
  }
  async options(id: string, user: Actor) {
    this.authorize(user);
    const contract = await this.db.contratos.findUnique({ where: { id }, select: { estados_contratos: { select: { nombre: true } } } });
    if (!contract) throw new NotFoundException('Contrato no encontrado');
    return { disponible: contract.estados_contratos.nombre === 'Activo' && await new ContractStateAudit(this.db).available() };
  }
  async change(id: string, dto: ChangeEstadoContratoDto, user: Actor) {
    this.authorize(user);
    if (!['Finalizado','Cancelado'].includes(dto.estado)) throw new BadRequestException('Estado de destino no permitido');
    const reason = dto.motivo?.trim() || null;
    if (dto.estado === 'Cancelado' && !reason) throw new BadRequestException('La cancelación requiere un motivo');
    await new ContractStateAudit(this.db).requireReady();
    try {
      await this.db.$transaction(async tx => {
        // Match payment validation: payments -> obligations -> contract.
        // Contract-first plus child locks would invert that order and risk a deadlock.
        const lockedPayments = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT id FROM public.pagos WHERE contrato_id=${id}::uuid ORDER BY id FOR UPDATE`);
        const lockedObligations = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT id FROM public.pagos_programados WHERE contrato_id=${id}::uuid ORDER BY id FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM public.contratos WHERE id=${id}::uuid FOR UPDATE`);
        const contract = await tx.contratos.findUnique({ where: { id }, select: {
          estado_contrato_id: true, estados_contratos: { select: { nombre: true } },
        } });
        if (!contract) throw new NotFoundException('Contrato no encontrado');
        const audit = new ContractStateAudit(tx);
        const previous = await audit.previous(id, dto.solicitud_id);
        if (previous) {
          if (previous.cambiado_por !== user.id || previous.estado !== dto.estado || previous.motivo !== reason ||
              contract.estados_contratos.nombre !== previous.estado)
            throw new ConflictException('La solicitud ya se utilizó para otra operación');
          return;
        }
        if (contract.estados_contratos.nombre !== 'Activo')
          throw new ConflictException('Solo un contrato Activo admite esta transición; no se permite reapertura ni conversión histórica');
        const target = await tx.estados_contratos.findUnique({ where: { nombre: dto.estado }, select: { id: true } });
        if (!target) throw new ConflictException('El estado de destino no está configurado');
        const [obligaciones, pagos, comisiones, cortes, dispersiones] = await Promise.all([
          tx.pagos_programados.findMany({ where: { contrato_id: id }, select: {
            id: true, monto_esperado: true, fecha_vencimiento: true,
            estados_pago_programado: { select: { nombre: true } },
            pagos: { select: { monto: true, estados_pago: { select: { nombre: true } } } },
          } }),
          tx.pagos.findMany({ where: { contrato_id: id }, select: { id: true, estados_pago: { select: { nombre: true } } } }),
          tx.comisiones.count({ where: { pagos: { contrato_id: id } } }),
          tx.detalle_corte.count({ where: { pagos: { contrato_id: id } } }),
          tx.dispersiones_comision.count({ where: { comisiones: { pagos: { contrato_id: id } } } }),
        ]);
        // Inserts before the contract lock may introduce rows outside the initial locked set.
        // Inserts after that lock wait on existing FKs. Retry rather than inspect an unlocked row.
        const paymentIds = new Set(lockedPayments.map(row => row.id));
        const obligationIds = new Set(lockedObligations.map(row => row.id));
        if (pagos.some(row => !paymentIds.has(row.id)) || obligaciones.some(row => !obligationIds.has(row.id)))
          throw new ConflictException('Las dependencias cambiaron durante la operación; vuelve a intentarlo');
        const policy = contractStateFinancialPolicy({ obligaciones, pagos, comisiones, cortes, dispersiones });
        if (!policy.permitido) throw new ConflictException({
          codigo: 'DEPENDENCIAS_FINANCIERAS_ABIERTAS',
          message: 'No se puede cambiar el estado con obligaciones abiertas, pagos en revisión o saldos no verificables. No se ha autorizado una política para cerrar estos casos.',
          dependencias: policy.dependencias,
        });
        const changed = await tx.contratos.updateMany({ where: { id, estado_contrato_id: contract.estado_contrato_id }, data: { estado_contrato_id: target.id } });
        if (changed.count !== 1) throw new ConflictException('El contrato cambió durante la operación');
        await audit.append(id, contract.estado_contrato_id, target.id, user.id, dto.solicitud_id, reason);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 10000, timeout: 15000 });
    } catch (error) {
      const e = error as { code?: string; meta?: { code?: string } };
      if (['P2034','P2028','40P01','40001','55P03'].includes(e.code ?? '') || ['40P01','40001','55P03'].includes(e.meta?.code ?? ''))
        throw new ConflictException('Otra operación está modificando el contrato; vuelve a intentarlo');
      if (e.code === 'P2021' || e.meta?.code === '42P01')
        throw new ServiceUnavailableException('El cambio de estado aún no está habilitado. Puedes guardar las observaciones.');
      throw error;
    }
  }
}
