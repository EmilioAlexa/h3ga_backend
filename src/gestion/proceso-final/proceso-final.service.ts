import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, categoria_tramite } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { Reloj, fechaLocal } from '../../common/fechas';
import { reabrirAvisoAtendido } from '../avisos/alerta';
import { QueryProcesoFinalClientesDto } from './dto/query-proceso-final-clientes.dto';
import { UpdateProcesoFinalEtapaDto } from './dto/update-proceso-final-etapa.dto';
import { UpsertProcesoFinalDatosInstitucionalesDto } from './dto/upsert-proceso-final-datos-institucionales.dto';

const PASO_INICIAL_PROCESO_FINAL = 8;
const PASO_FINAL_PROCESO_FINAL = 14;
const ESTATUS_POR_INICIAR = 2;
const ESTATUS_EN_PROCESO = new Set([3, 4, 5]);
const ESTATUS_FINALIZADO = 6;
const ESTATUS_EXCEPCION = new Set([7, 8, 9]);

const etapaSelect = {
  id: true,
  cliente_id: true,
  estatus_id: true,
  avance_porcentaje: true,
  accion_a_realizar: true,
  fecha_compromiso: true,
  fecha_completada: true,
  reactivado_en: true,
  motivo_rechazo: true,
  actualizado_el: true,
  etapas_proceso: { select: { id: true, numero_paso: true, nombre: true } },
  estatus_tramite: { select: { id: true, nombre: true, categoria: true } },
  pension_final_datos_tramite: true,
  documentos: {
    where: { eliminado_en: null },
    select: {
      id: true,
      cliente_id: true,
      tipo_documento_id: true,
      nombre_archivo_original: true,
      mime_type: true,
      estatus: true,
      numero_referencia: true,
      fecha_carga: true,
      observaciones: true,
      tipo_documento: { select: { nombre: true } },
    },
    orderBy: { fecha_carga: 'desc' as const },
  },
} satisfies Prisma.etapas_tramiteSelect;

export interface UsuarioProcesoFinal {
  id: string;
  roles: { nombre: string };
}

