import { createHash } from 'node:crypto';
import { contractRequestReady } from '../shared/document-lifecycle';
import { contractStateFinancialPolicy } from './contract-state-policy';
import { ContractHistory } from './contract-history';
import { ContractApdModalities } from './contract-apd-modalities';
import { CreateApdModalityDto, UpdateApdModalityDto } from './dto/apd-modalities.dto';
import { ContractFollowup, ContractActor } from './contract-followup';
import { ContractProviders } from './contract-providers';
import { UpdateSeguimientoContratoDto, CreateProveedorApdDto, UpdateProveedorApdDto } from './dto/update-seguimiento-contrato.dto';
import { ContractCorrection } from './contract-correction';
import { CorrectCondicionesContratoDto } from './dto/correct-condiciones-contrato.dto';
import { ContractStateTransition } from './contract-state-transition';
import { ChangeEstadoContratoDto } from './dto/change-estado-contrato.dto';
import { contractualConditions, ContractualConditionsStore } from './contractual-conditions';
import { calcularResumenContratos, terminoContractual, terminoEnVentana, ventanaPorFinalizar } from './contratos-resumen';
import { ContractSchemaService } from './contract-schema.service';
import {
  BadRequestException,
  ServiceUnavailableException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CreateContratoDto } from './dto/create-contrato.dto';
import { QueryContratosDto } from './dto/query-contratos.dto';
import { UpdateContratoDto } from './dto/update-contrato.dto';

type UsuarioAutenticado = {
  id: string;
  activo: boolean;
  roles: { nombre: string };
};

const ROLES_ADMINISTRATIVOS = ['administrador', 'administrador financiero'];
const ESTADOS_NUEVOS_CONTRATOS = ['Activo', 'Finalizado', 'Cancelado'];

const contratoSelect = {
  seguimiento_apd: {
    select: {
      tipo_venta_id: true,
      tipos_venta: { select: { id: true, nombre: true } },
    },
  },
  seguimiento_m10: { select: { monto_mensual: true, periodo_contrato: true } },
  seguimiento_m40: {
    select: {
      fecha_inicio: true,
      salario_diario: true,
      cantidad_meses: true,
      fecha_fin: true,
      monto_mensual: true,
    },
  },
  seguimiento_m40_retroactiva: { select: { salario_diario: true } },
  id: true,
  cliente_id: true,
  servicio_id: true,
  asesor_id: true,
  folio: true,
  fecha_contrato: true,
  estado_contrato_id: true,
  cantidad_pagos: true,
  observaciones: true,
  creado_en: true,
  clientes: {
    select: {
      id: true,
      nombre: true,
      apellido_paterno: true,
      apellido_materno: true,
    },
  },
  servicios: { select: { id: true, nombre: true, codigo_folio: true } },
  usuarios: {
    select: {
      id: true,
      nombre: true,
      apellido_paterno: true,
      apellido_materno: true,
    },
  },
  estados_contratos: { select: { id: true, nombre: true, orden: true } },
} as const;

