import { Prisma } from '../generated/prisma/client';

export const INDICE_CURP_NORMALIZADA = 'uq_clientes_curp_normalizada';
export const MENSAJE_CURP_DUPLICADA = 'Ya existe un cliente con esa CURP.';

const texto = (valor: unknown): string | undefined => (typeof valor === 'string' ? valor : undefined);

// Nombres de restricción que el error trae según cómo llegó: con el adaptador pg de Prisma 7 el rechazo del índice
// único llega como P2002 SIN `meta.target` y con el nombre en `meta.driverAdapterError.cause.constraint.index`;
// otras versiones lo ponen en `meta.target` (texto o lista); una consulta cruda llega como P2010 con `meta.code`
// '23505'; y un error crudo de pg trae `code` '23505' y `constraint`.
function restriccionesDelError(error: unknown): { esUnica: boolean; nombres: string[] } {
  const nombres: string[] = [];
  let esUnica = false;

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = (error.meta ?? {}) as Record<string, unknown>;
    const objetivo = meta.target;
    if (error.code === 'P2002') {
      esUnica = true;
      if (Array.isArray(objetivo)) nombres.push(...objetivo.map((x) => String(x)));
      else if (texto(objetivo)) nombres.push(objetivo as string);
      const causa = ((meta.driverAdapterError as Record<string, unknown> | undefined)?.cause ?? {}) as Record<string, unknown>;
      const indice = (causa.constraint as Record<string, unknown> | undefined)?.index;
      if (texto(indice)) nombres.push(indice as string);
    }
    if (error.code === 'P2010' && meta.code === '23505') {
      esUnica = true;
      const mensaje = texto(meta.message);
      if (mensaje) nombres.push(mensaje);
    }
  } else if (error && typeof error === 'object') {
    const crudo = error as { code?: unknown; constraint?: unknown; message?: unknown };
    if (crudo.code === '23505') {
      esUnica = true;
      if (texto(crudo.constraint)) nombres.push(crudo.constraint as string);
      if (texto(crudo.message)) nombres.push(crudo.message as string);
    }
  }
  return { esUnica, nombres };
}

// true solo si el error es el rechazo de uq_clientes_curp_normalizada; cualquier otro error único no coincide.
export function esCurpDuplicada(error: unknown): boolean {
  const { esUnica, nombres } = restriccionesDelError(error);
  if (!esUnica) return false;
  return nombres.some((n) => n === INDICE_CURP_NORMALIZADA || n.includes(`"${INDICE_CURP_NORMALIZADA}"`));
}
