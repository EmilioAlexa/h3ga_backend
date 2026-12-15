import { join } from 'node:path';
import { AlmacenDocumentos } from './almacen-documentos';
import { AlmacenLocal } from './almacen-local';
import { AlmacenSpaces, ConfiguracionSpaces, crearClienteS3 } from './almacen-spaces';

export const VARIABLES_SPACES = ['SPACES_KEY', 'SPACES_SECRET', 'SPACES_REGION', 'SPACES_ENDPOINT', 'SPACES_BUCKET'] as const;
const PREFIJO_POR_OMISION = 'gestion-documental/';
const ANFITRIONES_LOCALES = new Set(['localhost', '127.0.0.1', '[::1]']);

// Elige el almacenamiento por DOCUMENT_STORAGE_PROVIDER: "local" (por omisión) o "spaces". Los mensajes de error nombran las
// variables, nunca sus valores. Con "spaces" exige las cinco SPACES_* y un endpoint HTTPS (solo se admite HTTP hacia
// localhost, para simuladores locales). No hace llamadas de red.
export function crearAlmacen(env: Record<string, string | undefined>, directorioLocal: string): AlmacenDocumentos {
  const proveedor = env.DOCUMENT_STORAGE_PROVIDER?.trim() || 'local';
  if (proveedor === 'local') return new AlmacenLocal(join(directorioLocal, 'gestion-documental'));
  if (proveedor !== 'spaces') {
    throw new Error('DOCUMENT_STORAGE_PROVIDER debe ser "local" o "spaces".');
  }
  const faltan = VARIABLES_SPACES.filter((nombre) => !env[nombre]?.trim());
  if (faltan.length > 0) throw new Error(`DOCUMENT_STORAGE_PROVIDER=spaces requiere definir: ${faltan.join(', ')}.`);

  const endpoint = env.SPACES_ENDPOINT!.trim();
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('SPACES_ENDPOINT no es una URL válida.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ANFITRIONES_LOCALES.has(url.hostname))) {
    throw new Error('SPACES_ENDPOINT debe usar HTTPS (solo se admite HTTP hacia localhost).');
  }
  const config = Object.fromEntries(VARIABLES_SPACES.map((n) => [n, env[n]!.trim()])) as unknown as ConfiguracionSpaces;
  config.SPACES_FORCE_PATH_STYLE = env.SPACES_FORCE_PATH_STYLE?.trim();
  const prefijo = env.SPACES_PREFIX === undefined ? PREFIJO_POR_OMISION : normalizarPrefijo(env.SPACES_PREFIX);
  return new AlmacenSpaces(crearClienteS3(config), config.SPACES_BUCKET, prefijo);
}

// "" (sin prefijo) o una ruta que termina en "/" sin "/" inicial.
function normalizarPrefijo(valor: string): string {
  const limpio = valor.trim().replace(/^\/+/, '');
  if (limpio === '') return '';
  if (limpio.includes('..') || limpio.includes('\\')) throw new Error('SPACES_PREFIX no es válido.');
  return limpio.endsWith('/') ? limpio : `${limpio}/`;
}
