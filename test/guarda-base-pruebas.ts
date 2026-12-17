// Candado para las pruebas que desactivan datos ajenos (p. ej. administradores activos): solo corren si DATABASE_URL apunta a una
// base cuyo nombre contiene "test" o "e2e", o si se autoriza de forma explícita con H3GA_E2E_BASE_DESECHABLE=1.
export const VARIABLE_BASE_DESECHABLE = 'H3GA_E2E_BASE_DESECHABLE';

export function exigirBaseDePruebas(env: NodeJS.ProcessEnv = process.env): void {
  if (env[VARIABLE_BASE_DESECHABLE] === '1') return;
  let base = '';
  try {
    base = decodeURIComponent(new URL(env.DATABASE_URL ?? '').pathname.replace(/^\//, ''));
  } catch {
    /* URL ausente o inválida: se trata como no segura */
  }
  if (!/test|e2e/i.test(base)) {
    throw new Error(
      `Prueba destructiva rechazada: DATABASE_URL apunta a "${base || '(sin base)'}", cuyo nombre no contiene "test" ni "e2e". ` +
        `Apunte a una base de pruebas o defina ${VARIABLE_BASE_DESECHABLE}=1 si la base es desechable.`,
    );
  }
}

// Contadores de folios: la prueba toma una instantánea antes de escribir y, al terminar, deshace SOLO la diferencia
// (borra las filas que la prueba creó y devuelve `ultimo` a su valor previo en las que modificó). Nunca borra por servicio ni por año.
export interface ContadorFolio {
  servicio_id: number;
  anio: number;
  ultimo: bigint;
}

interface PrismaContadores {
  folios_contrato_contadores: {
    findMany(): Promise<ContadorFolio[]>;
    delete(args: { where: { servicio_id_anio: { servicio_id: number; anio: number } } }): Promise<unknown>;
    update(args: {
      where: { servicio_id_anio: { servicio_id: number; anio: number } };
      data: { ultimo: bigint };
    }): Promise<unknown>;
  };
}

export async function instantaneaContadores(prisma: PrismaContadores): Promise<ContadorFolio[]> {
  return (await prisma.folios_contrato_contadores.findMany()).map((c) => ({ ...c }));
}

export async function restaurarContadores(prisma: PrismaContadores, antes: ContadorFolio[]): Promise<void> {
  const previos = new Map(antes.map((c) => [`${c.servicio_id}:${c.anio}`, c]));
  for (const actual of await prisma.folios_contrato_contadores.findMany()) {
    const clave = { servicio_id_anio: { servicio_id: actual.servicio_id, anio: actual.anio } };
    const previo = previos.get(`${actual.servicio_id}:${actual.anio}`);
    if (!previo) await prisma.folios_contrato_contadores.delete({ where: clave });
    else if (previo.ultimo !== actual.ultimo) {
      await prisma.folios_contrato_contadores.update({ where: clave, data: { ultimo: previo.ultimo } });
    }
  }
}
