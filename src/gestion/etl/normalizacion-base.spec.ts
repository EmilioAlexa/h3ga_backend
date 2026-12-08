import {
  normalizarConfirmacion,
  normalizarEstadoCivil,
  normalizarSexo,
} from './normalizacion-base';

// Los dos formatos: el del Excel ("Soltero (a)", "Sí", H/M) y el de la base según el alta (enum en minúsculas).
describe('normalización para comparar contra la base', () => {
  it.each([
    ['Soltero (a)', 'soltero'],
    ['soltero', 'soltero'],
    ['Casado(a)', 'casado'],
    ['CASADO', 'casado'],
    ['Divorciada', 'divorciado'],
    ['Viudo (a)', 'viudo'],
    ['UNION LIBRE', 'concubinato'],
    ['concubinato', 'concubinato'],
  ])('estado civil %s -> %s', (entrada, esperado) => {
    expect(normalizarEstadoCivil(entrada)).toBe(esperado);
  });

  it.each([
    ['hombre', 'hombre'],
    ['H', 'hombre'],
    ['Masculino', 'hombre'],
    ['mujer', 'mujer'],
    ['M', 'mujer'],
    ['Femenino', 'mujer'],
  ])('sexo %s -> %s', (entrada, esperado) => {
    expect(normalizarSexo(entrada)).toBe(esperado);
  });

  it.each([
    ['Sí', 'si'],
    ['SI', 'si'],
    ['si', 'si'],
    ['No', 'no'],
    ['no', 'no'],
    ['Por confirmar', 'por_confirmar'],
    ['por_confirmar', 'por_confirmar'],
  ])('confirmación %s -> %s', (entrada, esperado) => {
    expect(normalizarConfirmacion(entrada)).toBe(esperado);
  });

  it('vacío o no texto es null, igual que la ausencia del dato', () => {
    expect(normalizarSexo(null)).toBeNull();
    expect(normalizarEstadoCivil('  ')).toBeNull();
    expect(normalizarConfirmacion(undefined)).toBeNull();
  });

  it('un valor que no se reconoce se conserva limpio: si el otro lado difiere, la diferencia es real', () => {
    expect(normalizarEstadoCivil('Separado')).toBe('separado');
    expect(normalizarEstadoCivil('Separado')).not.toBe(
      normalizarEstadoCivil('soltero'),
    );
    expect(normalizarSexo('Otro')).toBe('otro');
  });

  it('valores distintos siguen siendo distintos', () => {
    expect(normalizarEstadoCivil('casado')).not.toBe(
      normalizarEstadoCivil('Soltero (a)'),
    );
    expect(normalizarConfirmacion('si')).not.toBe(normalizarConfirmacion('No'));
    expect(normalizarSexo('H')).not.toBe(normalizarSexo('mujer'));
  });
});
