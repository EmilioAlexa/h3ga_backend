import {
  aplicarTrustProxy,
  construirLimiteGeneral,
  interpretarTrustProxy,
  LIMITE_GENERAL_POR_OMISION,
  LIMITE_LOGIN,
} from './limitador.config';
import { envValidationSchema } from './env.validation';

describe('construirLimiteGeneral', () => {
  it('por omisión: 120 solicitudes por 60 segundos (60 000 ms)', () => {
    expect(construirLimiteGeneral({})).toEqual({ limit: 120, ttl: 60_000 });
    expect(LIMITE_GENERAL_POR_OMISION).toBe(120);
  });

  it('toma límite y ventana (en segundos) de las variables, aceptando texto o número', () => {
    expect(construirLimiteGeneral({ THROTTLE_GENERAL_LIMIT: '300', THROTTLE_GENERAL_TTL_SECONDS: '30' })).toEqual({
      limit: 300,
      ttl: 30_000,
    });
    expect(construirLimiteGeneral({ THROTTLE_GENERAL_LIMIT: 7, THROTTLE_GENERAL_TTL_SECONDS: 2 })).toEqual({
      limit: 7,
      ttl: 2000,
    });
  });

  it('cada variable es independiente de la otra', () => {
    expect(construirLimiteGeneral({ THROTTLE_GENERAL_LIMIT: '10' })).toEqual({ limit: 10, ttl: 60_000 });
    expect(construirLimiteGeneral({ THROTTLE_GENERAL_TTL_SECONDS: '5' })).toEqual({ limit: 120, ttl: 5000 });
  });

  it.each(['0', '-1', '1.5', 'abc', '12abc', ' 0 ', '1e3'])('rechaza el valor inválido %j', (valor) => {
    expect(() => construirLimiteGeneral({ THROTTLE_GENERAL_LIMIT: valor })).toThrow(/THROTTLE_GENERAL_LIMIT/);
    expect(() => construirLimiteGeneral({ THROTTLE_GENERAL_TTL_SECONDS: valor })).toThrow(
      /THROTTLE_GENERAL_TTL_SECONDS/,
    );
  });

  it('la cadena vacía equivale a no definir la variable', () => {
    expect(construirLimiteGeneral({ THROTTLE_GENERAL_LIMIT: '' })).toEqual({ limit: 120, ttl: 60_000 });
  });

  it('el login queda fijo en 5 por minuto', () => {
    expect(LIMITE_LOGIN).toEqual({ limit: 5, ttl: 60_000 });
  });
});

describe('interpretarTrustProxy', () => {
  it('sin valor no cambia nada', () => {
    expect(interpretarTrustProxy(undefined)).toBeUndefined();
    expect(interpretarTrustProxy('')).toBeUndefined();
  });

  it('true, false y número de saltos', () => {
    expect(interpretarTrustProxy('true')).toBe(true);
    expect(interpretarTrustProxy('TRUE')).toBe(true);
    expect(interpretarTrustProxy('false')).toBe(false);
    expect(interpretarTrustProxy('1')).toBe(1);
    expect(interpretarTrustProxy(' 2 ')).toBe(2);
  });

  it.each(['0', '-1', '1.5', 'si', '1,2', '10.0.0.1', 'loopback'])('rechaza %j', (valor) => {
    expect(() => interpretarTrustProxy(valor)).toThrow(/TRUST_PROXY/);
  });
});

describe('aplicarTrustProxy', () => {
  it('fija "trust proxy" en la app solo cuando la variable está definida', () => {
    const set = jest.fn();
    expect(aplicarTrustProxy({ set }, {})).toBeUndefined();
    expect(set).not.toHaveBeenCalled();
    expect(aplicarTrustProxy({ set }, { TRUST_PROXY: '1' })).toBe(1);
    expect(set).toHaveBeenCalledWith('trust proxy', 1);
    aplicarTrustProxy({ set }, { TRUST_PROXY: 'false' });
    expect(set).toHaveBeenLastCalledWith('trust proxy', false);
  });
});

describe('validación de entorno de las variables del limitador', () => {
  const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db', JWT_SECRET: 'x'.repeat(32) };
  const validar = (extra: Record<string, string>) => envValidationSchema.validate({ ...base, ...extra });

  it('son opcionales', () => {
    expect(validar({}).error).toBeUndefined();
  });

  it('acepta enteros positivos y valores válidos de TRUST_PROXY', () => {
    expect(
      validar({ THROTTLE_GENERAL_LIMIT: '200', THROTTLE_GENERAL_TTL_SECONDS: '30', TRUST_PROXY: '1' }).error,
    ).toBeUndefined();
    expect(validar({ TRUST_PROXY: 'true' }).error).toBeUndefined();
    expect(validar({ TRUST_PROXY: 'false' }).error).toBeUndefined();
  });

  it.each([
    ['THROTTLE_GENERAL_LIMIT', '0'],
    ['THROTTLE_GENERAL_LIMIT', '-5'],
    ['THROTTLE_GENERAL_LIMIT', '1.5'],
    ['THROTTLE_GENERAL_LIMIT', 'mucho'],
    ['THROTTLE_GENERAL_TTL_SECONDS', '0'],
    ['THROTTLE_GENERAL_TTL_SECONDS', 'x'],
    ['TRUST_PROXY', '0'],
    ['TRUST_PROXY', 'yes'],
    ['TRUST_PROXY', '1.5'],
  ])('rechaza %s=%s', (nombre, valor) => {
    expect(validar({ [nombre]: valor }).error).toBeDefined();
  });
});
