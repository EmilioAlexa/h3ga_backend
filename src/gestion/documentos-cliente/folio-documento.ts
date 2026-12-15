import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { fechaLocal } from '../../common/fechas';
import { NOMBRES_CATALOGO } from './catalogo-tipos-documento';

export const TIPO_FUERA_DE_CATALOGO = 'El tipo de documento no está en el catálogo.';

// Número de referencia (folio) de los documentos nuevos del expediente: AA-MM-NNN. AA y MM son el año y el mes de la fecha local de
// negocio (src/common/fechas); NNN es un consecutivo GLOBAL (todos los clientes) de al menos 3 dígitos que se reinicia cada 1 de enero
// —no cada mes— y que pasa de 999 sin truncarse (1000, 1001...).
export function prefijoAnio(ahora: Date): string {
  return fechaLocal(ahora).slice(2, 4);
}

export function formatoFolio(ahora: Date, consecutivo: number): string {
  const [anio, mes] = fechaLocal(ahora).split('-');
  return `${anio.slice(2)}-${mes}-${String(consecutivo).padStart(3, '0')}`;
}

// Asigna el siguiente folio DENTRO de la transacción que crea el documento. Un pg_advisory_xact_lock por año serializa a las
// transacciones que piden folio del mismo año hasta su commit; ya con el candado se lee el mayor consecutivo del año y se suma uno (la
// lectura corre después del candado, así que ve lo que confirmó la transacción anterior). Sin tabla nueva: el consecutivo sale de los
// propios documentos. Requiere un nivel de aislamiento READ COMMITTED (el de las transacciones de subida). SQL controlado: valores como
// parámetros. Los folios con otro formato (los escritos a mano antes) no cuentan.
export async function siguienteFolio(tx: Prisma.TransactionClient, ahora: Date): Promise<string> {
  const anio = prefijoAnio(ahora);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`folio-documento:${anio}`}))`;
  const filas = await tx.$queryRaw<{ maximo: bigint | number | string | null }[]>(Prisma.sql`
    SELECT MAX(split_part(numero_referencia, '-', 3)::bigint) AS maximo
    FROM documentos_clientes
    WHERE numero_referencia LIKE ${`${anio}-__-%`} AND numero_referencia ~ ${`^${anio}-(0[1-9]|1[0-2])-[0-9]{3,12}$`}`);
  const maximo = Number(filas[0]?.maximo ?? 0);
  return formatoFolio(ahora, maximo + 1);
}

// El tipo debe estar en el catálogo de la matriz documental (los tipos antiguos ocultos ya no se pueden elegir). 400 si no.
export async function exigirTipoEnCatalogo(tx: Pick<Prisma.TransactionClient, 'tipo_documento'>, tipoId: number): Promise<{ id: number; nombre: string }> {
  const tipo = await tx.tipo_documento.findFirst({ where: { id: tipoId, nombre: { in: [...NOMBRES_CATALOGO] } }, select: { id: true, nombre: true } });
  if (!tipo) throw new BadRequestException(TIPO_FUERA_DE_CATALOGO);
  return tipo;
}
