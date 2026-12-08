import { Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { fechaPrisma } from '../../clientes/dto/cliente-validaciones';
import { ColumnaCorregible, columnaDeCorreccion, esMismoValor, valorParaCliente } from './reglas-correcciones';

const registro = new Logger('CorreccionesAlExpediente');

export interface ResultadoCopia {
  aplicados: ColumnaCorregible[];
  omitidos: ColumnaCorregible[];
}

// Regla D2 (aprobada por Gael): al dejar la etapa 2 en Finalizado se copian al cliente los datos corregidos de las correcciones F2
// (CURP, RFC, fecha de nacimiento, sexo, nombre). Corre DENTRO de la transacción del cambio de estatus: si algo falla, el estatus
// y el expediente se revierten juntos. Por cada campo se usa la última corrección capturada de ese tipo y solo se copia si el dato
// pasa la validación del alta de clientes, no está vacío y es distinto del actual; si no, ese campo se omite y el resto sigue. Una
// CURP que ya tiene otro cliente también se omite (el alta respondería 409). El expediente se bloquea mientras se copia.
export async function copiarCorreccionesAlCliente(tx: Prisma.TransactionClient, clienteId: string): Promise<ResultadoCopia> {
  const filas = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM clientes WHERE id = ${clienteId}::uuid FOR UPDATE`);
  if (filas.length === 0) return { aplicados: [], omitidos: [] };
  const [correcciones, cliente] = await Promise.all([
    tx.correcciones_cliente.findMany({
      where: { cliente_id: clienteId },
      select: { dato_correcto: true, tipo_correccion: { select: { nombre: true } } },
      orderBy: { orden_captura: 'asc' },
    }),
    tx.clientes.findUniqueOrThrow({ where: { id: clienteId }, select: { curp: true, rfc: true, fecha_nacimiento: true, sexo: true, nombre: true } }),
  ]);

  const ultimo = new Map<ColumnaCorregible, string | null>();
  for (const c of correcciones) {
    const columna = columnaDeCorreccion(c.tipo_correccion.nombre);
    if (columna) ultimo.set(columna, c.dato_correcto);
  }

  const actuales: Record<ColumnaCorregible, string | null> = {
    curp: cliente.curp,
    rfc: cliente.rfc,
    fecha_nacimiento: cliente.fecha_nacimiento ? cliente.fecha_nacimiento.toISOString().slice(0, 10) : null,
    sexo: cliente.sexo,
    nombre: cliente.nombre,
  };
  const cambios: Record<string, string | Date> = {};
  const aplicados: ColumnaCorregible[] = [];
  const omitidos: ColumnaCorregible[] = [];
  for (const [columna, dato] of ultimo) {
    const valor = valorParaCliente(columna, dato);
    if (valor === null) {
      omitidos.push(columna);
      continue;
    }
    if (esMismoValor(columna, actuales[columna], valor)) continue;
    if (columna === 'curp') {
      // Sin UNIQUE en clientes.curp: el bloqueo serializa con el alta y con otra finalización que traiga la misma CURP.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${valor}))`;
      const repetido = await tx.clientes.findFirst({ where: { curp: { equals: valor, mode: 'insensitive' }, id: { not: clienteId } }, select: { id: true } });
      if (repetido) {
        omitidos.push(columna);
        continue;
      }
    }
    cambios[columna] = columna === 'fecha_nacimiento' ? (fechaPrisma(valor) as Date) : valor;
    aplicados.push(columna);
  }
  if (aplicados.length > 0) await tx.clientes.update({ where: { id: clienteId }, data: cambios });
  if (omitidos.length > 0) registro.warn(`Cliente ${clienteId}: se omitió la copia de ${omitidos.join(', ')} (dato vacío, inválido o CURP repetida).`);
  return { aplicados, omitidos };
}
