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