@Injectable()
export class ProcesoFinalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reloj: Reloj = new Reloj(),
  ) {}

  async findClientes(
    query: QueryProcesoFinalClientesDto,
    user: UsuarioProcesoFinal,
  ) {
    this.assertAsesor(user);
    // La selección de tarjetas se filtra por una etapa, pero el progreso se calcula
    // con todas las etapas del Proceso Final que correspondan al cliente.
    const etapaFiltro: Prisma.etapas_tramiteWhereInput = {
      etapas_proceso: {
        numero_paso: query.etapa_paso ? query.etapa_paso : { in: [8, 9, 10] },
      },
      estatus_tramite: {
        is: {
          categoria: {
            not: 'no_aplica',
          },
        },
      },
      ...(query.estatus_id ? { estatus_id: query.estatus_id } : {}),
    };
    const terminos = query.q?.split(/\s+/).filter(Boolean) ?? [];
    const where: Prisma.clientesWhereInput = {
      asesor_id: user.id,
      etapas_tramite: { some: etapaFiltro },
      ...(terminos.length
        ? {
            AND: terminos.map((termino) => ({
              OR: [
                { nombre: { contains: termino, mode: 'insensitive' } },
                {
                  apellido_paterno: { contains: termino, mode: 'insensitive' },
                },
                {
                  apellido_materno: { contains: termino, mode: 'insensitive' },
                },
              ],
            })),
          }
        : {}),
    };
    const clientes = await this.prisma.clientes.findMany({
      where,
      select: {
        id: true,
        nombre: true,
        apellido_paterno: true,
        apellido_materno: true,
        fecha_ingreso: true,
        etapas_tramite: {
          where: this.whereEtapasProcesoFinal(),
          select: etapaSelect,
          orderBy: { etapas_proceso: { numero_paso: 'asc' } },
        },
      },
      orderBy: [{ apellido_paterno: 'asc' }, { nombre: 'asc' }, { id: 'asc' }],
    });
    let cards = clientes.map((cliente) => this.toClienteCard(cliente));

    // RF-35: filtro por estado general del Proceso Final (antes de ordenar/paginar).
    if (query.estado) {
      cards = cards.filter((card) => card.estado === query.estado);
    }

    if (query.orden === 'compromiso') {
      cards.sort(
        (a, b) =>
          this.dateSortKey(a.proximo_compromiso) -
          this.dateSortKey(b.proximo_compromiso),
      );
    } else if (query.orden === 'recientes' || query.orden === 'antiguos') {
      const dir = query.orden === 'recientes' ? -1 : 1;
      cards.sort((a, b) => {
        const aNull = a.fecha_ingreso == null;
        const bNull = b.fecha_ingreso == null;
        if (aNull !== bNull) return aNull ? 1 : -1; // nulls siempre al final
        const diff = (a.fecha_ingreso?.getTime() ?? 0) - (b.fecha_ingreso?.getTime() ?? 0);
        if (diff !== 0) return diff * dir;
        return (
          a.nombre.localeCompare(b.nombre, 'es') ||
          a.cliente_id.localeCompare(b.cliente_id)
        );
      });
    }

    const total = cards.length;
    const offset = (query.page - 1) * query.limit;
    return {
      data: cards.slice(offset, offset + query.limit),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async findIndicadores(user: UsuarioProcesoFinal) {
    this.assertAsesor(user);

    const base: Prisma.etapas_tramiteWhereInput = {
      clientes: {
        asesor_id: user.id,
        etapas_tramite: {
          some: {
            etapas_proceso: {
              numero_paso: { in: [8, 9, 10] },
            },
            estatus_tramite: {
              is: {
                categoria: { not: 'no_aplica' },
              },
            },
          },
        },
      },
      ...this.whereEtapasProcesoFinal(),
    };

    const noAplica = {
      estatus_tramite: {
        is: {
          categoria: 'no_aplica' as categoria_tramite,
        },
      },
    };

    const hoy = fechaLocal(this.reloj.ahora());

    const [
      porIniciar,
      enProceso,
      finalizadas,
      restringidas,
      vencidasRows,
      programadosRows,
    ] = await Promise.all([
      this.prisma.etapas_tramite.count({
        where: {
          ...base,
          estatus_id: ESTATUS_POR_INICIAR,
        },
      }),

      this.prisma.etapas_tramite.count({
        where: {
          ...base,
          estatus_tramite: {
            is: { categoria: 'en_proceso' },
          },
        },
      }),

      this.prisma.etapas_tramite.count({
        where: {
          ...base,
          estatus_tramite: {
            is: { categoria: 'completado' },
          },
        },
      }),

      this.prisma.etapas_tramite.count({
        where: {
          ...base,
          estatus_id: { in: [7, 9] },
        },
      }),

      this.prisma.etapas_tramite.findMany({
        where: {
          ...base,
          NOT: [
            noAplica,
            {
              estatus_tramite: {
                is: { categoria: 'completado' },
              },
            },
            {
              estatus_id: 8,
            },
          ],
          fecha_compromiso: { not: null },
        },
        select: {
          id: true,
          fecha_compromiso: true,
        },
      }),

      this.prisma.etapas_tramite.findMany({
        where: {
          ...base,
          NOT: [
            noAplica,
            {
              estatus_tramite: {
                is: { categoria: 'completado' },
              },
            },
            {
              estatus_id: 8,
            },
          ],
          fecha_compromiso: { not: null },
        },
        select: {
          cliente_id: true,
          fecha_compromiso: true,
        },
      }),
    ]);

    const etapasConAccionesVencidas = vencidasRows.filter(
      (e) =>
        e.fecha_compromiso &&
        e.fecha_compromiso.toISOString().slice(0, 10) < hoy,
    ).length;

    const clientesConCompromisosProgramados = new Set(
      programadosRows
        .filter(
          (e) =>
            e.fecha_compromiso &&
            e.fecha_compromiso.toISOString().slice(0, 10) >= hoy,
        )
        .map((e) => e.cliente_id),
    ).size;

    return {
      etapas_por_iniciar: porIniciar,
      etapas_en_proceso: enProceso,
      etapas_finalizadas: finalizadas,
      etapas_restringidas: restringidas,
      etapas_con_acciones_vencidas: etapasConAccionesVencidas,
      clientes_con_compromisos_programados: clientesConCompromisosProgramados,
    };
  }

  async findCliente(clienteId: string, user: UsuarioProcesoFinal) {
    this.assertAsesor(user);
    const cliente = await this.prisma.clientes.findFirst({
      where: { id: clienteId, asesor_id: user.id },
      select: {
        id: true,
        nombre: true,
        apellido_paterno: true,
        apellido_materno: true,
        afore: { select: { id: true, nombre: true } },
        regimen_principal: { select: { id: true, nombre: true } },
        etapas_tramite: {
          where: this.whereEtapasProcesoFinal(),
          select: etapaSelect,
          orderBy: { etapas_proceso: { numero_paso: 'asc' } },
        },
      },
    });
    if (!cliente)
      throw new NotFoundException(
        'Cliente no encontrado o fuera de tu alcance',
      );
    return {
      ...cliente,
      etapas: cliente.etapas_tramite,
      compromisos: this.toCompromisos(cliente.etapas_tramite),
    };
  }

  async findEtapa(
    clienteId: string,
    etapaId: string,
    user: UsuarioProcesoFinal,
  ) {
    this.assertAsesor(user);
    return this.findEtapaAutorizada(clienteId, etapaId, user);
  }

  async findDocumentos(
    clienteId: string,
    etapaId: string,
    user: UsuarioProcesoFinal,
  ) {
    const etapa = await this.findEtapaAutorizada(clienteId, etapaId, user);
    const cliente = await this.prisma.clientes.findUnique({
      where: { id: clienteId },
      select: {
        id: true,
        nombre: true,
        apellido_paterno: true,
        apellido_materno: true,
      },
    });
    const nombreCompleto = cliente
      ? [cliente.nombre, cliente.apellido_paterno, cliente.apellido_materno]
          .filter(Boolean)
          .join(' ')
      : '';
    return etapa.documentos.map((doc) => ({
      ...doc,
      etapa_tramite_id: etapa.id,
      cliente: { id: clienteId, nombre_completo: nombreCompleto },
      fase: {
        id: etapa.id,
        numero_paso: etapa.etapas_proceso.numero_paso,
        nombre: etapa.etapas_proceso.nombre,
      },
      tipo_documento: {
        id: doc.tipo_documento_id,
        nombre: doc.tipo_documento.nombre,
      },
      archivo: {
        nombre: doc.nombre_archivo_original,
        mime_type: doc.mime_type,
        disponible: true,
      },
    }));
  }

  async findDatosInstitucionales(
    clienteId: string,
    etapaId: string,
    user: UsuarioProcesoFinal,
  ) {
    const etapa = await this.findEtapaAutorizada(clienteId, etapaId, user);
    return etapa.pension_final_datos_tramite;
  }

  async findCompromisos(user: UsuarioProcesoFinal) {
    this.assertAsesor(user);
    const etapas = await this.prisma.etapas_tramite.findMany({
      where: {
        clientes: {
          asesor_id: user.id,
          // Mismo universo PF del listado/indicadores: clientes con al menos una fase F8-F10 aplicable.
          etapas_tramite: {
            some: {
              etapas_proceso: { numero_paso: { in: [8, 9, 10] } },
              estatus_tramite: { is: { categoria: { not: 'no_aplica' } } },
            },
          },
        },
        ...this.whereEtapasProcesoFinal(),
        fecha_compromiso: { not: null },
      },
      select: {
        id: true,
        cliente_id: true,
        fecha_compromiso: true,
        accion_a_realizar: true,
        estatus_tramite: {
          select: { id: true, nombre: true, categoria: true },
        },
        etapas_proceso: { select: { numero_paso: true, nombre: true } },
        clientes: {
          select: {
            id: true,
            nombre: true,
            apellido_paterno: true,
            apellido_materno: true,
          },
        },
      },
      orderBy: { fecha_compromiso: 'asc' },
    });
    return this.toCompromisos(etapas);
  }

  async findCompromisosCliente(clienteId: string, user: UsuarioProcesoFinal) {
    this.assertAsesor(user);
    await this.assertClienteAutorizado(clienteId, user);
    const etapas = await this.prisma.etapas_tramite.findMany({
      where: {
        cliente_id: clienteId,
        ...this.whereEtapasProcesoFinal(),
        fecha_compromiso: { not: null },
      },
      select: {
        id: true,
        cliente_id: true,
        fecha_compromiso: true,
        accion_a_realizar: true,
        estatus_tramite: {
          select: { id: true, nombre: true, categoria: true },
        },
        etapas_proceso: { select: { numero_paso: true, nombre: true } },
      },
      orderBy: { fecha_compromiso: 'asc' },
    });
    return this.toCompromisos(etapas);
  }

  async findCobranzaFinal(clienteId: string, user: UsuarioProcesoFinal) {
    this.assertAsesor(user);
    await this.assertClienteAutorizado(clienteId, user);
    const etapaCobranza = await this.prisma.etapas_tramite.findFirst({
      where: { cliente_id: clienteId, etapas_proceso: { numero_paso: 14 } },
      select: etapaSelect,
    });
    if (!etapaCobranza)
      throw new NotFoundException(
        'La etapa de cobranza final no existe para el cliente',
      );

    const contratos = await this.prisma.contratos.findMany({
      where: { cliente_id: clienteId, asesor_id: user.id },
      select: {
        id: true,
        folio: true,
        monto_total_pactado: true,
        fecha_contrato: true,
        fecha_termino_estimada: true,
        plazo_indefinido: true,
        servicios: { select: { id: true, nombre: true, codigo_folio: true } },
        estados_contratos: { select: { id: true, nombre: true } },
      },
      orderBy: [{ fecha_contrato: 'desc' }, { id: 'desc' }],
    });

    const pagos = await this.prisma.pagos.findMany({
      where: {
        contratos: { is: { cliente_id: clienteId, asesor_id: user.id } },
      },
      select: {
        id: true,
        monto: true,
        fecha_pago: true,
        fecha_registro: true,
        referencia_pago: true,
        folio_recibo: true,
        observaciones: true,
        estados_pago: { select: { id: true, nombre: true } },
        formas_pago: { select: { id: true, nombre: true } },
        contratos: {
          select: {
            id: true,
            folio: true,
            servicio_id: true,
            monto_total_pactado: true,
            servicios: {
              select: { id: true, nombre: true, codigo_folio: true },
            },
            estados_contratos: { select: { id: true, nombre: true } },
          },
        },
      },
      orderBy: [
        { fecha_pago: 'desc' },
        { fecha_registro: 'desc' },
        { id: 'desc' },
      ],
    });

    // Regla Finanzas (fuente de verdad): pagos contabilizados = estado "Validado" únicamente.
    // Verificado en src/finanzas/pagos-programados/scheduled-payment-balance.ts (solo Validado)
    // y src/finanzas/reportes/reportes.service.ts (STATE_VALIDATED = 'Validado').
    const pagosNormalizados = pagos.map((pago) => {
      const estadoNombre = pago.estados_pago?.nombre ?? null;
      const estadoNormalizado = this.normalizarEstado(estadoNombre);
      const contabiliza = estadoNormalizado === 'validado';
      const monto = this.decimalMoney(pago.monto);
      return {
        id: pago.id,
        contrato_id: pago.contratos.id,
        contrato: {
          id: pago.contratos.id,
          folio: pago.contratos.folio,
          servicio: pago.contratos.servicios,
          estado: pago.contratos.estados_contratos,
        },
        monto: this.moneyToString(monto),
        fecha_pago: pago.fecha_pago,
        fecha_registro: pago.fecha_registro,
        referencia_pago: pago.referencia_pago,
        folio_recibo: pago.folio_recibo,
        observaciones: pago.observaciones,
        estado_pago: pago.estados_pago,
        forma_pago: pago.formas_pago,
        contabiliza_para_cobranza: contabiliza,
      };
    });

    const pagosPorContrato = new Map<string, typeof pagosNormalizados>();
    for (const pago of pagosNormalizados) {
      const list = pagosPorContrato.get(pago.contrato_id) ?? [];
      list.push(pago);
      pagosPorContrato.set(pago.contrato_id, list);
    }

    const contratosResumen = contratos.map((contrato) => {
      const pagosContrato = pagosPorContrato.get(contrato.id) ?? [];
      const pagosContabilizados = pagosContrato.filter(
        (p) => p.contabiliza_para_cobranza,
      );
      const totalPagado = pagosContabilizados.reduce(
        (acc, p) => acc.plus(new Prisma.Decimal(p.monto)),
        new Prisma.Decimal(0),
      );
      const totalContratadoDec = this.decimalMoneyOrNull(
        contrato.monto_total_pactado,
      );
      const totalContratadoValido =
        this.esMontoContratadoValido(totalContratadoDec);
      const saldoPendiente = totalContratadoValido
        ? totalPagado.gte(totalContratadoDec!)
          ? new Prisma.Decimal(0)
          : totalContratadoDec!.minus(totalPagado)
        : null;
      const porcentajeCobranza =
        totalContratadoValido && totalContratadoDec!.gt(0)
          ? Number(
              Prisma.Decimal.min(totalPagado, totalContratadoDec!)
                .div(totalContratadoDec!)
                .mul(100)
                .toFixed(2),
            )
          : null;
      const ultimoPago =
        pagosContabilizados
          .map((p) => p.fecha_pago ?? p.fecha_registro)
          .filter((d): d is Date => d instanceof Date)
          .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      return {
        contrato_id: contrato.id,
        folio: contrato.folio,
        servicio: contrato.servicios,
        estado_contrato: contrato.estados_contratos,
        fecha_contrato: contrato.fecha_contrato,
        fecha_termino_estimada: contrato.fecha_termino_estimada,
        plazo_indefinido: contrato.plazo_indefinido,
        total_contratado: totalContratadoDec
          ? this.moneyToString(totalContratadoDec)
          : null,
        total_pagado: this.moneyToString(totalPagado),
        saldo_pendiente: saldoPendiente
          ? this.moneyToString(saldoPendiente)
          : saldoPendiente === null
            ? null
            : '0.00',
        porcentaje_cobranza: porcentajeCobranza,
        ultimo_pago: ultimoPago,
        numero_pagos: pagosContrato.length,
        numero_pagos_contabilizados: pagosContabilizados.length,
        tiene_sobrepago: totalContratadoValido
          ? totalPagado.gt(totalContratadoDec!)
          : false,
        monto_contratado_evaluable: totalContratadoValido,
      };
    });

    const contratosConTotal = contratosResumen.filter(
      (c) => c.monto_contratado_evaluable,
    );
    const totalContratadoGlobal = contratosConTotal.length
      ? contratosConTotal.reduce(
          (acc, c) => acc.plus(new Prisma.Decimal(c.total_contratado!)),
          new Prisma.Decimal(0),
        )
      : null;
    const totalPagadoGlobal = contratosResumen.reduce(
      (acc, c) => acc.plus(new Prisma.Decimal(c.total_pagado)),
      new Prisma.Decimal(0),
    );
    const saldoGlobal =
      totalContratadoGlobal === null
        ? null
        : totalPagadoGlobal.gte(totalContratadoGlobal)
          ? new Prisma.Decimal(0)
          : totalContratadoGlobal.minus(totalPagadoGlobal);
    const porcentajeGlobal =
      totalContratadoGlobal && totalContratadoGlobal.gt(0)
        ? Number(
            Prisma.Decimal.min(totalPagadoGlobal, totalContratadoGlobal)
              .div(totalContratadoGlobal)
              .mul(100)
              .toFixed(2),
          )
        : null;
    const ultimoPagoGlobal =
      contratosResumen
        .map((c) => c.ultimo_pago)
        .filter((d): d is Date => d instanceof Date)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    const estadoFinanciero = this.clasificarEstadoFinanciero({
      totalContratado: totalContratadoGlobal
        ? Number(totalContratadoGlobal.toString())
        : null,
      totalPagado: Number(totalPagadoGlobal.toString()),
      saldoPendiente: saldoGlobal
        ? Number(saldoGlobal.toString())
        : saldoGlobal === null
          ? null
          : 0,
      contratosSinTotal: contratosResumen.length - contratosConTotal.length,
      tienePagos: pagosNormalizados.length > 0,
      tieneContratos: contratosResumen.length > 0,
    });

    const limitaciones = [
      'El modelo actual no vincula pagos individuales con la etapa de cobranza final (F14); no se atribuyen pagos al cierre por etapa.',
      'Los montos se calculan con contratos del cliente asignados al asesor autenticado y pagos registrados en esos contratos.',
      'Total pagado/abonado contabiliza únicamente pagos con estado Validado (regla Finanzas: scheduled-payment-balance.ts y reportes.service.ts). Pagos en otros estados se muestran en historial pero no se suman.',
      'Si un contrato no tiene monto_total_pactado o el monto no es evaluable (nulo/negativo/inválido), su saldo/porcentaje no es determinable y se reporta como no disponible.',
      'Si existen pagos validados mayores al total contratado, el saldo se reporta en 0 y se marca sobrepago; el excedente no se atribuye a F14.',
    ];
    return {
      etapa: etapaCobranza,
      identificacion_cobranza_final: false,
      alcance: 'informacion_financiera_general_cliente',
      // compatibilidad con contrato previo
      limitacion: limitaciones[0],
      limitaciones,
      resumen_financiero: {
        total_contratado: totalContratadoGlobal
          ? this.moneyToString(totalContratadoGlobal)
          : null,
        total_pagado: this.moneyToString(totalPagadoGlobal),
        saldo_pendiente: saldoGlobal
          ? this.moneyToString(saldoGlobal)
          : saldoGlobal === null
            ? null
            : '0.00',
        porcentaje_cobranza: porcentajeGlobal,
        estado_financiero: estadoFinanciero,
        ultimo_pago: ultimoPagoGlobal,
        numero_contratos: contratosResumen.length,
        numero_contratos_con_total_definido: contratosConTotal.length,
        numero_contratos_sin_total_definido:
          contratosResumen.length - contratosConTotal.length,
        numero_pagos: pagosNormalizados.length,
        numero_pagos_contabilizados: pagosNormalizados.filter(
          (p) => p.contabiliza_para_cobranza,
        ).length,
      },
      contratos: contratosResumen,
      pagos: pagosNormalizados,
      reglas_calculo: {
        total_contratado:
          'Suma de contratos.monto_total_pactado evaluables (no nulos, finitos, >= 0) de contratos del cliente asignados al asesor autenticado. Contratos sin monto evaluable no aportan total y su saldo/porcentaje queda no disponible (criterio consistente con contratos-resumen de Finanzas).',
        total_pagado:
          'Suma de pagos.monto con estado_pago = Validado (comparación normalizada). Regla tomada de Finanzas: scheduled-payment-balance.ts y reportes.service.ts (STATE_VALIDATED).',
        saldo_pendiente:
          'max(total_contratado - total_pagado_validado, 0) cuando existe total_contratado evaluable; null cuando no es determinable. Sobrepago no genera saldo negativo.',
        porcentaje_cobranza:
          '(min(total_pagado_validado, total_contratado) / total_contratado) * 100, redondeado a 2 decimales; null cuando total_contratado es null o 0.',
        estado_financiero:
          'Pagado cuando saldo_pendiente es 0 y existe total_contratado; Con saldo pendiente cuando saldo_pendiente > 0; Sin contratos/pagos registrados cuando no hay datos; No determinable cuando falta total_contratado evaluable.',
        ultimo_pago:
          'Fecha más reciente entre pagos validados usando fecha_pago y, si falta, fecha_registro.',
        alcance:
          'Consulta financiera general del cliente (solo lectura). No existe relación pago->etapa F14 en el modelo actual.',
      },
    };
  }
  async updateEtapa(
    clienteId: string,
    etapaId: string,
    dto: UpdateProcesoFinalEtapaDto,
    user: UsuarioProcesoFinal,
  ) {
    this.assertAsesor(user);
    if (Object.keys(dto).length === 0)
      throw new BadRequestException(
        'Debe proporcionar al menos un campo actualizable',
      );
    const etapa = await this.findEtapaAutorizada(clienteId, etapaId, user);
    const nuevoEstatusId = dto.estatus_id ?? etapa.estatus_id;
    const nuevoEstatus = await this.prisma.estatus_tramite.findUnique({
      where: { id: nuevoEstatusId },
    });
    if (!nuevoEstatus)
      throw new BadRequestException('El estatus indicado no existe');
    const cambioEstatus = nuevoEstatusId !== etapa.estatus_id;
    const data: Prisma.etapas_tramiteUpdateInput = {
      actualizado_el: new Date(),
    };

    if (dto.accion_a_realizar !== undefined)
      data.accion_a_realizar = this.nullableText(dto.accion_a_realizar);
    if (dto.fecha_compromiso !== undefined)
      data.fecha_compromiso = this.toDate(dto.fecha_compromiso);

    if (cambioEstatus && etapa.estatus_id === ESTATUS_FINALIZADO && nuevoEstatusId !== ESTATUS_FINALIZADO) {
      // Al reabrir una etapa finalizada, la fecha de finalización ya no aplica.
      data.fecha_completada = null;
    }

    if (nuevoEstatusId === ESTATUS_POR_INICIAR) {
      data.avance_porcentaje = 10;
    } else if (ESTATUS_EN_PROCESO.has(nuevoEstatusId)) {
      if (dto.avance_porcentaje !== undefined) {
        this.assertRangoProceso(dto.avance_porcentaje);
        data.avance_porcentaje = dto.avance_porcentaje;
      }
    } else if (nuevoEstatusId === ESTATUS_FINALIZADO) {
      data.avance_porcentaje = 100;
      data.fecha_completada = new Date();
    } else if (
      ESTATUS_EXCEPCION.has(nuevoEstatusId) &&
      dto.avance_porcentaje !== undefined
    ) {
      throw new BadRequestException(
        'No se permite modificar el avance en un estado de excepción',
      );
    } else if (dto.avance_porcentaje !== undefined) {
      throw new BadRequestException(
        'El avance no es editable para el estatus indicado',
      );
    }

    if (nuevoEstatusId === 7) {
      const motivo = this.nullableText(
        dto.motivo_rechazo ?? etapa.motivo_rechazo,
      );
      if (!motivo)
        throw new BadRequestException(
          'El motivo de rechazo es obligatorio al bloquear una etapa',
        );
      data.motivo_rechazo = motivo;
    } else if (dto.motivo_rechazo !== undefined || cambioEstatus) {
      data.motivo_rechazo = null;
    }
    if (
      cambioEstatus &&
      ESTATUS_EXCEPCION.has(etapa.estatus_id) &&
      !ESTATUS_EXCEPCION.has(nuevoEstatusId)
    ) {
      data.reactivado_en = new Date();
    }
    if (cambioEstatus)
      data.estatus_tramite = { connect: { id: nuevoEstatusId } };

    return this.prisma.$transaction(async (tx) => {
      const actualizada = await tx.etapas_tramite.update({
        where: { id: etapaId },
        data,
        select: etapaSelect,
      });
      // Un compromiso movido a un día cuya alerta ya existía y estaba atendida la deja pendiente otra vez;
      // el cambio de fecha y la reapertura van en la misma transacción.
      const fechaNueva = data.fecha_compromiso;
      if (
        fechaNueva instanceof Date &&
        fechaNueva.getTime() !== etapa.fecha_compromiso?.getTime()
      ) {
        await reabrirAvisoAtendido(
          tx,
          { etapaTramiteId: etapaId },
          fechaNueva.toISOString().slice(0, 10),
        );
      }
      if (cambioEstatus) {
        await tx.etapas_tramite_historial.create({
          data: {
            etapa_tramite_id: etapaId,
            estatus_anterior_id: etapa.estatus_id,
            estatus_nuevo_id: nuevoEstatusId,
            motivo_rechazo:
              nuevoEstatusId === 7 ? (data.motivo_rechazo as string) : null,
            cambiado_por: user.id,
          },
        });
      }
      return actualizada;
    });
  }

  async upsertDatosInstitucionales(
    clienteId: string,
    etapaId: string,
    dto: UpsertProcesoFinalDatosInstitucionalesDto,
    user: UsuarioProcesoFinal,
  ) {
    this.assertAsesor(user);
    await this.findEtapaAutorizada(clienteId, etapaId, user);
    const data = {
      ...(dto.institucion !== undefined
        ? { institucion: this.nullableText(dto.institucion) }
        : {}),
      ...(dto.folio_institucional !== undefined
        ? { folio_institucional: this.nullableText(dto.folio_institucional) }
        : {}),
      ...(dto.numero_expediente !== undefined
        ? { numero_expediente: this.nullableText(dto.numero_expediente) }
        : {}),
      ...(dto.fecha_solicitud !== undefined
        ? { fecha_solicitud: this.toDate(dto.fecha_solicitud) }
        : {}),
      ...(dto.fecha_resolucion !== undefined
        ? { fecha_resolucion: this.toDate(dto.fecha_resolucion) }
        : {}),
      ...(dto.resultado_resolucion !== undefined
        ? { resultado_resolucion: this.nullableText(dto.resultado_resolucion) }
        : {}),
      ...(dto.observaciones !== undefined
        ? { observaciones: this.nullableText(dto.observaciones) }
        : {}),
      actualizado_el: new Date(),
    };
    return this.prisma.pension_final_datos_tramite.upsert({
      where: { etapa_tramite_id: etapaId },
      create: { etapa_tramite_id: etapaId, ...data },
      update: data,
    });
  }

  private whereEtapasProcesoFinal(): Prisma.etapas_tramiteWhereInput {
    return {
      etapas_proceso: {
        numero_paso: {
          gte: PASO_INICIAL_PROCESO_FINAL,
          lte: PASO_FINAL_PROCESO_FINAL,
        },
      },
    };
  }

  private assertAsesor(user: UsuarioProcesoFinal) {
    if (user.roles?.nombre !== 'asesor')
      throw new ForbiddenException('Solo el asesor puede operar Proceso Final');
  }

  private async assertClienteAutorizado(
    clienteId: string,
    user: UsuarioProcesoFinal,
  ) {
    const cliente = await this.prisma.clientes.findFirst({
      where: { id: clienteId, asesor_id: user.id },
      select: { id: true },
    });
    if (!cliente)
      throw new NotFoundException(
        'Cliente no encontrado o fuera de tu alcance',
      );
  }

  private async findEtapaAutorizada(
    clienteId: string,
    etapaId: string,
    user: UsuarioProcesoFinal,
  ) {
    const etapa = await this.prisma.etapas_tramite.findFirst({
      where: {
        id: etapaId,
        cliente_id: clienteId,
        clientes: { asesor_id: user.id },
        ...this.whereEtapasProcesoFinal(),
      },
      select: etapaSelect,
    });
    if (!etapa)
      throw new NotFoundException('Etapa no encontrada o fuera de tu alcance');
    return etapa;
  }

  private calcularEstadoGeneral(
    etapas: Array<{
      estatus_tramite: {
        id: number;
        categoria: categoria_tramite;
      };
    }>,
  ): 'Pendiente' | 'En proceso' | 'Finalizado' | 'Cancelado' | null {
    const aplicables = etapas.filter(
      (etapa) => etapa.estatus_tramite.categoria !== 'no_aplica',
    );

    if (aplicables.length === 0) {
      return null;
    }

    const estados = aplicables.map((etapa) => etapa.estatus_tramite.id);

    if (estados.every((id) => id === 8)) {
      return 'Cancelado';
    }

    if (
      estados.every((id) => id === 6 || id === 8) &&
      estados.some((id) => id === 6)
    ) {
      return 'Finalizado';
    }

    if (estados.every((id) => id === 2)) {
      return 'Pendiente';
    }

    return 'En proceso';
  }

  private toClienteCard(cliente: {
    id: string;
    nombre: string;
    apellido_paterno: string;
    apellido_materno: string | null;
    fecha_ingreso: Date | null;
    etapas_tramite: Array<{
      avance_porcentaje: number;
      fecha_compromiso: Date | null;
      actualizado_el: Date | null;
      estatus_tramite: {
        id: number;
        nombre: string;
        categoria: categoria_tramite;
      };
      etapas_proceso: {
        numero_paso: number;
        nombre: string;
      };
    }>;
  }) {
    const etapasContables = cliente.etapas_tramite.filter(
      (etapa) => etapa.estatus_tramite.categoria !== 'no_aplica',
    );
    const fasesActivas = etapasContables
      .filter((etapa) => [8, 9, 10].includes(etapa.etapas_proceso?.numero_paso))
      .map((etapa) => ({
        numero_paso: etapa.etapas_proceso!.numero_paso,
        nombre: etapa.etapas_proceso!.nombre,
        estatus: etapa.estatus_tramite.nombre,
      }));
    const completadas = etapasContables.filter(
      (etapa) => etapa.estatus_tramite.categoria === 'completado',
    ).length;
    const avance = etapasContables.length
      ? Math.round(
          etapasContables.reduce(
            (total, etapa) => total + etapa.avance_porcentaje,
            0,
          ) / etapasContables.length,
        )
      : null;
    const proximo =
      cliente.etapas_tramite
        .filter(
          (etapa) =>
            etapa.fecha_compromiso &&
            etapa.estatus_tramite.categoria !== 'completado' &&
            etapa.estatus_tramite.categoria !== 'no_aplica',
        )
        .map((etapa) => etapa.fecha_compromiso!)
        .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

    const ultimaActualizacion =
      etapasContables
        .map((etapa) => etapa.actualizado_el)
        .filter((fecha): fecha is Date => fecha !== null)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    return {
      cliente_id: cliente.id,
      fases_activas: fasesActivas,
      fecha_ingreso: cliente.fecha_ingreso,
      ultima_actualizacion: ultimaActualizacion,
      nombre: [
        cliente.nombre,
        cliente.apellido_paterno,
        cliente.apellido_materno,
      ]
        .filter(Boolean)
        .join(' '),
      etapas_aplicables: etapasContables.length,
      etapas_completadas: completadas,
      estado: this.calcularEstadoGeneral(cliente.etapas_tramite),
      avance_porcentaje: avance,
      proximo_compromiso: proximo,
    };
  }

  private toCompromisos(
    etapas: Array<{
      id: string;
      cliente_id: string;
      fecha_compromiso: Date | null;
      accion_a_realizar: string | null;
      estatus_tramite: {
        id: number;
        nombre: string;
        categoria: categoria_tramite;
      };
      etapas_proceso: { numero_paso: number; nombre: string };
      clientes?: {
        id: string;
        nombre: string;
        apellido_paterno: string;
        apellido_materno: string | null;
      };
    }>,
  ) {
    return etapas
      .filter(
        (etapa) =>
          etapa.fecha_compromiso &&
          etapa.estatus_tramite.categoria !== 'completado' &&
          etapa.estatus_tramite.categoria !== 'no_aplica',
      )
      .map((etapa) => ({
        etapa_tramite_id: etapa.id,
        cliente_id: etapa.cliente_id,
        cliente: etapa.clientes,
        etapa: etapa.etapas_proceso,
        estatus: etapa.estatus_tramite,
        accion_a_realizar: etapa.accion_a_realizar,
        fecha_compromiso: etapa.fecha_compromiso,
        clasificacion: this.clasificarCompromiso(etapa.fecha_compromiso!),
      }));
  }

  private clasificarCompromiso(fecha: Date): 'vencido' | 'hoy' | 'proximo' {
    const hoy = fechaLocal(this.reloj.ahora());
    const fechaTexto = fecha.toISOString().slice(0, 10);
    if (fechaTexto < hoy) return 'vencido';
    if (fechaTexto === hoy) return 'hoy';
    return 'proximo';
  }

  private dateSortKey(fecha: Date | null): number {
    return fecha?.getTime() ?? Number.MAX_SAFE_INTEGER;
  }

  private dateIngresoSortKey(fecha: Date | null): number {
    // null al final en ambos sentidos (más recientes/antiguos) para orden estable.
    return fecha?.getTime() ?? Number.MAX_SAFE_INTEGER;
  }

  private assertRangoProceso(avance: number) {
    if (avance < 20 || avance > 90)
      throw new BadRequestException(
        'El avance para un estado en proceso debe estar entre 20 y 90',
      );
  }

  private nullableText(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    return value.trim() || null;
  }

  private toDate(value: string | null): Date | null {
    return value === null ? null : new Date(`${value}T00:00:00.000Z`);
  }

  private decimalMoney(value: unknown): Prisma.Decimal {
    if (value instanceof Prisma.Decimal) return value;
    if (value === null || value === undefined) return new Prisma.Decimal(0);
    // Accept Prisma.Decimal-like objects (mocks/serialized) by using their string representation.
    if (typeof value === 'object') {
      const maybe = value as {
        toString?: () => string;
        toFixed?: (n?: number) => string;
      };
      const raw =
        typeof maybe.toFixed === 'function'
          ? maybe.toFixed(2)
          : maybe.toString?.();
      if (
        typeof raw === 'string' &&
        raw.length > 0 &&
        raw !== '[object Object]'
      ) {
        return new Prisma.Decimal(raw);
      }
    }
    return new Prisma.Decimal(
      value as ConstructorParameters<typeof Prisma.Decimal>[0],
    );
  }

  private decimalMoneyOrNull(value: unknown): Prisma.Decimal | null {
    if (value === null || value === undefined) return null;
    try {
      const dec = this.decimalMoney(value);
      if (!dec.isFinite()) return null;
      return dec;
    } catch {
      return null;
    }
  }

  private esMontoContratadoValido(value: Prisma.Decimal | null): boolean {
    if (value === null) return false;
    return value.isFinite() && !value.isNegative();
  }

  private moneyToString(value: Prisma.Decimal): string {
    return value.toFixed(2);
  }

  private normalizarEstado(nombre: string | null | undefined): string | null {
    if (!nombre) return null;
    return nombre
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
  }

  private clasificarEstadoFinanciero(input: {
    totalContratado: number | null;
    totalPagado: number;
    saldoPendiente: number | null;
    contratosSinTotal: number;
    tienePagos: boolean;
    tieneContratos: boolean;
  }):
    | 'pagado'
    | 'con_saldo_pendiente'
    | 'sin_contratos'
    | 'sin_pagos_registrados'
    | 'no_determinable' {
    if (!input.tieneContratos) return 'sin_contratos';
    if (!input.tienePagos) return 'sin_pagos_registrados';
    if (input.totalContratado === null || input.saldoPendiente === null)
      return 'no_determinable';
    if (input.saldoPendiente <= 0) return 'pagado';
    return 'con_saldo_pendiente';
  }
}