@Injectable()
export class ContratosService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly schema?: ContractSchemaService,
  ) {}

  async options(usuario: UsuarioAutenticado) {
    this.ensureCanRead(usuario);
    if (!usuario.activo) throw new ForbiddenException('Cuenta inactiva');
    const [servicios, estados, tipos_venta] = await Promise.all([
      this.prisma.servicios.findMany({
        where: { activo: true },
        select: {
          id: true,
          nombre: true,
          descripcion: true,
          codigo_folio: true,
        },
        orderBy: { id: 'asc' },
      }),
      this.prisma.estados_contratos.findMany({
        where: { nombre: { in: ESTADOS_NUEVOS_CONTRATOS } },
        select: { id: true, nombre: true, descripcion: true, orden: true },
        orderBy: { orden: 'asc' },
      }),
      this.prisma.tipos_venta.findMany({
        where: {
          activo: true,
          OR: [
            { nombre: { equals: 'Cambaceo', mode: 'insensitive' } },
            { nombre: { equals: 'Marketing', mode: 'insensitive' } },
          ],
        },
        select: { id: true, nombre: true },
        orderBy: { nombre: 'asc' },
      }),
    ]);
    return {
      capacidades: this.schema
        ? await this.schema.capabilities()
        : { documentos: false },
      servicios,
      estados,
      tipos_venta,
      asesores: ROLES_ADMINISTRATIVOS.includes(usuario.roles.nombre)
        ? await this.prisma.usuarios.findMany({where:{activo:true,roles:{nombre:'asesor'}},select:{id:true,nombre:true,apellido_paterno:true,apellido_materno:true},orderBy:{nombre:'asc'}})
        : [],
      tipo_venta_modalidades: ['APD'],
    };
  }

  async findAll(query: QueryContratosDto, usuario: UsuarioAutenticado) {
    this.ensureCanRead(usuario);
    this.ensureValidDateRange(query.fecha_desde, query.fecha_hasta);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.contratosWhereInput = {};

    if (usuario.roles.nombre === 'asesor') {
      // La propiedad del contrato se determina por el vínculo directo contratos.asesor_id.
      where.asesor_id = usuario.id;
    } else if (query.asesor_id) {
      where.asesor_id = query.asesor_id;
    }

    if (query.cliente_id) where.cliente_id = query.cliente_id;
    if (query.servicio_id) where.servicio_id = query.servicio_id;
    if (query.estado_contrato_id) {
      where.estado_contrato_id = query.estado_contrato_id;
    }
    if (query.fecha_desde || query.fecha_hasta) {
      where.fecha_contrato = {
        ...(query.fecha_desde ? { gte: query.fecha_desde } : {}),
        ...(query.fecha_hasta ? { lte: query.fecha_hasta } : {}),
      };
    }
    const search = query.q?.trim();
    if (search) {
      where.folio = { contains: search, mode: 'insensitive' };
    }

    const now = new Date();
    const endingWindow = ventanaPorFinalizar(now);
    const conditionsStore = new ContractualConditionsStore(this.prisma);
    const skip = (page - 1) * limit;
    const [data, total, resumen] = await Promise.all([
      this.prisma.contratos.findMany({
        where,
        select: {
          ...contratoSelect,
          clientes: { select: { ...contratoSelect.clientes.select, pausado: true } },
        },
        orderBy: [{ fecha_contrato: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.contratos.count({ where }),
      query.incluir_resumen ? this.prisma.contratos.findMany({
        where: { ...where, estados_contratos: { nombre: 'Activo' } },
        select: {
          id: true,
          fecha_contrato: true,
          servicios: { select: { codigo_folio: true } },
          pagos_programados: {
            select: {
              monto_esperado: true,
              estados_pago_programado: { select: { nombre: true } },
              pagos: {
                where: { estados_pago: { nombre: 'Validado' } },
                select: { monto: true, estados_pago: { select: { nombre: true } } },
              },
            },
          },
          seguimiento_m10: { select: { periodo_contrato: true } },
          seguimiento_m40: { select: { fecha_inicio: true, fecha_fin: true, cantidad_meses: true } },
        },
      }).then(async rows => calcularResumenContratos(await conditionsStore.attach(rows), now)) : undefined,
    ]);

    return {
      data: (await conditionsStore.attach(data)).map((row) => ({
        ...row,
        por_finalizar: row.estados_contratos?.nombre === 'Activo' &&
          terminoEnVentana(terminoContractual(row), endingWindow),
      })),
      ...(resumen ? { resumen } : {}),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  history(id: string, user: UsuarioAutenticado) {
    return new ContractHistory(this.prisma).get(id, user);
  }

  async findOne(id: string, usuario: UsuarioAutenticado) {
    this.ensureCanRead(usuario);
    const where: Prisma.contratosWhereInput =
      usuario.roles.nombre === 'asesor'
        ? { id, asesor_id: usuario.id }
        : { id };
    const contrato = await this.prisma.contratos.findFirst({
      where,
      select: contratoSelect,
    });

    if (!contrato) throw new NotFoundException('Contrato no encontrado');
    return {
      ...(await new ContractualConditionsStore(this.prisma).attach([contrato]))[0],
      capacidades: this.schema
        ? await this.schema.capabilities()
        : { documentos: false },
    };
  }

  async create(dto: CreateContratoDto, usuario: UsuarioAutenticado) {
    if (Object.prototype.hasOwnProperty.call(dto, 'estado_contrato_id')) {
      throw new BadRequestException('estado_contrato_id no se admite al crear; el estado inicial es Activo');
    }
    const esAsesor = usuario?.roles?.nombre === 'asesor';
    if (!esAsesor && !ROLES_ADMINISTRATIVOS.includes(usuario?.roles?.nombre)) {
      throw new ForbiddenException(
        'No tienes permiso para registrar contratos',
      );
    }
    if (!usuario.activo) {
      throw new ForbiddenException('La cuenta del usuario no está activa');
    }
    if (esAsesor && dto.asesor_id !== undefined) {
      throw new BadRequestException(
        'El asesor_id no se acepta para asesores; se asigna desde la sesión autenticada',
      );
    }
    if (!esAsesor && !dto.asesor_id) {
      throw new BadRequestException(
        'asesor_id es obligatorio cuando un administrador registra el contrato',
      );
    }
    const asesorId = esAsesor ? usuario.id : dto.asesor_id!;
    await new ContractualConditionsStore(this.prisma).requireReady();
    const { solicitud_id: requestId, ...input } = dto;
    const fingerprint = requestId
      ? createHash('sha256').update(JSON.stringify(Object.fromEntries(
          Object.entries(input).sort(([left], [right]) => left.localeCompare(right)),
        ))).digest('hex')
      : null;

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (requestId) {
            if (!await contractRequestReady(tx)) {
              throw new ServiceUnavailableException('La recuperación de altas requiere instalar la migración de solicitudes');
            }
            await tx.$executeRaw(Prisma.sql`INSERT INTO solicitudes_alta_contrato (actor_id, solicitud_id, huella)
              VALUES (${usuario.id}::uuid, ${requestId}::uuid, ${fingerprint})
              ON CONFLICT (actor_id, solicitud_id) DO NOTHING`);
            const [request] = await tx.$queryRaw<Array<{ huella: string; contrato_id: string | null }>>(
              Prisma.sql`SELECT huella, contrato_id FROM solicitudes_alta_contrato
                WHERE actor_id = ${usuario.id}::uuid AND solicitud_id = ${requestId}::uuid FOR UPDATE`,
            );
            if (request.huella !== fingerprint) {
              throw new ConflictException('Esta solicitud ya está asociada a otros datos de contrato');
            }
            if (request.contrato_id) {
              const contract = await tx.contratos.findFirst({
                where: { id: request.contrato_id, ...(esAsesor ? { asesor_id: usuario.id } : {}) },
                select: contratoSelect,
              });
              if (!contract) throw new NotFoundException('Contrato no encontrado');
              return contract;
            }
          }
          // La pausa y el alta bloquean la misma fila hasta terminar su transacción.
          const clientes = await tx.$queryRaw<
            Array<{ id: string; pausado: boolean; asesor_id: string | null }>
          >(
            Prisma.sql`SELECT "id", "pausado", "asesor_id" FROM "clientes" WHERE "id" = ${dto.cliente_id}::uuid FOR UPDATE`,
          );
          const cliente = clientes[0];
          const servicio = await tx.servicios.findUnique({
            where: { id: dto.servicio_id, activo: true },
            select: { id: true, codigo_folio: true },
          });
          const estado = await tx.estados_contratos.findUnique({
            where: { nombre: 'Activo' },
            select: { id: true, nombre: true },
          });

          if (!cliente)
            throw new BadRequestException('El cliente indicado no existe');
          if (esAsesor && cliente.asesor_id !== usuario.id) {
            throw new NotFoundException('Cliente no encontrado');
          }
          if (cliente.pausado) {
            throw new ConflictException('El cliente está pausado');
          }
          if (!servicio) {
            throw new BadRequestException(
              'El servicio indicado no existe o está inactivo',
            );
          }
          if (
            !servicio.codigo_folio ||
            !['APD', 'M10', 'M40', 'M40R'].includes(servicio.codigo_folio)
          ) {
            throw new ConflictException(
              'El servicio no tiene un codigo de folio aprobado',
            );
          }
          if (!estado) {
            throw new ConflictException('No está configurado el estado inicial Activo');
          }

          // Mismo orden que el bloqueo de cliente: primero cliente, después asesor.
          // FOR SHARE protege la cuenta y su rol frente a cambios concurrentes.
          await tx.$queryRaw(Prisma.sql`
            SELECT u."id" FROM "usuarios" u JOIN "roles" r ON r."id" = u."rol_id"
            WHERE u."id" = ${asesorId}::uuid FOR SHARE OF u, r
          `);
          const asesor = await tx.usuarios.findUnique({
            where: { id: asesorId },
            select: { id: true, activo: true, roles: { select: { nombre: true } } },
          });
          if (!asesor || !asesor.activo || asesor.roles.nombre !== 'asesor') {
            throw new BadRequestException(
              'El usuario indicado no existe, está inactivo o no tiene el rol de asesor',
            );
          }

          await this.ensureCustomerCanContract(tx, dto.cliente_id);
          const agreed = contractualConditions(dto, servicio.codigo_folio);
          const [momento] = await tx.$queryRaw<
            Array<{ instante: Date; anio: number }>
          >(
            Prisma.sql`SELECT instante, EXTRACT(YEAR FROM instante AT TIME ZONE 'America/Cancun')::int AS anio
                     FROM (SELECT clock_timestamp() AS instante) AS reloj`,
          );
          const [reserva] = await tx.$queryRaw<Array<{ ultimo: bigint }>>(
            Prisma.sql`INSERT INTO "folios_contrato_contadores" ("servicio_id", "anio", "ultimo")
                     VALUES (${servicio.id}, ${momento.anio}, 1)
                     ON CONFLICT ("servicio_id", "anio")
                     DO UPDATE SET "ultimo" = "folios_contrato_contadores"."ultimo" + 1
                     RETURNING "ultimo"`,
          );
          if (reserva.ultimo === 1n) {
            const historicos = await tx.$queryRaw<Array<{ existe: number }>>(
              Prisma.sql`SELECT 1 AS existe FROM "contratos"
                       WHERE "servicio_id" = ${servicio.id}
                         AND EXTRACT(YEAR FROM "creado_en" AT TIME ZONE 'America/Cancun')::int = ${momento.anio}
                       LIMIT 1`,
            );
            if (historicos.length) {
              throw new ConflictException(
                'El contador del servicio y anio requiere inicializacion historica',
              );
            }
          }
          const prefijo =
            servicio.codigo_folio === 'APD' ? '' : servicio.codigo_folio;
          const folio = `${prefijo}${momento.anio}${reserva.ultimo.toString().padStart(6, '0')}`;
          if (folio.length > 50) {
            throw new ConflictException(
              'El consecutivo supera la longitud del folio contractual',
            );
          }

          let sales = {};
          if (dto.tipo_venta_id !== undefined) {
            if (dto.tipo_venta_id === null)
              throw new BadRequestException('Tipo de venta no valido');
            if (servicio.codigo_folio !== 'APD')
              throw new BadRequestException(
                'El esquema actual solo almacena tipo de venta en APD',
              );
            const saleType = await tx.tipos_venta.findUnique({
              where: { id: dto.tipo_venta_id },
              select: { id: true, nombre: true, activo: true },
            });
            if (
              !saleType?.activo ||
              !['cambaceo', 'marketing'].includes(saleType.nombre.toLowerCase())
            )
              throw new BadRequestException('Tipo de venta no disponible');
            sales = {
              seguimiento_apd: { create: { tipo_venta_id: saleType.id } },
            };
          }
          const conditions = this.contractConditions(
            dto,
            servicio.codigo_folio,
          );
          const created = await tx.contratos.create({
            data: {
              cliente_id: dto.cliente_id,
              servicio_id: dto.servicio_id,
              asesor_id: asesorId,
              folio,
              fecha_contrato: dto.fecha_contrato,
              estado_contrato_id: estado.id,
              cantidad_pagos: dto.cantidad_pagos,
              observaciones: dto.observaciones,
              creado_en: momento.instante,
              ...conditions,
              ...sales,
            },
            select: contratoSelect,
          });
          await new ContractualConditionsStore(this.prisma).persist(tx, created.id, agreed);
          if (requestId) {
            await tx.$executeRaw(Prisma.sql`UPDATE solicitudes_alta_contrato SET contrato_id = ${created.id}::uuid
              WHERE actor_id = ${usuario.id}::uuid AND solicitud_id = ${requestId}::uuid`);
          }
          return { ...created, ...agreed };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 10_000, timeout: 20_000 },
      );
    } catch (error) {
      this.handlePrismaError(error);
    }
  }

  // Called after locking the client. At READ COMMITTED a waiting application
  // observes the contract committed by the previous holder of that lock.
  private async ensureCustomerCanContract(tx: Prisma.TransactionClient, cliente_id: string) {
    const previous = await tx.contratos.findMany({
      where: { cliente_id },
      select: { estados_contratos: { select: { nombre: true } } },
    });
    if (!previous.length) return;
    if (previous.some(row => row.estados_contratos.nombre === 'Activo')) {
      throw new ConflictException({ codigo: 'CLIENTE_CON_CONTRATO_ACTIVO',
        message: 'Este cliente ya tiene un contrato activo. Debe finalizarlo o cancelarlo antes de contratar otro servicio.' });
    }
    if (previous.some(row => !['Finalizado', 'Cancelado'].includes(row.estados_contratos.nombre))) {
      throw new ConflictException({ codigo: 'CONTRATO_ANTERIOR_SIN_CIERRE',
        message: 'Este cliente tiene un contrato anterior sin finalizar o cancelar.' });
    }
    const where = { contratos: { cliente_id } };
    const [obligaciones, pagos] = await Promise.all([
      tx.pagos_programados.findMany({ where, select: {
        monto_esperado: true, fecha_vencimiento: true,
        estados_pago_programado: { select: { nombre: true } },
        pagos: { select: { monto: true, estados_pago: { select: { nombre: true } } } },
      } }),
      tx.pagos.findMany({ where, select: { estados_pago: { select: { nombre: true } } } }),
    ]);
    if (!contractStateFinancialPolicy({ obligaciones, pagos }).permitido) {
      throw new ConflictException({ codigo: 'CONTRATO_ANTERIOR_CON_PENDIENTES',
        message: 'Resuelve las obligaciones, saldos sin confirmar o pagos en revisión de los contratos anteriores antes de registrar otro servicio.' });
    }
  }

  followup(id: string, user: ContractActor) { return new ContractFollowup(this.prisma).get(id,user); }
  updateFollowup(id: string, dto: UpdateSeguimientoContratoDto, user: ContractActor) { return new ContractFollowup(this.prisma).update(id,dto,user); }
  apdModalities(user: ContractActor) { return new ContractApdModalities(this.prisma).list(user); }
  createApdModality(dto: CreateApdModalityDto, user: ContractActor) { return new ContractApdModalities(this.prisma).create(dto,user); }
  updateApdModality(id: number, dto: UpdateApdModalityDto, user: ContractActor) { return new ContractApdModalities(this.prisma).update(id,dto,user); }
  providers(user: ContractActor) { return new ContractProviders(this.prisma).list(user); }
  createProvider(dto: CreateProveedorApdDto, user: ContractActor) { return new ContractProviders(this.prisma).create(dto,user); }
  updateProvider(id: number, dto: UpdateProveedorApdDto, user: ContractActor) { return new ContractProviders(this.prisma).update(id,dto,user); }

  correctionOptions(id: string, user: UsuarioAutenticado) {
    return new ContractCorrection(this.prisma).options(id, user);
  }

  async correctConditions(
    id: string,
    dto: CorrectCondicionesContratoDto,
    user: UsuarioAutenticado,
  ) {
    const correction = new ContractCorrection(this.prisma);
    await correction.correct(id, dto, user);
    return {
      ...await this.findOne(id, user),
      correccion: await correction.options(id, user),
    };
  }

  stateOptions(id: string, user: UsuarioAutenticado) {
    return new ContractStateTransition(this.prisma).options(id, user);
  }

  async changeState(id: string, dto: ChangeEstadoContratoDto, user: UsuarioAutenticado) {
    await new ContractStateTransition(this.prisma).change(id, dto, user);
    return this.findOne(id, user);
  }

  async update(
    id: string,
    dto: UpdateContratoDto,
    usuario: UsuarioAutenticado,
  ) {
    this.ensureCanUpdate(usuario);
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException(
        'Debe proporcionar observaciones para actualizar',
      );
    }

    try {
      const result = await this.prisma.contratos.updateMany({
        where:
          usuario.roles.nombre === 'asesor'
            ? { id, asesor_id: usuario.id }
            : { id },
        data: { observaciones: dto.observaciones },
      });
      if (result.count === 0) {
        throw new NotFoundException('Contrato no encontrado');
      }
      return this.findOne(id, usuario);
    } catch (error) {
      this.handlePrismaError(error);
    }
  }

  private contractConditions(dto: CreateContratoDto, modality: string) {
    for (const key of [
      'salario_diario',
      'monto_mensual',
      'periodo_contrato',
      'fecha_fin',
    ] as const) {
      if (dto[key] === null)
        throw new BadRequestException(
          'Las condiciones opcionales deben omitirse cuando no existen',
        );
    }
    for (const value of [dto.salario_diario, dto.monto_mensual]) {
      if (value !== undefined && new Prisma.Decimal(value).isNegative())
        throw new BadRequestException(
          'Los importes deben ser positivos o cero',
        );
    }
    if (dto.salario_diario !== undefined && !['M40', 'M40R'].includes(modality))
      throw new BadRequestException(
        'Salario diario no disponible para esta modalidad',
      );
    if (dto.monto_mensual !== undefined && !['M10', 'M40'].includes(modality))
      throw new BadRequestException(
        'Monto mensual no disponible para esta modalidad',
      );
    if (
      dto.periodo_contrato !== undefined &&
      !['M10', 'M40'].includes(modality)
    )
      throw new BadRequestException(
        'Periodo contractual no disponible para esta modalidad',
      );
    if (
      dto.fecha_fin &&
      (modality !== 'M40' || dto.fecha_fin < dto.fecha_contrato)
    )
      throw new BadRequestException('Fecha de t?rmino incompatible');
    if (
      dto.salario_diario !== undefined &&
      new Prisma.Decimal(dto.salario_diario).greaterThan('99999999.99')
    )
      throw new BadRequestException('Salario fuera de rango');
    if (
      dto.monto_mensual !== undefined &&
      new Prisma.Decimal(dto.monto_mensual).greaterThan('9999999999.99')
    )
      throw new BadRequestException('Monto mensual fuera de rango');
    if (
      modality === 'M10' &&
      (dto.monto_mensual !== undefined || dto.periodo_contrato !== undefined)
    )
      return {
        seguimiento_m10: {
          create: {
            monto_mensual: dto.monto_mensual,
            periodo_contrato: dto.periodo_contrato,
          },
        },
      };
    if (
      modality === 'M40' &&
      [
        dto.salario_diario,
        dto.monto_mensual,
        dto.periodo_contrato,
        dto.fecha_fin,
      ].some((v) => v !== undefined)
    ) {
      const periodMatch = dto.periodo_contrato?.match(/^([1-9]\d*)\s+mes(?:es)?$/i);
      const months = dto.periodo_contrato === 'Indefinido' ? null : periodMatch ? Number(periodMatch[1]) : undefined;
      if (dto.periodo_contrato && (months === undefined || (months !== null && months > 32767)))
        throw new BadRequestException('Periodo M40 incompatible');
      return {
        seguimiento_m40: {
          create: {
            salario_diario: dto.salario_diario,
            monto_mensual: dto.monto_mensual,
            cantidad_meses: months,
            fecha_fin: dto.fecha_fin,
          },
        },
      };
    }
    if (modality === 'M40R' && dto.salario_diario !== undefined)
      return {
        seguimiento_m40_retroactiva: {
          create: { salario_diario: dto.salario_diario },
        },
      };
    return {};
  }

  private ensureCanRead(usuario: UsuarioAutenticado): void {
    if (
      !['administrador', 'administrador financiero', 'asesor'].includes(
        usuario?.roles?.nombre,
      )
    ) {
      throw new ForbiddenException('No tienes acceso a contratos');
    }
  }

  private ensureCanUpdate(usuario: UsuarioAutenticado): void {
    if (
      !['administrador', 'administrador financiero', 'asesor'].includes(
        usuario?.roles?.nombre,
      )
    ) {
      throw new ForbiddenException(
        'No tienes permiso para actualizar contratos',
      );
    }
    if (!usuario.activo) {
      throw new ForbiddenException('La cuenta del usuario no está activa');
    }
  }

  private ensureValidDateRange(fechaDesde?: Date, fechaHasta?: Date): void {
    if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
      throw new BadRequestException(
        'fecha_desde no puede ser posterior a fecha_hasta',
      );
    }
  }

  private handlePrismaError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException(
          'El contrato entra en conflicto con una restricción única de la base de datos',
        );
      }
      if (error.code === 'P2010' && error.meta?.code === '23505') {
        throw new ConflictException('El folio contractual ya existe');
      }
      if (error.code === 'P2003') {
        throw new BadRequestException(
          'Una relación indicada para el contrato no existe',
        );
      }
      if (error.code === 'P2025') {
        throw new NotFoundException('Contrato no encontrado');
      }
      if (error.code === 'P2000') {
        throw new BadRequestException(
          'Uno o más campos exceden la longitud permitida',
        );
      }
    }
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === '23505'
    ) {
      throw new ConflictException('El folio contractual ya existe');
    }
    throw error;
  }
}
