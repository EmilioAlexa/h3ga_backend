import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { cancunToday } from '../pagos-programados/scheduled-payment-status';

export type NotificationUser = { id: string; roles: { nombre: string } };
type Notification = {
  clave: string;
  tipo: 'revision_financiera' | 'autorizacion_final' | 'pago_rechazado' | 'programacion_vencida';
  registro_id: string;
  cliente: string;
  folio: string;
  fecha: string;
};

const paymentNoticesByRole = {
  administrador: [
    { state: 'Pendiente de autorización', type: 'autorizacion_final' },
    { state: 'Pendiente de revisión financiera', type: 'revision_financiera' },
  ],
  'administrador financiero': [
    { state: 'Pendiente de revisión financiera', type: 'revision_financiera' },
  ],
  asesor: [{ state: 'Rechazado', type: 'pago_rechazado' }],
} as const;

/*
  administrador: { state: 'Pendiente de autorización', type: 'autorizacion_final' },
  'administrador financiero': { state: 'Pendiente de revisión financiera', type: 'revision_financiera' },
  asesor: { state: 'Rechazado', type: 'pago_rechazado' },
} as const;
*/

@Injectable()
export class NotificacionesService {
  constructor(private readonly prisma: PrismaService) {}

  list(user: NotificationUser) {
    const role = user.roles.nombre;
    if (role !== 'administrador' && role !== 'administrador financiero' && role !== 'asesor') {
      throw new ForbiddenException();
    }
    const paymentNotices = paymentNoticesByRole[role];
    const stateNames = Prisma.join(paymentNotices.map(({ state }) => Prisma.sql`${state}`));
    const paymentTypeCase = Prisma.join(
      paymentNotices.map(({ state, type }) => Prisma.sql`WHEN ${state} THEN ${type}`),
      ' ',
    );
    const portfolio = role === 'asesor'
      ? Prisma.sql`c.asesor_id = ${user.id}::uuid AND cl.asesor_id = ${user.id}::uuid`
      : Prisma.sql`TRUE`;
    // La corrección de un pago rechazado está reservada a quien lo registró.
    const canCorrect = role === 'asesor' ? Prisma.sql`AND p.registrado_por = ${user.id}::uuid` : Prisma.empty;

    return this.prisma.$queryRaw<Notification[]>`
      WITH overdue AS (
        SELECT pp.id, pp.fecha_vencimiento, pp.monto_esperado, c.folio,
               concat_ws(' ', cl.nombre, cl.apellido_paterno, cl.apellido_materno) AS cliente
        FROM pagos_programados pp
        JOIN contratos c ON c.id = pp.contrato_id
        JOIN clientes cl ON cl.id = c.cliente_id
        LEFT JOIN estados_pago_programado s ON s.id = pp.estado_id
        WHERE ${portfolio}
          AND pp.fecha_vencimiento < ${cancunToday()}::date
          AND pp.monto_esperado > 0
          AND pp.monto_esperado < 'Infinity'::numeric
          AND s.nombre IS DISTINCT FROM 'Cancelado'
          AND s.nombre IS DISTINCT FROM 'Cubierto'
      ), validated AS (
        SELECT p.pago_programado_id, SUM(p.monto) AS total
        FROM pagos p
        JOIN estados_pago ep ON ep.id = p.estado_pago_id AND ep.nombre = 'Validado'
        JOIN overdue o ON o.id = p.pago_programado_id
        GROUP BY p.pago_programado_id
      ), pending AS (
        SELECT p.id, p.fecha_registro, c.folio,
               concat_ws(' ', cl.nombre, cl.apellido_paterno, cl.apellido_materno) AS cliente,
               CASE ep.nombre ${paymentTypeCase} END AS tipo,
               h.id AS evento_id, h.fecha_cambio
        FROM pagos p
        JOIN estados_pago ep ON ep.id = p.estado_pago_id AND ep.nombre IN (${stateNames})
        JOIN contratos c ON c.id = p.contrato_id
        JOIN clientes cl ON cl.id = c.cliente_id
        LEFT JOIN (
          SELECT DISTINCT ON (pago_id, estado_nuevo_id)
                 pago_id, estado_nuevo_id, id, fecha_cambio
          FROM historial_estados_pago
          WHERE estado_nuevo_id IN (SELECT id FROM estados_pago WHERE nombre IN (${stateNames}))
          ORDER BY pago_id, estado_nuevo_id, fecha_cambio DESC, id DESC
        ) h ON h.pago_id = p.id AND h.estado_nuevo_id = ep.id
        WHERE ${portfolio} ${canCorrect}
      )
      SELECT clave, tipo, registro_id, cliente, folio, fecha
      FROM (
        SELECT concat(tipo::text, ':', id, ':', COALESCE(evento_id, id)) AS clave,
               tipo::text AS tipo, id AS registro_id, cliente, folio,
               to_char(COALESCE(fecha_cambio, fecha_registro) AT TIME ZONE 'UTC',
                       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS fecha, 0 AS prioridad
        FROM pending
        UNION ALL
        SELECT concat('programacion_vencida:', o.id, ':', o.fecha_vencimiento),
               'programacion_vencida', o.id, o.cliente, o.folio, o.fecha_vencimiento::text, 1
        FROM overdue o
        LEFT JOIN validated v ON v.pago_programado_id = o.id
        WHERE COALESCE(v.total, 0) < o.monto_esperado
      ) avisos
      ORDER BY prioridad, fecha DESC, registro_id
    `;
  }
}
