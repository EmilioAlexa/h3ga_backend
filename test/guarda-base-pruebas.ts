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
