import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { DIAS_ANTES_AVISO, fechaLocal, Reloj } from '../../common/fechas';
import { Prisma } from '../../generated/prisma/client';
import { alcanceClientes, CLIENTE_NO_PAUSADO, ROL_ASESOR, ROL_AUXILIAR, UsuarioAvisos } from './alcance-clientes';
import { alertaDe, ESTATUS_EVENTO_CON_AVISO, ESTATUS_SIN_AVISO } from './alerta';
import { AvisoRespuesta } from './dto/aviso-respuesta.dto';
import { ListarAvisosQueryDto } from './dto/listar-avisos-query.dto';

export const SOLO_ASESOR_Y_AUXILIAR_AVISOS = 'Solo el asesor y el auxiliar administrativo pueden marcar avisos como atendidos.';

const FECHA_ETAPA = Prisma.raw('et.fecha_compromiso');
const FECHA_EVENTO = Prisma.raw('ev.fecha');
const DIAS = Prisma.raw(String(DIAS_ANTES_AVISO));

@Injectable()
export class AvisosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reloj: Reloj,
  ) {}

  // La bandeja del usuario. Los avisos se generan aquí, al consultar (sin tarea programada, RF-28): se
  // insertan los que falten con INSERT ... ON CONFLICT DO NOTHING (índices únicos parciales), así que
  // consultas repetidas o simultáneas no duplican. Devuelve solo los avisos vigentes del alcance del
  // usuario: los de una etapa o evento que ya no califica (finalizada, cancelada, compromiso movido) se omiten.
  async listar(usuario: UsuarioAvisos, filtros: ListarAvisosQueryDto): Promise<AvisoRespuesta[]> {
    const alcance = alcanceClientes(usuario);
    const ahora = this.reloj.ahora();
    await this.generarFaltantes(alcance, fechaLocal(ahora));

    const filtroAtendido =
      filtros.atendido === undefined ? Prisma.empty : Prisma.sql`AND a.atendido = ${filtros.atendido}`;
    const filas = await this.prisma.$queryRaw<AvisoRespuesta[]>(Prisma.sql`
      ${this.consultaConAlcance(alcance)}
      AND (
        (a.etapa_tramite_id IS NOT NULL
          AND et.fecha_compromiso IS NOT NULL
          AND est.nombre NOT IN ${ESTATUS_SIN_AVISO}
          AND a.fecha_alerta = ${alertaDe(FECHA_ETAPA)})
        OR (a.evento_id IS NOT NULL
          AND ev.estatus IN ${ESTATUS_EVENTO_CON_AVISO}
          AND a.fecha_alerta = ${alertaDe(FECHA_EVENTO)})
      )
      AND a.fecha_alerta <= ${ahora}::timestamptz
      ${filtroAtendido}
      ORDER BY a.fecha_alerta ASC, a.id ASC`);
    return filas.map(aRespuesta);
  }

  // Un aviso del alcance del usuario (sin importar si sigue vigente ni si ya se atendió). Un cliente pausado
  // o ajeno se trata como inexistente.
  async obtenerAviso(usuario: UsuarioAvisos, avisoId: string): Promise<AvisoRespuesta> {
    const alcance = alcanceClientes(usuario);
    const filas = await this.prisma.$queryRaw<AvisoRespuesta[]>(Prisma.sql`
      ${this.consultaConAlcance(alcance)}
      AND a.id = ${avisoId}::uuid`);
    if (!filas[0]) throw new NotFoundException('Aviso no encontrado.');
    return aRespuesta(filas[0]);
  }

  // Marca el aviso como atendido por el usuario. Si ya estaba atendido conserva quién y cuándo lo hizo
  // primero (el UPDATE solo toca avisos pendientes, así que dos atenciones simultáneas no se pisan).
  async atender(usuario: UsuarioAvisos, avisoId: string): Promise<AvisoRespuesta> {
    // El controlador ya limita el rol; aquí también (el alcance deja VER al administrador, pero él no atiende).
    if (![ROL_ASESOR, ROL_AUXILIAR].includes(usuario.roles?.nombre ?? '')) throw new ForbiddenException(SOLO_ASESOR_Y_AUXILIAR_AVISOS);
    const aviso = await this.obtenerAviso(usuario, avisoId);
    if (!aviso.atendido) {
      await this.prisma.avisos.updateMany({
        where: { id: avisoId, atendido: false },
        data: { atendido: true, atendido_por: usuario.id, fecha_atencion: this.reloj.ahora() },
      });
    }
    return this.obtenerAviso(usuario, avisoId);
  }

  // Avisos cuyo origen (etapa o evento) pertenece a un cliente no pausado del alcance del usuario, con los
  // datos del origen, del cliente y del asesor traídos en la misma consulta (sin consultas por aviso). Las
  // fechas y la hora salen ya como texto para no depender de la zona del servidor. Termina en un WHERE al que
  // el llamador añade condiciones con AND.
  private consultaConAlcance(alcance: Prisma.Sql): Prisma.Sql {
    return Prisma.sql`
      SELECT a.id AS id,
             a.tipo::text AS tipo,
             a.etapa_tramite_id AS etapa_tramite_id,
             a.evento_id AS evento_id,
             a.fecha_alerta AS fecha_alerta,
             a.atendido AS atendido,
             a.atendido_por AS atendido_por,
             a.fecha_atencion AS fecha_atencion,
             c.id AS cliente_id,
             concat_ws(' ', c.nombre, c.apellido_paterno, c.apellido_materno) AS cliente_nombre,
             u.id AS asesor_id,
             concat_ws(' ', u.nombre, u.apellido_paterno) AS asesor_nombre,
             CASE WHEN a.tipo = 'tramite' THEN ep.nombre ELSE 'Cita programada' END AS titulo,
             CASE WHEN a.tipo = 'tramite' THEN et.accion_a_realizar ELSE ev.motivo END AS descripcion,
             to_char(COALESCE(et.fecha_compromiso, ev.fecha), 'YYYY-MM-DD') AS fecha_compromiso,
             CASE WHEN a.tipo = 'cita' THEN to_char(ev.hora, 'HH24:MI:SS') END AS hora,
             ep.numero_paso AS numero_paso,
             et.avance_porcentaje AS avance_porcentaje,
             et.estatus_id AS estatus_id
      FROM avisos a
      LEFT JOIN etapas_tramite et ON et.id = a.etapa_tramite_id
      LEFT JOIN estatus_tramite est ON est.id = et.estatus_id
      LEFT JOIN etapas_proceso ep ON ep.id = et.etapa_id
      LEFT JOIN eventos_agenda ev ON ev.id = a.evento_id
      JOIN clientes c ON c.id = COALESCE(et.cliente_id, ev.cliente_id)
      JOIN usuarios u ON u.id = c.asesor_id
      WHERE ${CLIENTE_NO_PAUSADO}
        AND ${alcance}`;
  }

  // Inserta los avisos que faltan para el alcance del usuario: etapas con compromiso (que no estén
  // Finalizado, Cancelado ni No aplica) y eventos pendientes o reagendados cuya alerta ya empezó, siempre de
  // clientes no pausados. Las filas se ordenan por id para que dos generaciones simultáneas tomen los
  // bloqueos en el mismo orden.
  private async generarFaltantes(alcance: Prisma.Sql, hoy: string): Promise<void> {
    await this.prisma.$executeRaw(Prisma.sql`
      INSERT INTO avisos (tipo, etapa_tramite_id, fecha_alerta)
      SELECT 'tramite'::tipo_aviso, et.id, ${alertaDe(FECHA_ETAPA)}
      FROM etapas_tramite et
      JOIN estatus_tramite est ON est.id = et.estatus_id
      JOIN clientes c ON c.id = et.cliente_id
      WHERE et.fecha_compromiso IS NOT NULL
        AND est.nombre NOT IN ${ESTATUS_SIN_AVISO}
        AND et.fecha_compromiso - ${DIAS} <= ${hoy}::date
        AND ${CLIENTE_NO_PAUSADO}
        AND ${alcance}
      ORDER BY et.id
      ON CONFLICT (etapa_tramite_id, fecha_alerta) WHERE etapa_tramite_id IS NOT NULL DO NOTHING`);

    await this.prisma.$executeRaw(Prisma.sql`
      INSERT INTO avisos (tipo, evento_id, fecha_alerta)
      SELECT 'cita'::tipo_aviso, ev.id, ${alertaDe(FECHA_EVENTO)}
      FROM eventos_agenda ev
      JOIN clientes c ON c.id = ev.cliente_id
      WHERE ev.estatus IN ${ESTATUS_EVENTO_CON_AVISO}
        AND ev.fecha - ${DIAS} <= ${hoy}::date
        AND ${CLIENTE_NO_PAUSADO}
        AND ${alcance}
      ORDER BY ev.id
      ON CONFLICT (evento_id, fecha_alerta) WHERE evento_id IS NOT NULL DO NOTHING`);
  }
}

// Las columnas smallint/entero llegan como número desde pg; se fijan aquí por si un driver las da como texto.
function aRespuesta(f: AvisoRespuesta): AvisoRespuesta {
  const numero = (v: number | string | null) => (v === null ? null : Number(v));
  return {
    ...f,
    numero_paso: numero(f.numero_paso),
    avance_porcentaje: numero(f.avance_porcentaje),
    estatus_id: numero(f.estatus_id),
  };
}
