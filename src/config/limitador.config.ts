// Configuración del limitador de solicitudes (ThrottlerGuard global) y de TRUST_PROXY.
//
// - Login (POST /api/auth/login y /api/ruta/auth/login): 5 solicitudes por minuto por IP, fijo en el código
//   (LIMITE_LOGIN); no depende de estas variables.
// - Resto de rutas: THROTTLE_GENERAL_LIMIT por THROTTLE_GENERAL_TTL_SECONDS segundos por IP (por omisión 120 por 60 s).
// - TRUST_PROXY (opcional): true, false o número de saltos de proxy de confianza para Express.

export const LIMITE_LOGIN = { limit: 5, ttl: 60_000 } as const;
export const LIMITE_GENERAL_POR_OMISION = 120;
export const TTL_GENERAL_POR_OMISION_SEGUNDOS = 60;

type Entorno = Record<string, string | number | boolean | undefined>;

function enteroPositivo(valor: unknown, nombre: string, porOmision: number): number {
  if (valor === undefined || valor === null || valor === '') return porOmision;
  const texto = String(valor).trim();
  if (!/^[1-9]\d{0,8}$/.test(texto)) {
    throw new Error(`${nombre} debe ser un entero positivo`);
  }
  return Number(texto);
}

export interface ConfigLimitadorGeneral {
  limit: number;
  /** milisegundos, que es lo que espera @nestjs/throttler */
  ttl: number;
}

export function construirLimiteGeneral(env: Entorno = process.env): ConfigLimitadorGeneral {
  const limit = enteroPositivo(env.THROTTLE_GENERAL_LIMIT, 'THROTTLE_GENERAL_LIMIT', LIMITE_GENERAL_POR_OMISION);
  const segundos = enteroPositivo(
    env.THROTTLE_GENERAL_TTL_SECONDS,
    'THROTTLE_GENERAL_TTL_SECONDS',
    TTL_GENERAL_POR_OMISION_SEGUNDOS,
  );
  return { limit, ttl: segundos * 1000 };
}

/** undefined = no tocar el valor por omisión de Express (sin proxy de confianza). */
export function interpretarTrustProxy(valor: unknown): boolean | number | undefined {
  if (valor === undefined || valor === null) return undefined;
  const texto = String(valor).trim().toLowerCase();
  if (texto === '') return undefined;
  if (texto === 'true') return true;
  if (texto === 'false') return false;
  if (/^[1-9]\d{0,2}$/.test(texto)) return Number(texto);
  throw new Error('TRUST_PROXY debe ser true, false o un número entero positivo de saltos');
}

export function aplicarTrustProxy(
  app: { set(nombre: string, valor: unknown): unknown },
  env: Entorno = process.env,
): boolean | number | undefined {
  const valor = interpretarTrustProxy(env.TRUST_PROXY);
  if (valor !== undefined) app.set('trust proxy', valor);
  return valor;
}
