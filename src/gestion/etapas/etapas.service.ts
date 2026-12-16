import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  NotImplementedException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { fechaLocal, Reloj } from '../../common/fechas';
import { Prisma } from '../../generated/prisma/client';
import { reabrirAvisoAtendido } from '../avisos/alerta';
import {
  clienteAccesible,
  exigirAsesor,
  UsuarioEtapas,
} from './acceso-cliente';
import { CambiarEstatusDto } from './dto/cambiar-estatus.dto';
import { CreateEtapaTramiteDto } from './dto/create-etapa-tramite.dto';
import {
  EstatusTramiteRespuesta,
  EtapasClienteRespuesta,
  EtapaTramiteRespuesta,
  HistorialEtapaRespuesta,
} from './dto/etapas-respuesta.dto';
import { copiarCorreccionesAlCliente } from '../tramites/aplicar-correcciones';
import {
  AvanceInvalidoError,
  calcularAvance,
  esReactivacion,
  NombreEstatus,
} from './reglas-avance';

const PASO_CORRECCION_DATOS = 2;
const CLIENTE_PAUSADO = 'El cliente está pausado.';
const ETAPA_NO_ENCONTRADA = 'Etapa no encontrada.';

const fechaATexto = (fecha: Date | null): string | null =>
  fecha ? fecha.toISOString().slice(0, 10) : null;
const textoAFecha = (texto: string): Date => new Date(`${texto}T00:00:00.000Z`);

type FilaEtapa = Omit<
  EtapaTramiteRespuesta,
  'fecha_compromiso' | 'fecha_completada'
> & {
  fecha_compromiso: Date | null;
  fecha_completada: Date | null;
};

// Las columnas date salen como AAAA-MM-DD (texto), igual que en el backend de Isaac.
export function aEtapaRespuesta<T extends FilaEtapa>(
  fila: T,
): Omit<T, 'fecha_compromiso' | 'fecha_completada'> & {
  fecha_compromiso: string | null;
  fecha_completada: string | null;
} {
  return {
    ...fila,
    fecha_compromiso: fechaATexto(fila.fecha_compromiso),
    fecha_completada: fechaATexto(fila.fecha_completada),
  };
}

