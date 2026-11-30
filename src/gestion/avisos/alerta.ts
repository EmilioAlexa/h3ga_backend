import { Prisma } from '../../generated/prisma/client';
import { DIAS_ANTES_AVISO, ZONA } from '../../common/fechas';

// 00:00 de Cancún del día (fecha − 2 días): la hora a la que comienza la alerta. Es la clave de unicidad
// (origen, fecha_alerta) de los avisos. `columnaFecha` es una columna o expresión de tipo date que construye
// este módulo (nunca texto de usuario); las constantes de zona y días no son entrada externa.
export const alertaDe = (columnaFecha: Prisma.Sql): Prisma.Sql =>
  Prisma.sql`(CAST(${columnaFecha} - ${Prisma.raw(String(DIAS_ANTES_AVISO))} AS timestamp) AT TIME ZONE ${Prisma.raw(`'${ZONA}'`)})`;

// Una etapa deja de generar avisos al terminar, cancelarse o no aplicar.
export const ESTATUS_SIN_AVISO = Prisma.raw("('Finalizado', 'Cancelado', 'No aplica')");

// Un evento de agenda califica para aviso mientras sea un compromiso por cumplir: pendiente o reagendado.
// Cumplido y cancelado no generan avisos.
export const ESTATUS_EVENTO_CON_AVISO = Prisma.raw("('pendiente', 'reagendado')");

export type OrigenAviso = { etapaTramiteId: string } | { eventoId: string };

// Basta con que tenga $executeRaw: sirve el PrismaService o el cliente de una transacción interactiva.
type EjecutorSql = { $executeRaw: Prisma.TransactionClient['$executeRaw'] };

// Si el compromiso (etapa o cita) se movió a una fecha cuya alerta ya existía y estaba atendida, esa alerta
// vuelve a quedar pendiente. Solo toca el aviso de ESA fecha de alerta; los de otras fechas no cambian.
// Pásale el cliente `tx` de la transacción que cambia la fecha para que ambos cambios sean atómicos.
// `fechaNueva` es AAAA-MM-DD. Devuelve cuántos avisos reabrió.
export async function reabrirAvisoAtendido(
  db: EjecutorSql,
  origen: OrigenAviso,
  fechaNueva: string,
): Promise<number> {
  const columna = Prisma.raw('etapaTramiteId' in origen ? 'etapa_tramite_id' : 'evento_id');
  const id = 'etapaTramiteId' in origen ? origen.etapaTramiteId : origen.eventoId;
  return db.$executeRaw(Prisma.sql`
    UPDATE avisos
       SET atendido = false, atendido_por = NULL, fecha_atencion = NULL
     WHERE ${columna} = ${id}::uuid
       AND fecha_alerta = ${alertaDe(Prisma.sql`CAST(${fechaNueva} AS date)`)}
       AND atendido = true`);
}
