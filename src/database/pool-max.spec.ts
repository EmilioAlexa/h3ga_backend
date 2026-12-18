import { leerDbPoolMax } from './pool-max';

describe('leerDbPoolMax', () => {
  it('usa 5 por omisión si no está definida o está vacía', () => {
    expect(leerDbPoolMax(undefined)).toBe(5);
    expect(leerDbPoolMax('')).toBe(5);
    expect(leerDbPoolMax('  ')).toBe(5);
  });

  it.each(['1', '3', '5', '20', ' 7 '])('acepta el valor válido %p', (valor) => {
    expect(leerDbPoolMax(valor)).toBe(Number(valor.trim()));
  });

  it.each(['0', '21', '-1', '2.5', 'abc', '5a', '1e1', '+5', '0x10', '99999999999999999999'])(
    'rechaza el valor inválido %p',
    (valor) => {
      expect(() => leerDbPoolMax(valor)).toThrow(/DB_POOL_MAX/);
    },
  );
});
