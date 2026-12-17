import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../evidencias/storage/storage.service';
import { UploadedEvidenceFile, validateEvidenceFile } from '../evidencias/evidence-file.validator';
import { ConfirmarDispersionDto } from './dto/confirmar-dispersion.dto';
import { CreateReceptorDispersionDto } from './dto/create-receptor-dispersion.dto';
import { EditReceptorDispersionDto } from './dto/edit-receptor-dispersion.dto';
import { ReceiverAudit } from './receiver-audit';
import { SaveConfiguracionDispersionDto, QueryComisionesDto } from './dto/save-configuracion-dispersion.dto';

export const IMSS_MODALITIES = ['M10', 'M40', 'M40R'];

type UsuarioAutenticado = { id: string; activo: boolean; roles: { nombre: string } };
const ADMIN = ['administrador', 'administrador financiero'];
const ESTADO_PENDIENTE = 'Pendiente de dispersión';
const ESTADO_DISPERSADA = 'Dispersada';

const commissionPaymentSelect = {
        id: true, fecha_pago: true, folio_recibo: true, referencia_pago: true,
        formas_pago: { select: { nombre: true } },
        pagos_programados: { select: { numero_pago: true } },
        historial_estados_pago: {
          where: { estados_pago_historial_estados_pago_estado_nuevo_idToestados_pago: { nombre: 'Validado' } },
          orderBy: [{ fecha_cambio: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { fecha_cambio: true },
        },
        contratos: { select: {
          id: true, folio: true, asesor_id: true,
          clientes: { select: { nombre: true, apellido_paterno: true, apellido_materno: true } },
          servicios: { select: { nombre: true, codigo_folio: true } },
          usuarios: { select: { nombre: true, apellido_paterno: true, apellido_materno: true } },
        } },
} satisfies Prisma.pagosSelect;

const CUT_LINK = {
  cortes_pagos_reservados: { select: { cortes_financieros: { select: { estados_corte: { select: { nombre: true } } } } } },
  detalle_corte: { take: 1, select: { cortes_financieros: { select: { estados_corte: { select: { nombre: true } } } } } },
} satisfies Prisma.pagosSelect;

const DISTRIBUTION_LINES = {
  estados_comisiones: { select: { nombre: true } },
  dispersiones_comision: { select: { id: true } },
  historial_estados_comisiones: { orderBy: [{ fecha_cambio: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.comisionesInclude;
type DistributionLine = Prisma.comisionesGetPayload<{ include: typeof DISTRIBUTION_LINES }>;

const PAYMENT_DISTRIBUTION = {
  ...CUT_LINK,
  estados_pago: { select: { nombre: true } },
  contratos: { select: { id: true, asesor_id: true, cliente_id: true, servicios: { select: { codigo_folio: true } } } },
} satisfies Prisma.pagosInclude;
type DistributionPayment = Prisma.pagosGetPayload<{ include: typeof PAYMENT_DISTRIBUTION }>;
type PendingDistributionLine = Prisma.comisionesUncheckedCreateInput & {
  monto_base: Prisma.Decimal;
  monto_comision: Prisma.Decimal;
  valor_aplicado: Prisma.Decimal;
};
type PaymentApplication = {
  pago_id: string;
  estado: 'actualizado' | 'sin_cambios' | 'solo_futuros';
  motivo?: string;
};


@Injectable()
export class ComisionesService {
  private readonly logger = new Logger(ComisionesService.name);
  private readonly maxSizeBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    config: ConfigService,
  ) {
    this.maxSizeBytes = config.getOrThrow<number>('storage.maxFileSizeMb') * 1024 * 1024;
  }

  async createReceptor(dto: CreateReceptorDispersionDto, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    const [concept, account] = await Promise.all([
      this.prisma.conceptos_dispersion.findUnique({ where: { id: dto.concepto_id } }),
      dto.usuario_id ? this.prisma.usuarios.findUnique({ where: { id: dto.usuario_id }, include: { roles: true } }) : null,
    ]);
    if (!concept?.activo || concept.es_remanente) throw new BadRequestException('El concepto no admite receptores configurables');
    if (concept.nombre === 'Asesor') {
      if (!account?.activo || account.roles.nombre !== 'asesor' || dto.nombre_externo) throw new BadRequestException('El concepto requiere un usuario activo con rol asesor');
    } else if (['Director', 'Gerente', 'Bróker', 'Otro'].includes(concept.nombre)) {
      if (dto.usuario_id || !dto.nombre_externo?.trim()) throw new BadRequestException('El receptor manual requiere un nombre no vacío; omita el receptor en la configuración cuando sea opcional');
    } else if (concept.nombre === 'Referidor') {
      throw new ConflictException('Referidor requiere una relación identificable entre clientes; no se admite asignación manual');
    } else throw new BadRequestException('El concepto no permite receptores individuales');
    try {
      return await this.prisma.receptores_dispersion.create({
        data: { concepto_id: dto.concepto_id, usuario_id: dto.usuario_id ?? null, nombre_externo: dto.nombre_externo?.trim() ?? null, creado_por: user.id },
        include: { conceptos_dispersion: true, usuarios_receptor: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } } },
      });
    } catch (error) { this.handlePrismaError(error); }
  }

  async listReceptores(conceptoId: number | undefined, user: UsuarioAutenticado, includeInactive = false) {
    this.ensureAdmin(user);
    return this.prisma.receptores_dispersion.findMany({ where: { ...(includeInactive ? {} : { activo: true }), ...(conceptoId ? { concepto_id: conceptoId } : {}) }, include: { conceptos_dispersion: true, usuarios_receptor: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } } }, orderBy: [{ concepto_id: 'asc' }, { nombre_externo: 'asc' }] });
  }

  async saveConfiguracion(contratoId: string, dto: SaveConfiguracionDispersionDto, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    const contract = await this.prisma.contratos.findUnique({ where: { id: contratoId }, select: { id: true, asesor_id: true, cliente_id: true, servicios: { select: { codigo_folio: true } } } });
    if (!contract) throw new NotFoundException('Contrato no encontrado');
    const percentages = dto.configuracion.map(row => new Prisma.Decimal(row.valor));
    const total = percentages.reduce((sum, value) => sum.plus(value), new Prisma.Decimal(0));
    if (percentages.some(value => !value.isFinite() || value.lt(0) || value.gt(100) || !value.mul(2).isInteger()) || total.gt(100)) throw new BadRequestException('Los porcentajes deben ser de 0 a 100, avanzar en pasos de 0.5 y sumar como máximo 100');
    const concepts = await this.prisma.conceptos_dispersion.findMany({ where: { id: { in: dto.configuracion.map(x => x.concepto_id) }, activo: true } });
    if (concepts.length !== new Set(dto.configuracion.map(x => x.concepto_id)).size || concepts.some(x => x.es_remanente || x.tipo_destino === 'empresa')) throw new BadRequestException('Incluye únicamente conceptos activos que admiten configuración');
    const imssRow = dto.configuracion.find(x => concepts.find(c => c.id === x.concepto_id)?.nombre === 'IMSS');
    const imssRequired = IMSS_MODALITIES.includes(contract.servicios.codigo_folio ?? '');
    if (imssRow && !imssRequired) throw new BadRequestException('IMSS solo se configura para Modalidad 10, Modalidad 40 o M40 Retroactiva');
    if (imssRequired && (!imssRow || new Prisma.Decimal(imssRow.valor).lte(0))) throw new BadRequestException('La modalidad requiere un porcentaje IMSS explícito mayor que cero');
    if (imssRow?.receptor_dispersion_id) throw new BadRequestException('IMSS no requiere receptor individual');
    for (const row of dto.configuracion) {
      const name = concepts.find(c => c.id === row.concepto_id)?.nombre;
      if (name === 'Referidor' && row.receptor_dispersion_id) throw new BadRequestException('Referidor se obtiene del cliente titular; no admite receptor arbitrario');
      if (name === 'Asesor' && !row.receptor_dispersion_id) throw new BadRequestException('Asesor requiere el receptor asignado al contrato');
      if (name === 'Otro' && !row.receptor_dispersion_id) throw new BadRequestException('Otro requiere una descripción o nombre del receptor');
      if (!['Asesor', 'Director', 'Gerente', 'Bróker', 'IMSS', 'Referidor', 'Otro'].includes(name ?? '')) throw new BadRequestException('El concepto no tiene una política de distribución autorizada');
    }
    if (dto.configuracion.some(row => concepts.find(c => c.id === row.concepto_id)?.nombre === 'Referidor')) {
      await this.ensureReferralFeatureReady(this.prisma);
    }
    const save = async (tx: Prisma.TransactionClient) => {
      // Same lock order as payment validation and confirmation: payment before contract.
      if (dto.pago_id) {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM pagos WHERE id = ${dto.pago_id}::uuid FOR UPDATE`);
      }

      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "contratos" WHERE "id" = ${contratoId}::uuid FOR UPDATE`);
      const payment = dto.pago_id ? await tx.pagos.findUnique({
        where: { id: dto.pago_id }, include: PAYMENT_DISTRIBUTION,
      }) : null;
      if (dto.pago_id && (!payment || payment.contrato_id !== contratoId)) {
        throw new NotFoundException('El pago seleccionado no pertenece a este contrato');
      }
      const fingerprint = createHash('sha256').update(JSON.stringify({
        pago_id: dto.pago_id,
        configuracion: dto.configuracion.map(line => [line.concepto_id, line.receptor_dispersion_id ?? null, new Prisma.Decimal(line.valor).toString()]),
      })).digest('hex');
      if (dto.solicitud_id && payment) {
        const priorRequest = await tx.historial_configuracion_dispersion.findFirst({
          where: { contrato_id: contratoId, cambiado_por: user.id, accion: 'reconfigurar_pago',
            configuracion_nueva: { path: ['solicitud_id'], equals: dto.solicitud_id } },
        });
        if (priorRequest) {
          const priorOutcome = priorRequest.configuracion_nueva as { huella: string; aplicacion_pago: PaymentApplication };
          if (priorOutcome.huella !== fingerprint) {
            throw new ConflictException('La solicitud ya corresponde a otra configuración');
          }
          return { aplicacion_pago: priorOutcome.aplicacion_pago };
        }
      }
      if (dto.configuracion.some(row => concepts.find(c => c.id === row.concepto_id)?.nombre === 'Referidor')) {
        const titular = await tx.$queryRaw<Array<{ referido_por_cliente_id: string | null }>>(
          Prisma.sql`SELECT "referido_por_cliente_id" FROM "clientes" WHERE "id" = ${contract.cliente_id}::uuid FOR SHARE`,
        );
        if (!titular[0]?.referido_por_cliente_id) throw new ConflictException('El cliente titular no tiene un referidor identificado por UUID');
      }
      const receiverIds = [...new Set(dto.configuracion.map(row => row.receptor_dispersion_id).filter((id): id is string => !!id))].sort();
      for (const receiverId of receiverIds) {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "receptores_dispersion" WHERE "id" = ${receiverId}::uuid FOR UPDATE`);
      }
      const receivers = await tx.receptores_dispersion.findMany({ where: { id: { in: receiverIds }, activo: true }, include: { conceptos_dispersion: true, usuarios_receptor: { select: { activo: true, roles: { select: { nombre: true } } } } } });
      if (receivers.length !== receiverIds.length || dto.configuracion.some(row => { if (!row.receptor_dispersion_id) return false; const r = receivers.find(x => x.id === row.receptor_dispersion_id); return !r || r.concepto_id !== row.concepto_id || r.conceptos_dispersion.es_remanente; })) throw new BadRequestException('Cada receptor indicado debe estar activo y corresponder al concepto seleccionado');
      if (receivers.some(receiver => receiver.conceptos_dispersion.nombre !== 'Asesor' && (receiver.usuario_id || !receiver.nombre_externo?.trim()))) throw new BadRequestException('Los destinos manuales solo admiten nombre, no usuario');
      if (receivers.some(receiver => receiver.conceptos_dispersion.nombre === 'Asesor' && (receiver.usuario_id !== (payment?.contratos.asesor_id ?? contract.asesor_id) || !receiver.usuarios_receptor?.activo || receiver.usuarios_receptor.roles.nombre !== 'asesor'))) throw new BadRequestException('El receptor Asesor debe ser el asesor activo asignado al contrato');
      const prior = await tx.contrato_dispersion_detalle.findMany({ where: { contrato_id: contratoId, activo: true }, include: { conceptos_dispersion: true, receptores_dispersion: { include: { usuarios_receptor: true } } }, orderBy: { orden: 'asc' } });
      const changed = prior.length !== dto.configuracion.length ||
        prior.some((line, index) => {
          const next = dto.configuracion[index];
          return !next || line.concepto_id !== next.concepto_id ||
            !line.valor.equals(new Prisma.Decimal(next.valor)) ||
            line.receptor_dispersion_id !== (next.receptor_dispersion_id ?? null);
        });
      if (changed) {
        for (const old of prior) {
          if (!dto.configuracion.some(row => row.concepto_id === old.concepto_id)) {
            await tx.contrato_dispersion_detalle.update({ where: { id: old.id }, data: { activo: false } });
          }
        }
        for (const [index, row] of dto.configuracion.entries()) {
          const receiver = receivers.find(r => r.id === row.receptor_dispersion_id);
          await tx.contrato_dispersion_detalle.upsert({ where: { contrato_id_concepto_id: { contrato_id: contratoId, concepto_id: row.concepto_id } }, create: { contrato_id: contratoId, concepto_id: row.concepto_id, beneficiario_id: receiver?.usuario_id ?? null, receptor_dispersion_id: receiver?.id ?? null, tipo_calculo: 'porcentaje', valor: new Prisma.Decimal(row.valor), base_calculo: 'monto_bruto', orden: index + 1, activo: true, creado_por: user.id }, update: { beneficiario_id: receiver?.usuario_id ?? null, receptor_dispersion_id: receiver?.id ?? null, tipo_calculo: 'porcentaje', valor: new Prisma.Decimal(row.valor), base_calculo: 'monto_bruto', orden: index + 1, activo: true } });
        }
        const auditBefore = prior.map(row => ({ concepto_id: row.concepto_id, concepto: row.conceptos_dispersion.nombre, receptor_dispersion_id: row.receptor_dispersion_id, porcentaje: row.valor.toString(), activo: row.activo }));
        await tx.historial_configuracion_dispersion.create({ data: { contrato_id: contratoId, cambiado_por: user.id, accion: 'actualizar', configuracion_anterior: auditBefore as unknown as Prisma.InputJsonValue, configuracion_nueva: dto.configuracion as unknown as Prisma.InputJsonValue } });
      }
      if (payment) {
        const { outcome, before, after } = await this.applyPendingDistribution(tx, payment, user.id);
        if (outcome.estado !== 'sin_cambios' || dto.solicitud_id) {
          await tx.historial_configuracion_dispersion.create({ data: {
            contrato_id: contratoId, cambiado_por: user.id, accion: 'reconfigurar_pago',
            configuracion_anterior: this.distributionAuditJson(before),
            configuracion_nueva: this.distributionAuditJson({
              solicitud_id: dto.solicitud_id, huella: fingerprint, aplicacion_pago: outcome, lineas: after,
            }),
          } });
        }
        return { aplicacion_pago: outcome };
      }
      return tx.contrato_dispersion_detalle.findMany({ where: { contrato_id: contratoId, activo: true }, include: { conceptos_dispersion: true, receptores_dispersion: { include: { usuarios_receptor: true } } }, orderBy: { orden: 'asc' } });
    };
    try {
      return await this.prisma.$transaction(save, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      this.handleDistributionConflict(error);
    }
  }

  private cutBlock(payment: Prisma.pagosGetPayload<{ select: typeof CUT_LINK }>) {
    const reservation = payment.cortes_pagos_reservados?.cortes_financieros;
    if (reservation) return 'Pago reservado en un corte: ' + reservation.estados_corte.nombre + '.';
    const detail = payment.detalle_corte?.[0]?.cortes_financieros;
    return detail ? 'El pago tiene detalle en un corte: ' + detail.estados_corte.nombre + '.' : null;
  }

  private reconfigurationBlock(payment: DistributionPayment, previous: DistributionLine[]) {
    if (payment.estados_pago?.nombre !== 'Validado') return 'El pago seleccionado todavía no está Validado.';
    if (!previous.length && !IMSS_MODALITIES.includes(payment.contratos.servicios.codigo_folio ?? '')) {
      return 'El pago seleccionado no tiene comisiones generadas.';
    }
    if (previous.some(line => line.dispersiones_comision)) return 'El pago ya tiene una transferencia documentada.';
    if (previous.some(line => line.estados_comisiones.nombre !== ESTADO_PENDIENTE ||
      line.historial_estados_comisiones.some(event => event.estado_nuevo_id !== line.estado_id ||
        (event.estado_anterior_id !== null && event.estado_anterior_id !== line.estado_id)))) {
      return 'El pago tiene comisiones confirmadas o con un historial incompatible con la reconfiguración.';
    }
    if (previous.some(line => line.detalle_prenomina_id)) return 'El pago tiene comisiones vinculadas a prenómina.';
    return this.cutBlock(payment) ??
      (previous.some(line => !line.monto_base.equals(payment.monto))
        ? 'La base histórica de las comisiones no coincide con el importe del pago.' : null);
  }

  async reconfigurationCandidates(contractId: string, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    const payments = await this.prisma.pagos.findMany({
      where: { contrato_id: contractId, estados_pago: { nombre: 'Validado' } },
      include: { ...PAYMENT_DISTRIBUTION, comisiones: { include: DISTRIBUTION_LINES } },
      orderBy: [{ fecha_pago: 'desc' }, { id: 'desc' }],
    });
    return payments.map(payment => ({
      pago_id: payment.id,
      fecha: payment.fecha_pago ?? payment.fecha_registro,
      referencia: payment.folio_recibo ?? payment.referencia_pago,
      monto: payment.monto.toFixed(2),
      motivo: this.reconfigurationBlock(payment, payment.comisiones),
    }));
  }

  private async applyPendingDistribution(tx: Prisma.TransactionClient, payment: DistributionPayment, actorId: string) {
    const futureOnly = (motivo: string) => ({
      outcome: { pago_id: payment.id, estado: 'solo_futuros', motivo } satisfies PaymentApplication,
      before: [], after: [],
    });
    await tx.$queryRaw(Prisma.sql`SELECT id FROM comisiones WHERE pago_id = ${payment.id}::uuid ORDER BY id FOR UPDATE`);
    const previous = await tx.comisiones.findMany({
      where: { pago_id: payment.id }, orderBy: { id: 'asc' }, include: DISTRIBUTION_LINES,
    });
    const blocked = this.reconfigurationBlock(payment, previous);
    if (blocked) return futureOnly(blocked);

    const planned = await this.planDistribution(tx, payment);
    const plannedIds = new Set(planned.map(line => line.concepto_id));
    const removed = previous.filter(line => !plannedIds.has(line.concepto_id));
    if (removed.length) {
      // The only removable references are pending-state events, archived with the complete source row.
      const [result] = await tx.$queryRaw<{ unexpected: boolean }[]>(Prisma.sql`
        SELECT EXISTS (
          SELECT 1 FROM pg_constraint WHERE contype = 'f'
            AND confrelid IN ('public.comisiones'::regclass, 'public.historial_estados_comisiones'::regclass)
            AND NOT (confrelid = 'public.comisiones'::regclass AND conrelid IN (
              'public.historial_estados_comisiones'::regclass, 'public.dispersiones_comision'::regclass
            ))
        ) AS unexpected`);
      if (result.unexpected) return futureOnly('Existen relaciones adicionales con las líneas pendientes; el pago se conservó.');
    }
    const byConcept = new Map(previous.map(line => [line.concepto_id, line]));
    let changed = removed.length > 0;
    const after = [];
    for (const plan of planned) {
      const prior = byConcept.get(plan.concepto_id);
      const data = {
        monto_comision: plan.monto_comision, valor_aplicado: plan.valor_aplicado,
        tipo_calculo: plan.tipo_calculo,
        contrato_dispersion_detalle_id: plan.contrato_dispersion_detalle_id ?? null,
        beneficiario_id: plan.beneficiario_id ?? null,
        receptor_dispersion_id: plan.receptor_dispersion_id ?? null,
        receptor_cliente_id: plan.receptor_cliente_id ?? null,
        receptor_nombre_snapshot: plan.receptor_nombre_snapshot ?? null,
      };
      if (prior && prior.monto_comision.equals(data.monto_comision) && prior.valor_aplicado.equals(data.valor_aplicado) &&
          prior.tipo_calculo === data.tipo_calculo && prior.contrato_dispersion_detalle_id === data.contrato_dispersion_detalle_id &&
          prior.beneficiario_id === data.beneficiario_id && prior.receptor_dispersion_id === data.receptor_dispersion_id &&
          prior.receptor_cliente_id === data.receptor_cliente_id && prior.receptor_nombre_snapshot === data.receptor_nombre_snapshot) {
        const { historial_estados_comisiones, dispersiones_comision, estados_comisiones, ...unchanged } = prior;
        after.push(unchanged);
        continue;
      }
      changed = true;
      const line = prior
        ? await tx.comisiones.update({ where: { id: prior.id }, data })
        : await tx.comisiones.create({ data: plan });
      after.push(line);
      await tx.historial_estados_comisiones.create({ data: {
        comision_id: line.id, estado_anterior_id: prior?.estado_id ?? null,
        estado_nuevo_id: line.estado_id, cambiado_por: actorId,
        comentario: 'Comisión pendiente recalculada desde la configuración del contrato',
      } });
    }
    if (removed.length) {
      const ids = removed.map(line => line.id);
      // All previous rows and their audit events are written to historial_configuracion_dispersion
      // by the caller in this same transaction, before any removal can commit.
      await tx.historial_estados_comisiones.deleteMany({ where: { comision_id: { in: ids } } });
      await tx.comisiones.deleteMany({ where: { id: { in: ids }, pago_id: payment.id } });
    }
    const outcome: PaymentApplication = { pago_id: payment.id, estado: changed ? 'actualizado' : 'sin_cambios' };
    return { outcome, before: changed ? previous : [], after: changed ? after : [] };
  }

  private distributionAuditJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  async getConfiguracion(contratoId: string, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    if (!await this.prisma.contratos.findUnique({ where: { id: contratoId }, select: { id: true } })) throw new NotFoundException('Contrato no encontrado');
    return this.prisma.contrato_dispersion_detalle.findMany({ where: { contrato_id: contratoId, activo: true }, include: { conceptos_dispersion: true, receptores_dispersion: { include: { usuarios_receptor: true } } }, orderBy: { orden: 'asc' } });
  }

  async historyConfiguracion(contratoId: string, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    return this.prisma.historial_configuracion_dispersion.findMany({ where: { contrato_id: contratoId }, orderBy: { fecha_cambio: 'desc' }, include: { usuarios: { select: { id: true, nombre: true, apellido_paterno: true } } } });
  }

  async deactivateReceptor(id: string, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "receptores_dispersion" WHERE "id" = ${id}::uuid FOR UPDATE`);
      const receiver = await tx.receptores_dispersion.findUnique({ where: { id } });
      if (!receiver) throw new NotFoundException('Receptor no encontrado');
      if (await tx.contrato_dispersion_detalle.count({ where: { receptor_dispersion_id: id, activo: true } })) throw new ConflictException('El receptor está asignado a una configuración activa');
      return tx.receptores_dispersion.update({ where: { id }, data: { activo: false } });
    });
  }


  /** Receiver lifecycle only: no financial row is updated or detached. */
  async editReceptor(id: string, dto: EditReceptorDispersionDto, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    const keys = Object.keys(dto).filter(key => (dto as unknown as Record<string, unknown>)[key] !== undefined);
    if (keys.some(key => !['nombre_externo'].includes(key))) throw new BadRequestException('Solo se permite corregir el nombre externo');
    const name = dto.nombre_externo?.trim();
    if (!name || name.length > 150) throw new BadRequestException('Indica un nombre externo de hasta 150 caracteres');
    return this.changeReceptor(async tx => {
      const receiver = await this.lockReceptor(tx, id);
      if (!receiver.activo) throw new ConflictException('Solo se puede editar un receptor activo');
      if (receiver.usuario_id || !receiver.nombre_externo) throw new ConflictException('El nombre del receptor vinculado se obtiene del directorio; no se puede sustituir su usuario');
      if (receiver.nombre_externo === name) throw new ConflictException('El nombre no contiene cambios');
      await this.ensureReceiverUnreferenced(tx, id);
      const audit = new ReceiverAudit(tx);
      await audit.requireReady();
      const updated = await tx.receptores_dispersion.update({ where: { id }, data: { nombre_externo: name, actualizado_en: new Date() } });
      await audit.append(id, receiver.concepto_id, 'editar', user.id, null, this.receiverAuditValue(receiver), this.receiverAuditValue(updated));
      return updated;
    });
  }

  async reactivateReceptor(id: string, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    return this.changeReceptor(async tx => {
      const receiver = await this.lockReceptor(tx, id);
      if (receiver.activo) throw new ConflictException('El receptor ya está activo');
      await tx.$queryRaw(Prisma.sql`SELECT id FROM public.conceptos_dispersion WHERE id=${receiver.concepto_id} FOR SHARE`);
      const concept = await tx.conceptos_dispersion.findUnique({ where: { id: receiver.concepto_id } });
      if (!concept?.activo || concept.es_remanente) throw new ConflictException('El concepto ya no está vigente o no admite receptores');
      if (concept.nombre === 'Asesor') {
        if (!receiver.usuario_id || receiver.nombre_externo) throw new ConflictException('La identidad del receptor Asesor no es válida');
        await tx.$queryRaw(Prisma.sql`SELECT id FROM public.usuarios WHERE id=${receiver.usuario_id}::uuid FOR SHARE`);
        const account = await tx.usuarios.findUnique({ where: { id: receiver.usuario_id }, include: { roles: true } });
        if (!account?.activo || account.roles.nombre !== 'asesor') throw new ConflictException('El receptor requiere un usuario activo con rol Asesor');
      } else if (!['Director', 'Gerente', 'Bróker', 'Otro'].includes(concept.nombre) ||
        receiver.usuario_id || !receiver.nombre_externo?.trim() || receiver.nombre_externo.length > 150) {
        throw new ConflictException('El concepto o la identidad del receptor manual no es válido');
      }
      if (await tx.contrato_dispersion_detalle.count({ where: { receptor_dispersion_id: id, activo: true } })) {
        throw new ConflictException('La reactivación podría habilitar una configuración activa; requiere revisión administrativa');
      }
      // Unknown states are blocked too: never restore a pending disbursement's eligibility.
      if (await tx.comisiones.count({ where: { receptor_dispersion_id: id,
        NOT: { estados_comisiones: { nombre: { in: ['Dispersada', 'Cancelada'] } } } } })) {
        throw new ConflictException('La reactivación podría habilitar comisiones pendientes; requiere resolverlas con una regla autorizada');
      }
      const audit = new ReceiverAudit(tx);
      await audit.requireReady();
      const updated = await tx.receptores_dispersion.update({ where: { id }, data: { activo: true, actualizado_en: new Date() } });
      await audit.append(id, receiver.concepto_id, 'reactivar', user.id, null, this.receiverAuditValue(receiver), this.receiverAuditValue(updated));
      return updated;
    });
  }

  async deleteReceptor(id: string, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    return this.changeReceptor(async tx => {
      const receiver = await this.lockReceptor(tx, id);
      if (receiver.activo) throw new ConflictException('Primero debe desactivar el receptor antes de eliminarlo definitivamente');
      await this.ensureReceiverUnreferenced(tx, id);
      const audit = new ReceiverAudit(tx);
      await audit.requireReady();
      await tx.receptores_dispersion.delete({ where: { id } });
      await audit.append(id, receiver.concepto_id, 'eliminar', user.id, null, this.receiverAuditValue(receiver), null);
      return { id, eliminado: true };
    });
  }

  private async lockReceptor(tx: Prisma.TransactionClient, id: string) {
    // FOR UPDATE conflicts with the KEY SHARE taken by FK inserts, including legacy SET NULL FKs.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM public.receptores_dispersion WHERE id=${id}::uuid FOR UPDATE`);
    const receiver = await tx.receptores_dispersion.findUnique({ where: { id } });
    if (!receiver) throw new NotFoundException('Receptor no encontrado');
    return receiver;
  }

  private async ensureReceiverUnreferenced(tx: Prisma.TransactionClient, id: string) {
    if (await tx.comisiones.count({ where: { receptor_dispersion_id: id } })) {
      throw new ConflictException('El receptor tiene comisiones asociadas, independientemente de su estado; no se permite esta operación');
    }
    if (await tx.contrato_dispersion_detalle.count({ where: { receptor_dispersion_id: id } })) {
      throw new ConflictException('El receptor conserva una configuración contractual, incluso si está inactiva');
    }
    if (await tx.detalle_prenomina.count({ where: { receptor_dispersion_id: id } })) {
      throw new ConflictException('El receptor tiene referencias de prenómina');
    }
    const history = await tx.$queryRaw<{ referenced: boolean }[]>(Prisma.sql`
      SELECT EXISTS (
        SELECT 1 FROM public.historial_configuracion_dispersion
        WHERE configuracion_anterior::text LIKE ${'%' + id + '%'}
           OR configuracion_nueva::text LIKE ${'%' + id + '%'}
      ) AS referenced`);
    if (history[0]?.referenced !== false) throw new ConflictException('El receptor conserva referencias en el historial contractual');
    // Fail closed if a new dependency is not covered by this conservative policy.
    const foreignKeys = await tx.$queryRaw<{ unknown: boolean }[]>(Prisma.sql`
      SELECT EXISTS (
        SELECT 1 FROM pg_constraint c WHERE c.contype='f'
          AND c.confrelid='public.receptores_dispersion'::regclass
          AND NOT (
            c.connamespace='public'::regnamespace
            AND c.conrelid IN ('public.comisiones'::regclass, 'public.contrato_dispersion_detalle'::regclass, 'public.detalle_prenomina'::regclass)
            AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.receptores_dispersion'::regclass AND attname='id')]::smallint[]
            AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='receptor_dispersion_id')]::smallint[]
          )
      ) AS unknown`);
    if (foreignKeys[0]?.unknown !== false) throw new ConflictException('Existen relaciones adicionales de integridad que requieren revisión; no se realizó ningún cambio');
  }

  private receiverAuditValue(receiver: { id: string; concepto_id: number; usuario_id: string | null; nombre_externo: string | null; activo: boolean }) {
    return { id: receiver.id, concepto_id: receiver.concepto_id, usuario_id: receiver.usuario_id,
      nombre_externo: receiver.nombre_externo, activo: receiver.activo };
  }

  private async changeReceptor<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(operation);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2003','P2014','P2034'].includes(error.code)) {
        throw new ConflictException('El receptor tiene referencias o una operación concurrente. No se realizó ningún cambio; actualiza la lista.');
      }
      this.handlePrismaError(error);
      throw error;
    }
  }

  async findPaymentsWithoutDistribution(query: QueryComisionesDto, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    const where: Prisma.pagosWhereInput = {
      ...(query.pago_id ? { id: query.pago_id } : {}),
      ...(query.contrato_id ? { contrato_id: query.contrato_id } : {}),
      estados_pago: { nombre: 'Validado' },
      contratos: { servicios: { codigo_folio: { in: IMSS_MODALITIES } } },
      comisiones: { none: {} },
    };
    const [data, total] = await Promise.all([
      this.prisma.pagos.findMany({
        where, skip: (query.page - 1) * query.limit, take: query.limit,
        orderBy: [{ fecha_registro: 'desc' }, { id: 'desc' }],
        select: { ...commissionPaymentSelect, monto: true },
      }),
      this.prisma.pagos.count({ where }),
    ]);
    return { data, page: query.page, limit: query.limit, total };
  }

  async findComisiones(query: QueryComisionesDto, user: UsuarioAutenticado) {
    if (!user.activo || !['asesor', ...ADMIN].includes(user.roles.nombre)) throw new ForbiddenException();
    const where: Prisma.comisionesWhereInput = { ...(query.pago_id ? { pago_id: query.pago_id } : {}), ...(query.estado_id ? { estado_id: query.estado_id } : {}), ...(query.contrato_id ? { pagos: { contrato_id: query.contrato_id } } : {}) };
    if (user.roles.nombre === 'asesor') {
      where.beneficiario_id = user.id;
      where.conceptos_dispersion = { nombre: 'Asesor' };
      where.AND = [{ pagos: { contratos: { asesor_id: user.id } } }];
    }
    const referralReady = await this.referralFeatureReady(this.prisma);
    const [data, total] = await Promise.all([this.prisma.comisiones.findMany({ where, skip: (query.page - 1) * query.limit, take: query.limit, orderBy: { fecha_calculo: 'desc' }, select: {
      id: true, pago_id: true, monto_base: true, monto_comision: true, estado_id: true, fecha_calculo: true,
      observaciones: true, beneficiario_id: true, concepto_id: true, contrato_dispersion_detalle_id: true,
      detalle_prenomina_id: true, receptor_dispersion_id: true, receptor_nombre_snapshot: true,
      ...(referralReady ? { receptor_cliente_id: true as const } : {}),
      tipo_calculo: true, valor_aplicado: true,
      conceptos_dispersion: true, estados_comisiones: true,
      historial_estados_comisiones: { orderBy: { fecha_cambio: 'asc' }, select: { cambiado_por: true, fecha_cambio: true, comentario: true } },
      pagos: { select: commissionPaymentSelect },
    } }), this.prisma.comisiones.count({ where })]);
    return { data, page: query.page, limit: query.limit, total };
  }

  async disperse(id: string, dto: ConfirmarDispersionDto, file: UploadedEvidenceFile | undefined, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    const validated = validateEvidenceFile(file, this.maxSizeBytes);
    const reference = dto.referencia_transferencia.trim();
    const hash = createHash('sha256').update(validated.buffer).digest('hex');
    const previous = await this.prisma.dispersiones_comision.findUnique({
      where: { idempotency_key: dto.idempotency_key },
      include: { comisiones: { select: { monto_comision: true } } },
    });
    if (previous) return this.sameDispersion(previous, id, reference, hash);

    const storedKey = await this.storage.save(validated.buffer, validated.contentType);
    let keepFile = false;
    try {
      const result = await this.prisma.$transaction(async tx => {
        await tx.$queryRaw(Prisma.sql`SELECT p.id FROM pagos p
          JOIN comisiones c ON c.pago_id = p.id WHERE c.id = ${id}::uuid FOR UPDATE OF p`);
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "comisiones" WHERE "id" = ${id}::uuid FOR UPDATE`);
        const existing = await tx.dispersiones_comision.findUnique({
          where: { idempotency_key: dto.idempotency_key },
          include: { comisiones: { select: { monto_comision: true } } },
        });
        if (existing) {
          return { row: this.sameDispersion(existing, id, reference, hash), created: false };
        }
        await tx.$queryRaw(Prisma.sql`SELECT r.id FROM receptores_dispersion r
          JOIN comisiones c ON c.receptor_dispersion_id = r.id WHERE c.id = ${id}::uuid FOR SHARE OF r`);
        await tx.$queryRaw(Prisma.sql`SELECT u.id FROM usuarios u JOIN receptores_dispersion r ON r.usuario_id = u.id
          JOIN comisiones c ON c.receptor_dispersion_id = r.id WHERE c.id = ${id}::uuid FOR SHARE OF u`);
        const commission = await tx.comisiones.findUnique({
          where: { id },
          select: {
            id: true, estado_id: true, monto_base: true, monto_comision: true, valor_aplicado: true,
            concepto_id: true, beneficiario_id: true, receptor_dispersion_id: true, receptor_cliente_id: true,
            receptor_nombre_snapshot: true, tipo_calculo: true,
            estados_comisiones: { select: { nombre: true } },
            conceptos_dispersion: { select: { nombre: true } },
            receptores_dispersion: { select: { activo: true, usuario_id: true, usuarios_receptor: { select: { activo: true } } } },
            pagos: { select: { ...CUT_LINK, id: true, monto: true, estados_pago: { select: { nombre: true } },
              contratos: { select: { id: true, asesor_id: true, servicios: { select: { codigo_folio: true } } } } } },
          },
        });
        if (!commission) throw new NotFoundException('Comisión no encontrada');
        if (dto.version_linea && dto.version_linea !== this.commissionVersion(commission)) {
          throw new ConflictException('La comisión cambió. Consulta nuevamente el importe antes de registrar la transferencia.');
        }
        const block = this.transferBlock(commission.estados_comisiones.nombre, commission.conceptos_dispersion.nombre,
          commission.pagos.estados_pago?.nombre, commission.receptores_dispersion, commission.pagos.contratos.asesor_id);
        if (block) throw new ConflictException(block);
        const payment = commission.pagos;
        if (await this.requiresImssDistribution(tx, payment)) {
          throw new ConflictException('Configura el porcentaje IMSS del pago antes de confirmar la dispersión.');
        }
        const next = await tx.estados_comisiones.findUnique({ where: { nombre: ESTADO_DISPERSADA }, select: { id: true } });
        if (!next) throw new ConflictException('Falta el estado Dispersada');
        const row = await tx.dispersiones_comision.create({
          data: {
            comision_id: id,
            idempotency_key: dto.idempotency_key,
            referencia_transferencia: reference,
            confirmado_por: user.id,
            comprobante_path: storedKey,
            comprobante_sha256: hash,
            comprobante_tamano_bytes: validated.size,
          },
          include: { comisiones: { select: { monto_comision: true } } },
        });
        const changed = await tx.comisiones.updateMany({ where: { id, estado_id: commission.estado_id }, data: { estado_id: next.id } });
        if (changed.count !== 1) throw new ConflictException('La comisión cambió durante la confirmación');
        await tx.historial_estados_comisiones.create({
          data: { comision_id: id, estado_anterior_id: commission.estado_id, estado_nuevo_id: next.id, cambiado_por: user.id, comentario: 'Dispersión total confirmada con referencia y comprobante privado' },
        });
        return { row: this.dispersionResponse(row), created: true };
      });
      keepFile = result.created;
      return result.row;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.prisma.dispersiones_comision.findUnique({
          where: { idempotency_key: dto.idempotency_key },
          include: { comisiones: { select: { monto_comision: true } } },
        });
        if (winner) return this.sameDispersion(winner, id, reference, hash);
        throw new ConflictException('La comisión ya tiene otra dispersión confirmada');
      }
      if (!(error instanceof ConflictException || error instanceof NotFoundException)) {
        try {
          const committed = await this.prisma.dispersiones_comision.findUnique({
            where: { idempotency_key: dto.idempotency_key },
            include: { comisiones: { select: { monto_comision: true } } },
          });
          if (committed) {
            keepFile = committed.comprobante_path === storedKey;
            return this.sameDispersion(committed, id, reference, hash);
          }
        } catch (lookupError) {
          if (lookupError instanceof ConflictException) throw lookupError;
          // When the database cannot verify the result, preserve the object for reconciliation.
          keepFile = true;
          this.logger.error('Resultado de dispersión incierto; se conserva el comprobante para conciliación');
        }
      }
      this.handleDistributionConflict(error);
    } finally {
      if (!keepFile) {
        try { await this.storage.delete(storedKey); }
        catch { this.logger.error('No se pudo compensar el comprobante de una dispersión no registrada'); }
      }
    }
  }

  async administrativeDistribution(paymentId: string, user: UsuarioAutenticado, selected?: string[], general = false, requestId?: string, expectedVersion?: string) {
    this.ensureAdmin(user);
    if (!selected) {
      return this.prisma.$transaction(async tx => {
        const { preview, version, needsConfiguration } = await this.distributionPreview(tx, paymentId, user.id);
        return { pago_id: paymentId, conceptos: preview, version_distribucion: version,
          requiere_configuracion: needsConfiguration, max_comprobante_bytes: this.maxSizeBytes };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    }
    try {
      return await this.prisma.$transaction(async tx => {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "pagos" WHERE "id" = ${paymentId}::uuid FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "comisiones" WHERE "pago_id" = ${paymentId}::uuid ORDER BY "id" FOR UPDATE`);
        const { rows, preview, version, needsConfiguration } = await this.distributionPreview(tx, paymentId, user.id);
        const fingerprint = createHash('sha256').update(JSON.stringify([
          [...selected].sort(), general, expectedVersion ?? null,
        ])).digest('hex');
        const matching = requestId ? rows.filter(row => {
          const event = row.historial_estados_comisiones?.[0];
          if (event?.cambiado_por !== user.id) return false;
          try {
            const parsed = JSON.parse(event.comentario ?? '');
            return parsed.operacion === 'confirmacion_administrativa' && parsed.solicitud_id === requestId;
          } catch { return false; }
        }) : [];
        if (matching.length) {
          if (matching.length !== selected.length || matching.some(row =>
            !selected.includes(row.id) || JSON.parse(row.historial_estados_comisiones[0].comentario!).huella !== fingerprint)) {
            throw new ConflictException('La solicitud de confirmación ya corresponde a otra operación.');
          }
          return { pago_id: paymentId, confirmadas: selected, operacion: 'confirmacion_administrativa' };
        }
        if (needsConfiguration) {
          throw new ConflictException('Configura el porcentaje IMSS del pago antes de confirmar la dispersión.');
        }
        if (expectedVersion && expectedVersion !== version) {
          throw new ConflictException('La distribución cambió. Consulta nuevamente los importes antes de confirmar.');
        }
        const requiredIds = preview.filter(r => r.estado !== ESTADO_DISPERSADA).map(r => r.id);
        if (selected.length === 0 || new Set(selected).size !== selected.length) throw new BadRequestException('Selecciona conceptos distintos para confirmar');
        if (!general && selected.length !== 1) throw new ConflictException('Selecciona un concepto para confirmación individual');
        if (general && (selected.length !== requiredIds.length || requiredIds.some(id => !selected.includes(id)))) {
          throw new ConflictException('La distribución cambió. Consulta nuevamente la vista previa.');
        }
        const targets = selected.map(id => preview.find(r => r.id === id));
        if (targets.some(r => !r || r.bloqueo)) throw new ConflictException({ message: 'No se confirmó ningún concepto', conceptos: targets });
        const next = await tx.estados_comisiones.findUnique({ where: { nombre: ESTADO_DISPERSADA } });
        if (!next) throw new ConflictException('Falta el estado Dispersada');
        for (const target of targets) {
          const row = rows.find(r => r.id === target!.id)!;
          const changed = await tx.comisiones.updateMany({ where: { id: row.id, estado_id: row.estado_id }, data: { estado_id: next.id } });
          if (changed.count !== 1) throw new ConflictException('La comisión cambió durante la confirmación');
          await tx.historial_estados_comisiones.create({ data: { comision_id: row.id,
            estado_anterior_id: row.estado_id, estado_nuevo_id: next.id, cambiado_por: user.id,
            comentario: JSON.stringify({ operacion: 'confirmacion_administrativa', pago_id: paymentId,
              solicitud_id: requestId, huella: fingerprint, importe: target!.importe, porcentaje: target!.porcentaje, concepto: target!.concepto,
              receptor: target!.receptor, alcance: general ? 'general' : 'individual' }) } });
        }
        return { pago_id: paymentId, confirmadas: selected, operacion: 'confirmacion_administrativa' };
      // A reservation can commit while FOR UPDATE waits on the payment FK lock.
      // Read the latest committed reservations after taking the locks.
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      this.handleDistributionConflict(error);
    }
  }

  private async requiresImssDistribution(
    tx: Prisma.TransactionClient,
    payment: { id: string; monto: Prisma.Decimal; contratos: { id: string; servicios?: { codigo_folio: string | null } } },
    snapshots?: { valor_aplicado: Prisma.Decimal; conceptos_dispersion: { nombre: string } }[],
  ) {
    if (!IMSS_MODALITIES.includes(payment.contratos?.servicios?.codigo_folio ?? '')) return false;
    if (snapshots?.length === 0) return true;
    const positiveImss = snapshots
      ? snapshots.some(line => line.conceptos_dispersion.nombre === 'IMSS' && line.valor_aplicado.gt(0))
      : await tx.comisiones.count({ where: {
          pago_id: payment.id, conceptos_dispersion: { nombre: 'IMSS' }, valor_aplicado: { gt: 0 },
        } }) > 0;
    if (positiveImss) return false;
    // A configured positive rate can round to zero cents on a sufficiently small payment.
    const config = await tx.contrato_dispersion_detalle.findFirst({ where: {
      contrato_id: payment.contratos.id, activo: true, valor: { gt: 0 },
      conceptos_dispersion: { nombre: 'IMSS' },
    }, select: { valor: true } });
    return !config || !payment.monto.mul(config.valor).div(100)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).isZero();
  }

  private async distributionPreview(tx: Prisma.TransactionClient, paymentId: string, actorId: string) {
    const payment = await tx.pagos.findUnique({
      where: { id: paymentId },
      select: { ...CUT_LINK, id: true, monto: true, estados_pago: { select: { nombre: true } },
        contratos: { select: { id: true, asesor_id: true, servicios: { select: { codigo_folio: true } } } } },
    });
    if (!payment) throw new NotFoundException('Pago no encontrado');
    const rows = await tx.comisiones.findMany({
      where: { pago_id: paymentId }, orderBy: { id: 'asc' },
      include: {
        estados_comisiones: true, conceptos_dispersion: true,
        dispersiones_comision: { select: { id: true, referencia_transferencia: true, idempotency_key: true,
          confirmado_en: true, confirmado_por: true, comprobante_path: true } },
        receptores_dispersion: { select: { activo: true, usuario_id: true, usuarios_receptor: { select: { activo: true } } } },
        historial_estados_comisiones: { orderBy: [{ fecha_cambio: 'desc' }, { id: 'desc' }], take: 1,
          select: { comentario: true, cambiado_por: true, fecha_cambio: true } },
      },
    });
    const needsConfiguration = await this.requiresImssDistribution(tx, payment, rows);
    const cutBlock = this.cutBlock(payment);
    const preview = rows.map(row => {
      const state = row.estados_comisiones.nombre;
      const concept = row.conceptos_dispersion.nombre;
      const transfer = row.dispersiones_comision;
      const audit = row.historial_estados_comisiones?.[0];
      let requestId: string | undefined;
      let administrativelyConfirmed = false;
      if (state === ESTADO_DISPERSADA && audit?.comentario?.startsWith('{')) {
        try {
          const parsed = JSON.parse(audit.comentario);
          administrativelyConfirmed = parsed?.operacion === 'confirmacion_administrativa';
          if (administrativelyConfirmed && audit.cambiado_por === actorId && typeof parsed.solicitud_id === 'string') {
            requestId = parsed.solicitud_id;
          }
        } catch { /* Legacy comments are free text. */ }
      }
      return {
        id: row.id, concepto: concept, version_linea: this.commissionVersion(row),
        receptor: concept === 'Referidor' ? 'Referidor' : row.receptor_nombre_snapshot,
        porcentaje: row.valor_aplicado.toString(), importe: row.monto_comision.toFixed(2), estado: state,
        bloqueo: state === ESTADO_DISPERSADA ? 'Ya dispersada' :
          state !== ESTADO_PENDIENTE ? 'Estado no elegible' :
          payment.estados_pago?.nombre !== 'Validado' ? 'Pago no validado' :
          needsConfiguration ? 'Configura la distribución IMSS del pago' :
          row.detalle_prenomina_id ? 'Incluida en prenómina' : cutBlock ??
          (transfer ? 'Tiene transferencia confirmada' :
            concept === 'Asesor' ? this.transferBlock(state, concept, payment.estados_pago?.nombre,
              row.receptores_dispersion, payment.contratos?.asesor_id) :
            row.receptores_dispersion?.activo === false ? 'Receptor inactivo' : null),
        confirmacion_administrativa: administrativelyConfirmed,
        confirmada_por: administrativelyConfirmed ? audit?.cambiado_por : undefined,
        confirmada_en: administrativelyConfirmed ? audit?.fecha_cambio : undefined,
        confirmacion_solicitud_id: requestId,
        bloqueo_transferencia: transfer ? 'La comisión ya tiene una transferencia registrada' :
          needsConfiguration ? 'Configura la distribución IMSS del pago' :
          this.transferBlock(state, concept, payment.estados_pago?.nombre, row.receptores_dispersion, payment.contratos?.asesor_id),
        transferencia: transfer ? {
          id: transfer.id, referencia: transfer.referencia_transferencia, registrado_en: transfer.confirmado_en,
          solicitud_id: transfer.confirmado_por === actorId ? transfer.idempotency_key : undefined,
          extension: transfer.comprobante_path.endsWith('.pdf') ? 'pdf' : 'jpg',
        } : null,
      };
    });
    const version = createHash('sha256').update(JSON.stringify(preview.map(line => [line.version_linea, line.bloqueo]))).digest('hex');
    return { rows, preview, version, needsConfiguration };
  }

  private commissionVersion(row: Pick<Prisma.comisionesUncheckedCreateInput,
    'id' | 'estado_id' | 'monto_base' | 'monto_comision' | 'valor_aplicado' | 'concepto_id' |
    'beneficiario_id' | 'receptor_dispersion_id' | 'receptor_cliente_id' | 'receptor_nombre_snapshot' | 'tipo_calculo'>) {
    return createHash('sha256').update(JSON.stringify([
      row.id, row.estado_id, String(row.monto_base), String(row.monto_comision), String(row.valor_aplicado),
      row.concepto_id, row.beneficiario_id, row.receptor_dispersion_id, row.receptor_cliente_id,
      row.receptor_nombre_snapshot, row.tipo_calculo,
    ])).digest('hex');
  }

  private transferBlock(
    state: string, concept: string, paymentState: string | undefined,
    receiver: { activo: boolean; usuario_id: string | null; usuarios_receptor: { activo: boolean } | null } | null,
    advisorId: string | undefined,
  ): string | null {
    if (state !== ESTADO_PENDIENTE) return 'Solo se dispersan comisiones pendientes';
    if (concept !== 'Asesor') return 'El destino no tiene una política de transferencia documentada autorizada';
    if (paymentState !== 'Validado') return 'El pago de origen no está Validado';
    if (!receiver?.activo || !receiver.usuarios_receptor?.activo || receiver.usuario_id !== advisorId) {
      return 'El receptor no es el asesor activo del contrato';
    }
    return null;
  }

  private handleDistributionConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || (error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code))))) {
      throw new ConflictException('Otra operación cambió la distribución. Consulta el estado actual antes de volver a confirmar.');
    }
    throw error;
  }

  async downloadDisbursementProof(id: string, user: UsuarioAutenticado) {
    this.ensureAdmin(user);
    const row = await this.prisma.dispersiones_comision.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Dispersión no encontrada');
    const object = await this.storage.get(row.comprobante_path);
    const contentType = row.comprobante_path.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';
    return { object, contentType, fileName: `comprobante-dispersion-${row.id}${contentType === 'application/pdf' ? '.pdf' : '.jpg'}` };
  }

  private sameDispersion(row: Prisma.dispersiones_comisionGetPayload<{ include: { comisiones: { select: { monto_comision: true } } } }>, commissionId: string, reference: string, hash: string) {
    if (row.comision_id !== commissionId || row.referencia_transferencia !== reference || row.comprobante_sha256 !== hash) {
      throw new ConflictException('La clave de idempotencia pertenece a una operación diferente');
    }
    return this.dispersionResponse(row);
  }

  private dispersionResponse(row: Prisma.dispersiones_comisionGetPayload<{ include: { comisiones: { select: { monto_comision: true } } } }>) {
    return {
      id: row.id,
      comision_id: row.comision_id,
      idempotency_key: row.idempotency_key,
      referencia_transferencia: row.referencia_transferencia,
      confirmado_por: row.confirmado_por,
      confirmado_en: row.confirmado_en,
      comprobante_sha256: row.comprobante_sha256,
      comprobante_tamano_bytes: row.comprobante_tamano_bytes,
      monto_confirmado: row.comisiones.monto_comision.toFixed(2),
    };
  }

  async generateForValidatedPayment(tx: Prisma.TransactionClient, paymentId: string, actorId: string) {
    const payment = await tx.pagos.findUnique({ where: { id: paymentId }, include: PAYMENT_DISTRIBUTION });
    if (!payment) throw new NotFoundException('Pago no encontrado');
    if (payment.estados_pago?.nombre !== 'Validado') throw new ConflictException('Solo un pago Validado puede generar comisiones');
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "contratos" WHERE "id" = ${payment.contratos.id}::uuid FOR UPDATE`);
    let distribution: PendingDistributionLine[];
    try {
      distribution = await this.planDistribution(tx, payment);
    } catch (error) {
      // This planner is read-only. Modal payments can be settled before configuring distribution.
      if (IMSS_MODALITIES.includes(payment.contratos.servicios.codigo_folio ?? '') &&
          error instanceof ConflictException) return;
      throw error;
    }
    for (const line of distribution) {
      const created = await tx.comisiones.create({ data: line, select: { id: true } });
      const comentario = line.contrato_dispersion_detalle_id
        ? 'Comisión generada al validar el pago'
        : 'Remanente de empresa generado al validar el pago';
      await tx.historial_estados_comisiones.create({ data: { comision_id: created.id, estado_anterior_id: null,
        estado_nuevo_id: line.estado_id, cambiado_por: actorId, comentario } });
    }
  }

  private async planDistribution(tx: Prisma.TransactionClient, payment: DistributionPayment): Promise<PendingDistributionLine[]> {
    const lines: PendingDistributionLine[] = [];
    const configs = await tx.contrato_dispersion_detalle.findMany({ where: { contrato_id: payment.contratos.id, activo: true }, include: { conceptos_dispersion: true, receptores_dispersion: { include: { usuarios_receptor: true } } }, orderBy: { orden: 'asc' } });
    let referidor: { id: string; nombre: string } | null = null;
    if (configs.some(c => c.conceptos_dispersion.nombre === 'Referidor')) {
      await this.ensureReferralFeatureReady(tx);
      const titular = await tx.$queryRaw<Array<{ referido_por_cliente_id: string | null }>>(
        Prisma.sql`SELECT "referido_por_cliente_id" FROM "clientes" WHERE "id" = ${payment.contratos.cliente_id}::uuid FOR SHARE`,
      );
      const referidorId = titular[0]?.referido_por_cliente_id;
      if (!referidorId) throw new ConflictException('El cliente titular no tiene un referidor identificado por UUID');
      const rows = await tx.$queryRaw<Array<{ id: string; nombre: string; apellido_paterno: string; apellido_materno: string | null }>>(
        Prisma.sql`SELECT "id", "nombre", "apellido_paterno", "apellido_materno" FROM "clientes" WHERE "id" = ${referidorId}::uuid FOR SHARE`,
      );
      if (!rows.length) throw new ConflictException('El cliente referidor ya no existe');
      referidor = { id: rows[0].id, nombre: [rows[0].nombre, rows[0].apellido_paterno, rows[0].apellido_materno].filter(Boolean).join(' ') };
    }
    const imss = configs.find(c => c.conceptos_dispersion.nombre === 'IMSS');
    const imssRequired = IMSS_MODALITIES.includes(payment.contratos.servicios.codigo_folio ?? '');
    if (imss && !imssRequired) throw new ConflictException('IMSS no aplica a este contrato');
    if (imssRequired && (!imss || new Prisma.Decimal(imss.valor).lte(0))) {
      throw new ConflictException('Configura un porcentaje IMSS mayor que cero para distribuir el pago.');
    }
    const pending = await tx.estados_comisiones.findUnique({ where: { nombre: ESTADO_PENDIENTE } });
    const company = await tx.conceptos_dispersion.findFirst({ where: { es_remanente: true, activo: true } });
    if (!pending || !company) throw new ConflictException('Falta aplicar la migración de comisiones y conceptos de dispersión');
    let configuredTotal = new Prisma.Decimal(0); let assigned = new Prisma.Decimal(0);
    for (const config of configs) {
      if (config.tipo_calculo !== 'porcentaje' || config.base_calculo !== 'monto_bruto') throw new ConflictException('Configuración incompatible: solo se admite porcentaje sobre monto bruto');
      const pct = new Prisma.Decimal(config.valor); configuredTotal = configuredTotal.plus(pct);
      const amount = new Prisma.Decimal(payment.monto).mul(pct).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      assigned = assigned.plus(amount);
      const receiver = config.receptores_dispersion;
      const nameOfConcept = config.conceptos_dispersion.nombre;
      if (nameOfConcept === 'Referidor' && (receiver || !referidor)) throw new ConflictException('Referidor debe proceder de la relación del cliente titular');
      if (receiver && !receiver.activo) throw new ConflictException('La configuración usa un receptor inactivo');
      if (nameOfConcept === 'Asesor' && !receiver) throw new ConflictException('La configuración Asesor no tiene receptor');
      if (nameOfConcept === 'Otro' && !receiver?.nombre_externo?.trim()) throw new ConflictException('Otro requiere descripción del receptor');
      if (nameOfConcept === 'IMSS' && receiver) throw new ConflictException('IMSS no admite receptor individual');
      if (!['Asesor', 'Director', 'Gerente', 'Bróker', 'IMSS', 'Referidor', 'Otro'].includes(nameOfConcept)) throw new ConflictException('Concepto sin política de distribución autorizada');
      if (nameOfConcept !== 'Asesor' && receiver?.usuario_id) throw new ConflictException('El receptor manual no puede ser un usuario');
      if (nameOfConcept === 'Asesor' && (receiver?.usuario_id !== payment.contratos.asesor_id || !receiver?.usuarios_receptor?.activo)) throw new ConflictException('El receptor Asesor no coincide con el asesor activo del contrato');
      if (amount.isZero()) continue;
      const name = nameOfConcept === 'Referidor' ? referidor!.nombre : receiver?.nombre_externo ?? [receiver?.usuarios_receptor?.nombre, receiver?.usuarios_receptor?.apellido_paterno, receiver?.usuarios_receptor?.apellido_materno].filter(Boolean).join(' ');
      lines.push({ pago_id: payment.id, monto_base: payment.monto, monto_comision: amount, estado_id: pending.id,
        concepto_id: config.concepto_id, contrato_dispersion_detalle_id: config.id, beneficiario_id: receiver?.usuario_id ?? null,
        receptor_dispersion_id: receiver?.id ?? null, ...(nameOfConcept === 'Referidor' ? { receptor_cliente_id: referidor!.id } : {}),
        receptor_nombre_snapshot: name || null, tipo_calculo: 'porcentaje', valor_aplicado: pct });
    }
    if (configuredTotal.greaterThan(100)) throw new ConflictException('La configuración supera el 100%');
    const residual = new Prisma.Decimal(payment.monto).minus(assigned).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const remainderPct = new Prisma.Decimal(100).minus(configuredTotal);
    if (residual.lessThan(0)) throw new ConflictException('La configuración genera una distribución superior al pago');
    if (residual.greaterThan(0) || remainderPct.greaterThan(0)) {
      lines.push({ pago_id: payment.id, monto_base: payment.monto, monto_comision: residual, estado_id: pending.id,
        concepto_id: company.id, tipo_calculo: 'porcentaje', valor_aplicado: remainderPct });
    }
    return lines;
  }

  private ensureAdmin(user: UsuarioAutenticado) { if (!user.activo || !ADMIN.includes(user.roles.nombre)) throw new ForbiddenException('Solo administración puede gestionar comisiones y dispersión'); }
  private async referralFeatureReady(db: PrismaService | Prisma.TransactionClient): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ ready: boolean }>>(
      Prisma.sql`SELECT to_regclass('public.historial_referidor_cliente') IS NOT NULL AS ready`,
    );
    return rows[0]?.ready === true;
  }
  private async ensureReferralFeatureReady(db: PrismaService | Prisma.TransactionClient) {
    if (!await this.referralFeatureReady(db)) throw new ConflictException('La relación de referidores requiere la migración pendiente');
  }
  private handlePrismaError(error: unknown): never { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Ya existe un receptor o comisión con esa clave'); if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new NotFoundException('Registro relacionado no encontrado'); throw error; }
}
