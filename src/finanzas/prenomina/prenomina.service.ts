import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CreatePrenominaDto } from './dto/create-prenomina.dto';
import { QueryPrenominasDto } from './dto/query-prenominas.dto';
import { UpdatePrenominaObservacionesDto } from './dto/update-prenomina-observaciones.dto';

type AuthUser = { id: string; activo: boolean; roles: { nombre: string } };
const ADMIN = ['administrador', 'administrador financiero'];
const personNameSelect = { nombre: true, apellido_paterno: true, apellido_materno: true } as const;
const eligibleConcept = {
  incluye_en_prenomina: true,
  es_remanente: false,
  tipo_destino: { in: ['usuario', 'externo'] },
  nombre: { not: 'IMSS' },
} satisfies Prisma.conceptos_dispersionWhereInput;

const commissionSelect = {
  id: true,
  pago_id: true,
  monto_base: true,
  monto_comision: true,
  valor_aplicado: true,
  tipo_calculo: true,
  fecha_calculo: true,
  estados_comisiones: { select: { nombre: true } },
  receptor_nombre_snapshot: true,
  beneficiario_id: true,
  receptor_dispersion_id: true,
  receptor_cliente_id: true,
  detalle_prenomina_id: true,
  clientes_receptor: { select: personNameSelect },
  usuarios: {
    select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true },
  },
  receptores_dispersion: {
    select: {
      id: true,
      nombre_externo: true,
      usuarios_receptor: {
        select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true },
      },
    },
  },
  conceptos_dispersion: {
    select: {
      id: true,
      nombre: true,
      tipo_destino: true,
      incluye_en_prenomina: true,
      es_remanente: true,
    },
  },
  pagos: {
    select: {
      id: true,
      fecha_pago: true,
      monto: true,
      folio_recibo: true,
      referencia_pago: true,
      formas_pago: { select: { id: true, nombre: true } },
      contratos: {
        select: {
          id: true,
          folio: true,
          clientes: {
            select: {
              id: true,
              nombre: true,
              apellido_paterno: true,
              apellido_materno: true,
            },
          },
          servicios: { select: { id: true, nombre: true } },
          usuarios: {
            select: {
              id: true,
              nombre: true,
              apellido_paterno: true,
              apellido_materno: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.comisionesSelect;

type Commission = Prisma.comisionesGetPayload<{ select: typeof commissionSelect }>;
type RecipientGroup = {
  conceptId: number;
  conceptName: string;
  beneficiaryId: string | null;
  receiverId: string | null;
  receiverClientId: string | null;
  receiverName: string;
  commissionIds: string[];
  amount: Prisma.Decimal;
};

@Injectable()
export class PrenominasService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryPrenominasDto, user: AuthUser) {
    this.ensureAdmin(user);
    const detailWhere: Prisma.detalle_prenominaWhereInput = {
      ...(query.beneficiario_id ? { beneficiario_id: query.beneficiario_id } : {}),
      ...(query.receptor_dispersion_id
        ? { receptor_dispersion_id: query.receptor_dispersion_id }
        : {}),
      ...(query.concepto_id ? { concepto_id: query.concepto_id } : {}),
    };
    const where: Prisma.prenominaWhereInput = {
      ...(query.corte_id ? { corte_id: query.corte_id } : {}),
      ...(query.estado_id ? { estado_id: query.estado_id } : {}),
      ...(Object.keys(detailWhere).length ? { detalle_prenomina: { some: detailWhere } } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.prenomina.findMany({
        where,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        orderBy: { creado_en: 'desc' },
        include: {
          estados_prenomina: true,
          cortes_financieros: {
            select: { id: true, numero_corte: true, fecha_inicio: true, fecha_fin: true, estados_corte: { select: { nombre: true } } },
          },
          detalle_prenomina: {
            orderBy: [{ concepto_id: 'asc' }, { receptor_nombre_snapshot: 'asc' }],
            include: {
              conceptos_dispersion: true,
              usuarios: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } },
              receptores_dispersion: true,
              clientes_receptor: { select: personNameSelect },
              _count: { select: { comisiones: true } },
            },
          },
        },
      }),
      this.prisma.prenomina.count({ where }),
    ]);
    return { data, page: query.page, limit: query.limit, total };
  }

  async findOne(id: string, user: AuthUser) {
    this.ensureAdmin(user);
    const record = await this.prisma.prenomina.findUnique({
      where: { id },
      include: {
        estados_prenomina: true,
        cortes_financieros: {
          select: { id: true, numero_corte: true, fecha_inicio: true, fecha_fin: true, estados_corte: { select: { nombre: true } } },
        },
        detalle_prenomina: {
          orderBy: [{ concepto_id: 'asc' }, { receptor_nombre_snapshot: 'asc' }],
          include: {
            conceptos_dispersion: true,
            usuarios: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } },
            receptores_dispersion: true,
            clientes_receptor: { select: personNameSelect },
            comisiones: { select: commissionSelect, orderBy: { fecha_calculo: 'asc' } },
          },
        },
      },
    });
    if (!record) throw new NotFoundException('Prenómina no encontrada');
    return record;
  }

  async markGenerated(id: string, user: AuthUser) {
    return this.changeState(id, 'Generada', user);
  }

  async cancel(id: string, user: AuthUser) {
    return this.changeState(id, 'Cancelada', user);
  }

  async reactivate(id: string, user: AuthUser) {
    return this.changeState(id, 'En preparación', user);
  }

  async updateObservations(
    id: string,
    dto: UpdatePrenominaObservacionesDto,
    user: AuthUser,
  ) {
    this.ensureAdmin(user);
    if (!Object.prototype.hasOwnProperty.call(dto, 'observaciones_esperadas')) {
      throw new BadRequestException('Actualiza la prenómina desde una consulta reciente.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM public.prenomina WHERE id = ${id}::uuid FOR UPDATE`);
      const current = await tx.prenomina.findUnique({
        where: { id },
        select: { id: true, estado_id: true, observaciones: true, estados_prenomina: { select: { nombre: true } } },
      });
      if (!current) throw new NotFoundException('Prenómina no encontrada');
      if (current.estados_prenomina.nombre !== 'En preparación') {
        throw new ConflictException('Solo se pueden editar observaciones de una prenómina En preparación.');
      }
      if (current.observaciones !== dto.observaciones_esperadas) {
        throw new ConflictException('Las observaciones cambiaron desde que abriste la prenómina. Recarga el detalle antes de guardar.');
      }
      const observations = dto.observaciones?.trim() || null;
      const updated = await tx.prenomina.updateMany({
        where: { id, estado_id: current.estado_id, observaciones: current.observaciones },
        data: { observaciones: observations },
      });
      if (updated.count !== 1) throw new ConflictException('La prenómina cambió durante la edición. Recarga e inténtalo de nuevo.');
    });
    return this.findOne(id, user);
  }

  private async changeState(
    id: string,
    target: 'Generada' | 'Cancelada' | 'En preparación',
    user: AuthUser,
  ) {
    this.ensureAdmin(user);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM public.prenomina WHERE id = ${id}::uuid FOR UPDATE`);
      const current = await tx.prenomina.findUnique({
        where: { id },
        select: {
          id: true, corte_id: true, estado_id: true, observaciones: true,
          estados_prenomina: { select: { nombre: true } },
          cortes_financieros: { select: { estados_corte: { select: { nombre: true } } } },
        },
      });
      if (!current) throw new NotFoundException('Prenómina no encontrada');
      const from = current.estados_prenomina.nombre;
      const allowed = target === 'Generada' && from === 'En preparación' ||
        target === 'Cancelada' && from === 'En preparación' ||
        target === 'En preparación' && from === 'Cancelada';
      if (!allowed) {
        if (from === 'Generada' && target === 'Cancelada') {
          throw new ConflictException('No se puede cancelar una prenómina Generada.');
        }
        throw new ConflictException(`No se permite cambiar la prenómina de ${from} a ${target}.`);
      }
      if (target === 'En preparación') {
        if (current.cortes_financieros.estados_corte.nombre === 'Cancelado') {
          throw new ConflictException('No se puede reactivar: el corte relacionado está Cancelado.');
        }
        const details = await tx.detalle_prenomina.findMany({
          where: { prenomina_id: id },
          select: { id: true, comisiones: { select: { id: true, detalle_prenomina_id: true } } },
        });
        if (!details.length || details.some((detail) => !detail.comisiones.length || detail.comisiones.some((line) => line.detalle_prenomina_id !== detail.id))) {
          throw new ConflictException('No se puede reactivar: las partidas o sus relaciones de origen ya no son compatibles.');
        }
      }
      const next = await tx.estados_prenomina.findUnique({ where: { nombre: target }, select: { id: true } });
      if (!next) throw new ConflictException(`No está configurado el estado de prenómina ${target}.`);
      const updated = await tx.prenomina.updateMany({ where: { id, estado_id: current.estado_id }, data: { estado_id: next.id } });
      if (updated.count !== 1) throw new ConflictException('La prenómina cambió durante la operación. Recarga e inténtalo de nuevo.');
    });
    return this.findOne(id, user);
  }

  async preview(corteId: string, user: AuthUser) {
    this.ensureAdmin(user);
    const cut = await this.prisma.cortes_financieros.findUnique({
      where: { id: corteId },
      include: { estados_corte: true },
    });
    if (!cut) throw new NotFoundException('Corte financiero no encontrado');
    const existing = await this.prisma.prenomina.findUnique({ where: { corte_id: corteId }, select: { id: true } });
    const origin = {
      id: cut.id, numero_corte: cut.numero_corte,
      fecha_inicio: cut.fecha_inicio, fecha_fin: cut.fecha_fin,
      estado: cut.estados_corte.nombre,
    };
    if (existing) {
      const saved = await this.findOne(existing.id, user);
      const movements = saved.detalle_prenomina.flatMap(detail => detail.comisiones);
      return {
        corte: origin,
        prenomina: { id: saved.id, estado: saved.estados_prenomina.nombre,
          creado_en: saved.creado_en, observaciones: saved.observaciones },
        comisiones_elegibles: movements.length,
        total_referencial: saved.total_referencial?.toFixed(2) ??
          this.sum(saved.detalle_prenomina.map(detail => detail.monto_referencial ??
            this.sum(detail.comisiones.map(line => line.monto_comision)))).toFixed(2),
        movimientos: movements.map(commission => this.asMovement(commission)),
        por_receptor: saved.detalle_prenomina.map(detail => ({
          id: detail.id,
          destino: detail.conceptos_dispersion?.nombre ?? 'Concepto sin nombre histórico',
          beneficiario_id: detail.beneficiario_id,
          receptor_dispersion_id: detail.receptor_dispersion_id,
          receptor_cliente_id: detail.receptor_cliente_id,
          receptor: detail.receptor_nombre_snapshot?.trim() ||
            (detail.clientes_receptor ? this.personName(detail.clientes_receptor) : undefined) ||
            detail.comisiones.map(line => this.receiverName(line))[0] || 'Receptor sin nombre histórico',
          movimientos: detail.comisiones.length,
          comision_ids: detail.comisiones.map(line => line.id),
          monto_referencial: detail.monto_referencial?.toFixed(2) ??
            this.sum(detail.comisiones.map(line => line.monto_comision)).toFixed(2),
        })),
        impedimento_generacion: 'Este corte ya tiene una prenómina.',
      };
    }
    const cancelled = origin.estado === 'Cancelado';
    const commissions = cancelled ? [] : await this.eligibleCommissions(this.prisma, corteId);
    const groups = this.group(commissions);
    return {
      corte: origin,
      impedimento_generacion: cancelled ? 'No se puede generar prenómina para un corte cancelado.' :
        commissions.length ? null : 'Este corte todavía no contiene movimientos elegibles para Prenómina.',
      comisiones_elegibles: commissions.length,
      total_referencial: this.sum(commissions.map(commission => commission.monto_comision)).toFixed(2),
      movimientos: commissions.map(commission => this.asMovement(commission)),
      por_receptor: this.serializeGroups(groups),
      exclusiones: {
        imss_y_empresa: 'No se incluyen en prenómina.',
        ya_incluidas: 'Se excluyen comisiones asociadas a una prenómina anterior.',
        no_marcadas: 'Solo se incluyen conceptos con incluye_en_prenomina=true y destino de persona.',
      },
    };
  }

  async generate(corteId: string, dto: CreatePrenominaDto, user: AuthUser) {
    this.ensureAdmin(user);
    try {
      const prenominaId = await this.prisma.$transaction(async (tx) => {
        // Serialize generation with generation/cancellation of the source cut.
        await tx.$queryRaw(Prisma.sql`SELECT id FROM public.cortes_financieros WHERE id = ${corteId}::uuid FOR UPDATE`);
        const [cut, state, existing] = await Promise.all([
          tx.cortes_financieros.findUnique({ where: { id: corteId }, include: { estados_corte: true } }),
          tx.estados_prenomina.findUnique({ where: { nombre: 'En preparación' } }),
          tx.prenomina.findUnique({ where: { corte_id: corteId }, select: { id: true } }),
        ]);
        if (!cut) throw new NotFoundException('Corte financiero no encontrado');
        if (!state) throw new BadRequestException('El estado de prenómina seleccionado no existe');
        if (existing) throw new ConflictException('El corte ya tiene una prenómina generada');
        if (cut.estados_corte.nombre === 'Cancelado') throw new ConflictException('No se puede generar prenómina para un corte cancelado');

        const commissions = await this.eligibleCommissions(tx, corteId);
        if (!commissions.length) {
          throw new ConflictException('Este corte todavía no contiene movimientos elegibles para Prenómina.');
        }
        const groups = this.group(commissions);
        const total = this.sum(groups.map((group) => group.amount));
        const prenomina = await tx.prenomina.create({
          data: {
            corte_id: corteId,
            estado_id: state.id,
            creado_por: user.id,
            total_referencial: total,
            observaciones: dto.observaciones?.trim() || null,
          },
          select: { id: true },
        });
        for (const group of groups) {
          const detail = await tx.detalle_prenomina.create({
            data: {
              prenomina_id: prenomina.id,
              monto_referencial: group.amount,
              concepto_id: group.conceptId,
              beneficiario_id: group.beneficiaryId,
              receptor_dispersion_id: group.receiverId,
              receptor_cliente_id: group.receiverClientId,
              receptor_nombre_snapshot: group.receiverName,
            },
            select: { id: true },
          });
          const linked = await tx.comisiones.updateMany({
            where: { id: { in: group.commissionIds }, detalle_prenomina_id: null },
            data: { detalle_prenomina_id: detail.id },
          });
          if (linked.count !== group.commissionIds.length) {
            throw new ConflictException('Una o más comisiones se incluyeron en otra prenómina durante la generación');
          }
        }
        return prenomina.id;
      });
      return this.findOne(prenominaId, user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('El corte ya tiene una prenómina generada');
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new BadRequestException('El estado, corte o receptor relacionado no existe');
      }
      throw error;
    }
  }

  private async eligibleCommissions(db: Prisma.TransactionClient, corteId: string) {
    const details = await db.detalle_corte.findMany({
      where: { corte_id: corteId },
      select: { pago_id: true },
    });
    if (!details.length) return [];
    return db.comisiones.findMany({
      where: {
        pago_id: { in: details.map(detail => detail.pago_id) },
        detalle_prenomina_id: null,
        conceptos_dispersion: eligibleConcept,
      },
      select: commissionSelect,
      orderBy: [{ fecha_calculo: 'asc' }, { id: 'asc' }],
    });
  }

  private group(commissions: Commission[]): RecipientGroup[] {
    const groups = new Map<string, RecipientGroup>();
    for (const commission of commissions) {
      const concept = commission.conceptos_dispersion;
      if (!commission.beneficiario_id && !commission.receptor_dispersion_id && !commission.receptor_cliente_id) {
        throw new ConflictException('El corte contiene una comisión elegible sin receptor identificable. Revisa los receptores de la distribución.');
      }
      const receiverName = commission.receptor_nombre_snapshot?.trim() || this.receiverName(commission);
      const key = `${concept.id}:${commission.beneficiario_id ?? ''}:${commission.receptor_dispersion_id ?? ''}:${commission.receptor_cliente_id ?? ''}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          conceptId: concept.id,
          conceptName: concept.nombre,
          beneficiaryId: commission.beneficiario_id,
          receiverId: commission.receptor_dispersion_id,
          receiverClientId: commission.receptor_cliente_id,
          receiverName,
          commissionIds: [],
          amount: new Prisma.Decimal(0),
        };
        groups.set(key, group);
      }
      group.commissionIds.push(commission.id);
      group.amount = group.amount.plus(commission.monto_comision);
    }
    return [...groups.values()].sort((a, b) => a.conceptName.localeCompare(b.conceptName) || a.receiverName.localeCompare(b.receiverName));
  }

  private serializeGroups(groups: RecipientGroup[]) {
    return groups.map((group) => ({
      concepto_id: group.conceptId,
      destino: group.conceptName,
      beneficiario_id: group.beneficiaryId,
      receptor_dispersion_id: group.receiverId,
      receptor_cliente_id: group.receiverClientId,
      receptor: group.receiverName,
      movimientos: group.commissionIds.length,
      comision_ids: group.commissionIds,
      monto_referencial: group.amount.toFixed(2),
    }));
  }

  private asMovement(commission: Commission) {
    return {
      comision_id: commission.id,
      concepto: commission.conceptos_dispersion.nombre,
      receptor: commission.receptor_nombre_snapshot || this.receiverName(commission),
      receptor_cliente_id: commission.receptor_cliente_id,
      monto_base: commission.monto_base.toFixed(2),
      porcentaje_aplicado: commission.valor_aplicado.toFixed(2),
      monto_referencial: commission.monto_comision.toFixed(2),
      pago: commission.pagos,
      estado_comision: commission.estados_comisiones?.nombre ?? null,
    };
  }

  private receiverName(commission: Commission) {
    const user = commission.clientes_receptor ?? commission.usuarios ?? commission.receptores_dispersion?.usuarios_receptor;
    const external = commission.receptores_dispersion?.nombre_externo;
    if (!user && external) return external;
    if (!user) return 'Receptor sin nombre histórico';
    return this.personName(user) || 'Receptor sin nombre histórico';
  }

  private personName(person: { nombre: string; apellido_paterno: string | null; apellido_materno: string | null }) {
    return [person.nombre, person.apellido_paterno, person.apellido_materno].filter(Boolean).join(' ').trim();
  }

  private sum(values: Prisma.Decimal[]) {
    return values.reduce((total, value) => total.plus(value), new Prisma.Decimal(0));
  }

  private ensureAdmin(user: AuthUser) {
    if (!user.activo || !ADMIN.includes(user.roles.nombre)) {
      throw new ForbiddenException('Solo administración puede consultar y generar prenóminas');
    }
  }
}
