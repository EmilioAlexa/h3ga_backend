import { construirOpcionesCors, CorsConfigError, ENCABEZADOS_CORS, leerOrigenesPermitidos, METODOS_CORS } from './cors.config';

const APP = 'https://app.h3ga.example';
const ADMIN = 'https://admin.h3ga.example';
const env = (extra: Record<string, string | undefined>): NodeJS.ProcessEnv => ({ ...extra }) as NodeJS.ProcessEnv;

// La función que decide la configuración de CORS: el origen permitido y el ajeno se comprueban con la misma
// comprobación que hace el paquete `cors` cuando `origin` es una lista (coincidencia exacta).
const permite = (opciones: ReturnType<typeof construirOpcionesCors>, origen: string): boolean => {
  const o = opciones?.origin;
  if (o === '*') return true;
  return Array.isArray(o) && (o as string[]).includes(origen);
};

describe('construirOpcionesCors', () => {
  it('un origen de la lista está permitido y uno ajeno no', () => {
    const op = construirOpcionesCors(env({ NODE_ENV: 'production', ALLOWED_ORIGINS: `${APP},${ADMIN}` }));
    expect(permite(op, APP)).toBe(true);
    expect(permite(op, ADMIN)).toBe(true);
    expect(permite(op, 'https://otro.example')).toBe(false);
  });

  it('la coincidencia es exacta: otro puerto, otro esquema o un subdominio no coinciden', () => {
    const op = construirOpcionesCors(env({ NODE_ENV: 'production', ALLOWED_ORIGINS: APP }));
    for (const ajeno of ['http://app.h3ga.example', 'https://app.h3ga.example:8443', 'https://x.app.h3ga.example', 'https://app.h3ga.example.evil.test']) {
      expect(permite(op, ajeno)).toBe(false);
    }
  });

  it('métodos, encabezados y credentials: GET, POST, PUT, PATCH, DELETE y OPTIONS; Authorization y Content-Type; credentials false', () => {
    const op = construirOpcionesCors(env({ NODE_ENV: 'production', ALLOWED_ORIGINS: APP }));
    expect(op?.methods).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
    expect(op?.methods).toEqual(METODOS_CORS);
    expect(op?.allowedHeaders).toEqual(['Authorization', 'Content-Type']);
    expect(op?.allowedHeaders).toEqual(ENCABEZADOS_CORS);
    expect(op?.credentials).toBe(false);
  });

  it('en producción, "*" se rechaza (solo o junto a otros orígenes) con un error claro', () => {
    for (const valor of ['*', `${APP},*`, ` * `]) {
      expect(() => construirOpcionesCors(env({ NODE_ENV: 'production', ALLOWED_ORIGINS: valor }))).toThrow(CorsConfigError);
    }
    expect(() => construirOpcionesCors(env({ NODE_ENV: 'production', ALLOWED_ORIGINS: '*' }))).toThrow(/no puede contener "\*" en producción/);
  });

  it('en producción, la variable ausente, vacía o solo con comas y espacios impide arrancar', () => {
    for (const valor of [undefined, '', '   ', ',, ,']) {
      expect(() => construirOpcionesCors(env({ NODE_ENV: 'production', ALLOWED_ORIGINS: valor }))).toThrow(/ALLOWED_ORIGINS es obligatoria en producción/);
    }
  });

  it('fuera de producción, sin variable no se habilita CORS (null), igual que hoy', () => {
    for (const nodeEnv of ['development', 'test', undefined]) {
      expect(construirOpcionesCors(env({ NODE_ENV: nodeEnv }))).toBeNull();
      expect(construirOpcionesCors(env({ NODE_ENV: nodeEnv, ALLOWED_ORIGINS: '' }))).toBeNull();
    }
  });

  it('fuera de producción, con orígenes se habilita con la misma configuración', () => {
    const op = construirOpcionesCors(env({ NODE_ENV: 'development', ALLOWED_ORIGINS: 'http://localhost:4200' }));
    expect(op?.origin).toEqual(['http://localhost:4200']);
    expect(op?.credentials).toBe(false);
  });

  it('un origen mal formado impide arrancar en cualquier entorno (con "/" final, con ruta, sin esquema o con otro esquema)', () => {
    for (const malo of [`${APP}/`, `${APP}/app`, 'app.h3ga.example', 'ftp://app.h3ga.example', 'https://']) {
      for (const nodeEnv of ['production', 'development']) {
        expect(() => construirOpcionesCors(env({ NODE_ENV: nodeEnv, ALLOWED_ORIGINS: `${ADMIN},${malo}` }))).toThrow(/orígenes inválidos/);
      }
    }
  });

  it('ignora espacios, entradas vacías y repetidos', () => {
    expect(leerOrigenesPermitidos(` ${APP} , ,${ADMIN},${APP},`)).toEqual([APP, ADMIN]);
    expect(leerOrigenesPermitidos(undefined)).toEqual([]);
    const op = construirOpcionesCors(env({ NODE_ENV: 'production', ALLOWED_ORIGINS: ` ${APP} ,${APP}` }));
    expect(op?.origin).toEqual([APP]);
  });
});