@Injectable()
export class EtapasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reloj: Reloj,
  ) {}

  // Las etapas del cliente en orden de paso (0 a 15), con nombre del catálogo, y su avance global. La primera vez
  // que se consulta un cliente sin etapas se crean con asegurarEtapasDeCliente (no se hace relleno masivo y el alta
  // de clientes no cambia). Un cliente pausado se lee tal cual: no se le crean etapas al consultarlo.
  async listarEtapas(
    usuario: UsuarioEtapas,
    clienteId: string,
  ): Promise<EtapasClienteRespuesta> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    if (
      !cliente.pausado &&
      (await this.prisma.etapas_tramite.count({
        where: { cliente_id: cliente.id },
      })) === 0
    ) {
      await this.asegurarEtapasDeCliente(cliente.id);
    }
    const [filas, avanceGlobal] = await Promise.all([
      this.prisma.etapas_tramite.findMany({
        where: { cliente_id: cliente.id },
        include: {
          etapas_proceso: { select: { numero_paso: true, nombre: true } },
        },
        orderBy: { etapas_proceso: { numero_paso: 'asc' } },
      }),
      this.avanceGlobal(cliente.id),
    ]);
    const etapas = filas.map(({ etapas_proceso, ...etapa }) => ({
      ...aEtapaRespuesta(etapa),
      numero_paso: etapas_proceso.numero_paso,
      nombre: etapas_proceso.nombre,
    }));
    return { avance_global: avanceGlobal, etapas };
  }

  // Crea las etapas del cliente que falten: una por cada fila del catálogo etapas_proceso (con etapa_id del
  // catálogo, no con numero_paso), en estatus Por iniciar y con su avance fijo (10). Idempotente: si ya existen
  // todas no hace nada, y una carrera entre dos llamadas no duplica (único cliente_id + etapa_id con
  // skipDuplicates). Devuelve cuántas creó. Con `tx` (el cliente de una transacción de Prisma) trabaja dentro de esa
  // transacción en vez de usar la conexión normal: el alta del cliente la usa para que el cliente y sus etapas se
  // confirmen o se reviertan juntos. Sin `tx` se comporta como siempre.
  async asegurarEtapasDeCliente(
    clienteId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const db = tx ?? this.prisma;
    const [pasos, porIniciar, existentes] = await Promise.all([
      db.etapas_proceso.findMany({ select: { id: true } }),
      db.estatus_tramite.findFirst({ where: { nombre: 'Por iniciar' } }),
      db.etapas_tramite.findMany({
        where: { cliente_id: clienteId },
        select: { etapa_id: true },
      }),
    ]);
    const ya = new Set(existentes.map((e) => e.etapa_id));
    const faltantes = pasos.filter((p) => !ya.has(p.id));
    if (faltantes.length === 0) return 0;
    if (!porIniciar)
      throw new ConflictException('Falta el estatus de trámite "Por iniciar".');
    const resultado = await db.etapas_tramite.createMany({
      data: faltantes.map((p) => ({
        cliente_id: clienteId,
        etapa_id: p.id,
        estatus_id: porIniciar.id,
        avance_porcentaje: porIniciar.avance_porcentaje_fijo ?? 0,
      })),
      skipDuplicates: true,
    });
    return resultado.count;
  }

  // La ruta existe pero responde 501, igual que en Isaac: las etapas se crean con asegurarEtapasDeCliente.
  async crearEtapa(
    usuario: UsuarioEtapas,
    clienteId: string,
    _dto: CreateEtapaTramiteDto,
  ): Promise<never> {
    exigirAsesor(usuario);
    await clienteAccesible(this.prisma, usuario, clienteId);
    throw new NotImplementedException();
  }

  // Cambia el estatus y/o el avance de una etapa. La etapa, su fila de historial y la reapertura de avisos se
  // escriben en UNA transacción: si falla cualquiera, no queda ninguna. La fila de la etapa se bloquea para que dos
  // cambios simultáneos no se pisen. Solo un cambio de estatus genera fila de historial. Un cliente pausado no se
  // modifica (409).
  //
  // Regla D2 (aprobada por Gael): al pasar la etapa 2 (corrección de datos personales) a Finalizado se copian al cliente los datos
  // corregidos de las correcciones F2, en esta misma transacción (ver copiarCorreccionesAlCliente): si la copia falla, el cambio
  // de estatus se revierte también.
  async cambiarEstatus(
    usuario: UsuarioEtapas,
    clienteId: string,
    etapaTramiteId: string,
    dto: CambiarEstatusDto,
  ): Promise<EtapaTramiteRespuesta> {
    exigirAsesor(usuario);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    if (cliente.pausado) throw new ConflictException(CLIENTE_PAUSADO);

    const nombres = new Map<number, NombreEstatus>(
      (
        await this.prisma.estatus_tramite.findMany({
          select: { id: true, nombre: true },
        })
      ).map((e) => [e.id, e.nombre as NombreEstatus]),
    );
    const fila = await this.prisma.$transaction(async (tx) => {
      const bloqueada = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "etapas_tramite" WHERE "id" = ${etapaTramiteId}::uuid AND "cliente_id" = ${cliente.id}::uuid FOR UPDATE`,
      );
      if (bloqueada.length === 0)
        throw new NotFoundException(ETAPA_NO_ENCONTRADA);
      const etapa = await tx.etapas_tramite.findUniqueOrThrow({
        where: { id: etapaTramiteId },
      });

      const etapaProceso = await tx.etapas_proceso.findUnique({
        where: { id: etapa.etapa_id },
        select: { numero_paso: true },
      });

      const pasoModalidad = etapaProceso?.numero_paso;

      if (pasoModalidad === 5 || pasoModalidad === 6 || pasoModalidad === 7) {
        const aplicaciones = await tx.modalidades_aplicacion.findMany({
          where: { cliente_id: cliente.id },
          select: {
            aplica_m10: true,
            aplica_m40: true,
            aplica_m40r: true,
          },
          take: 2,
        });

        if (aplicaciones.length > 1) {
          throw new ConflictException(
            'El cliente tiene asignaciones de modalidades inconsistentes.',
          );
        }

        const aplicacion = aplicaciones[0];

        const aplica =
          pasoModalidad === 5
            ? aplicacion?.aplica_m10
            : pasoModalidad === 6
              ? aplicacion?.aplica_m40
              : aplicacion?.aplica_m40r;

        if (!aplica) {
          throw new ConflictException(
            'Esta modalidad no está asignada al cliente.',
          );
        }
      }

      const estatusNuevoId = dto.estatus_id ?? etapa.estatus_id;
      const nuevo = nombres.get(estatusNuevoId);
      const anterior = nombres.get(etapa.estatus_id);
      if (!nuevo || !anterior)
        throw new BadRequestException('El estatus indicado no existe.');
      const cambiaEstatus = estatusNuevoId !== etapa.estatus_id;
      const motivo = dto.motivo_rechazo?.trim();
      if (cambiaEstatus && nuevo === 'Bloqueado' && !motivo) {
        throw new BadRequestException('Bloqueado requiere motivo_rechazo.');
      }

      const cambios: Prisma.etapas_tramiteUncheckedUpdateInput = {
        actualizado_el: new Date(),
      };
      if (cambiaEstatus || dto.avance_porcentaje !== undefined) {
        try {
          cambios.avance_porcentaje = calcularAvance({
            estatusNuevo: nuevo,
            avancePrevio: etapa.avance_porcentaje,
            avanceSolicitado: dto.avance_porcentaje ?? undefined,
          });
        } catch (error) {
          if (error instanceof AvanceInvalidoError)
            throw new BadRequestException(error.message);
          throw error;
        }
      }
      if (dto.accion_a_realizar !== undefined)
        cambios.accion_a_realizar = dto.accion_a_realizar;
      if (dto.fecha_compromiso !== undefined) {
        cambios.fecha_compromiso =
          dto.fecha_compromiso === null
            ? null
            : textoAFecha(dto.fecha_compromiso);
      }
      if (cambiaEstatus) {
        cambios.estatus_id = estatusNuevoId;
        if (nuevo === 'Bloqueado') cambios.motivo_rechazo = motivo;
        if (nuevo === 'Finalizado')
          cambios.fecha_completada = textoAFecha(
            fechaLocal(this.reloj.ahora()),
          );
        if (esReactivacion(anterior, nuevo)) cambios.reactivado_en = new Date();
      }

      await tx.etapas_tramite.update({
        where: { id: etapa.id },
        data: cambios,
      });
      if (cambiaEstatus && nuevo === 'Finalizado') {
        const paso = await tx.etapas_proceso.findUnique({
          where: { id: etapa.etapa_id },
          select: { numero_paso: true },
        });
        if (paso?.numero_paso === PASO_CORRECCION_DATOS)
          await copiarCorreccionesAlCliente(tx, cliente.id);
      }
      // Un compromiso movido a un día cuya alerta ya existía y estaba atendida la deja pendiente otra vez.
      if (
        dto.fecha_compromiso &&
        dto.fecha_compromiso !== fechaATexto(etapa.fecha_compromiso)
      ) {
        await reabrirAvisoAtendido(
          tx,
          { etapaTramiteId: etapa.id },
          dto.fecha_compromiso,
        );
      }
      if (cambiaEstatus) {
        await tx.etapas_tramite_historial.create({
          data: {
            etapa_tramite_id: etapa.id,
            estatus_anterior_id: etapa.estatus_id,
            estatus_nuevo_id: estatusNuevoId,
            motivo_rechazo: nuevo === 'Bloqueado' ? (motivo ?? null) : null,
            cambiado_por: usuario.id,
            fecha_cambio: new Date(),
          },
        });
      }
      return tx.etapas_tramite.findUniqueOrThrow({ where: { id: etapa.id } });
    });
    return aEtapaRespuesta(fila);
  }

  // Promedio simple del avance de las etapas del cliente, sin contar las No aplica (categoría no_aplica). Sin
  // etapas que cuenten, 0. Se redondea al entero más cercano.
  async avanceGlobal(clienteId: string): Promise<number> {
    const filas = await this.prisma.$queryRaw<
      Array<{ promedio: number | null }>
    >(
      Prisma.sql`SELECT AVG(et.avance_porcentaje)::float8 AS promedio
                   FROM etapas_tramite et
                   JOIN estatus_tramite es ON es.id = et.estatus_id
                  WHERE et.cliente_id = ${clienteId}::uuid AND es.categoria <> 'no_aplica'`,
    );
    return Math.round(Number(filas[0]?.promedio ?? 0));
  }

  // Solo lectura: el historial es una bitácora y no se modifica ni se elimina por ninguna vía. Se puede consultar
  // aunque el cliente esté pausado.
  async listarHistorial(
    usuario: UsuarioEtapas,
    clienteId: string,
    etapaTramiteId: string,
  ): Promise<HistorialEtapaRespuesta[]> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    const existe = await this.prisma.etapas_tramite.findFirst({
      where: { id: etapaTramiteId, cliente_id: cliente.id },
      select: { id: true },
    });
    if (!existe) throw new NotFoundException(ETAPA_NO_ENCONTRADA);
    return this.prisma.etapas_tramite_historial.findMany({
      where: { etapa_tramite_id: etapaTramiteId },
      orderBy: [{ fecha_cambio: 'asc' }, { id: 'asc' }],
    });
  }

  // Como en Isaac, el catálogo de etapas responde 501.
  async listarCatalogoEtapas(): Promise<never> {
    throw new NotImplementedException();
  }

  // Catálogo: la lista completa de la tabla, ordenada por id.
  listarEstatus(): Promise<EstatusTramiteRespuesta[]> {
    return this.prisma.estatus_tramite.findMany({
      select: {
        id: true,
        nombre: true,
        descripcion: true,
        categoria: true,
        avance_porcentaje_fijo: true,
        avance_editable: true,
        avance_min: true,
        avance_max: true,
      },
      orderBy: { id: 'asc' },
    });
  }
}
