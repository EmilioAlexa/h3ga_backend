import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

// CORS por variable de entorno. ALLOWED_ORIGINS es una lista separada por comas de orígenes EXACTOS (esquema, host y
// puerto opcional, sin ruta ni "/" final), por ejemplo "https://app.h3ga.example,https://admin.h3ga.example".
//
//  - En producción (NODE_ENV=production) la variable es obligatoria y no puede contener "*": si falta, está vacía o
//    trae un comodín, la app no arranca (se lanza un error claro antes de abrir nada).
//  - Fuera de producción, si falta o está vacía no se habilita CORS (el comportamiento de siempre).
//  - Un origen mal formado (con ruta, "/" final, sin http o https) también impide arrancar: con la lista exacta de
//    `cors` nunca coincidiría y el frontend fallaría sin una pista clara.
//  - credentials es false: el JWT va en el encabezado Authorization, no en cookies.
// El modo H3GA_LOCAL_INTEGRATION de main.ts sigue con su propia configuración y no usa esta función.
export const METODOS_CORS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
export const ENCABEZADOS_CORS = ['Authorization', 'Content-Type'];

export class CorsConfigError extends Error {}

function origenExacto(origen: string): boolean {
  try {
    const url = new URL(origen);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origen;
  } catch {
    return false;
  }
}

// Orígenes permitidos de ALLOWED_ORIGINS (sin espacios ni entradas vacías, sin repetidos).
export function leerOrigenesPermitidos(valor: string | undefined): string[] {
  return [...new Set((valor ?? '').split(',').map((o) => o.trim()).filter((o) => o !== ''))];
}

// Arma las opciones de `app.enableCors` o devuelve null si CORS no debe habilitarse (fuera de producción y sin orígenes).
export function construirOpcionesCors(env: NodeJS.ProcessEnv): CorsOptions | null {
  const origenes = leerOrigenesPermitidos(env.ALLOWED_ORIGINS);
  const produccion = env.NODE_ENV === 'production';

  if (produccion && origenes.length === 0) {
    throw new CorsConfigError(
      'ALLOWED_ORIGINS es obligatoria en producción: define la lista de orígenes exactos separados por comas (por ejemplo https://app.h3ga.example).',
    );
  }
  if (produccion && origenes.includes('*')) {
    throw new CorsConfigError('ALLOWED_ORIGINS no puede contener "*" en producción: indica los orígenes exactos permitidos.');
  }
  if (origenes.length === 0) return null;

  const invalidos = origenes.filter((o) => o !== '*' && !origenExacto(o));
  if (invalidos.length > 0) {
    throw new CorsConfigError(
      `ALLOWED_ORIGINS contiene orígenes inválidos: ${invalidos.join(', ')}. Cada uno debe ser un origen exacto con http o https, sin ruta ni "/" final (por ejemplo https://app.h3ga.example).`,
    );
  }

  return {
    origin: origenes.includes('*') ? '*' : origenes,
    methods: METODOS_CORS,
    allowedHeaders: ENCABEZADOS_CORS,
    credentials: false,
  };
}
