import {
  DIAS_ANTES_AVISO,
  fechaLocal,
  rangoDePeriodo,
  Reloj,
  sumarDias,
  ZONA,
} from './fechas';

describe('fechas', () => {
  it('usa la zona de Cancún y avisa 2 días antes', () => {
    expect(ZONA).toBe('America/Cancun');
    expect(DIAS_ANTES_AVISO).toBe(2);
  });

  it('fechaLocal devuelve el día calendario de Cancún (UTC-5)', () => {
    expect(fechaLocal(new Date('2026-11-12T04:59:59Z'))).toBe('2026-11-11');
    expect(fechaLocal(new Date('2026-11-12T05:00:00Z'))).toBe('2026-11-12');
    expect(fechaLocal(new Date('2026-11-10T23:30:00-05:00'))).toBe(
      '2026-11-10',
    );
  });

  it('Reloj.ahora devuelve la hora actual y se puede fijar con jest.spyOn', () => {
    const reloj = new Reloj();
    expect(Math.abs(reloj.ahora().getTime() - Date.now())).toBeLessThan(1000);
    const fija = new Date('2026-11-10T05:00:00Z');
    jest.spyOn(reloj, 'ahora').mockReturnValue(fija);
    expect(reloj.ahora()).toBe(fija);
  });
});

describe('rangoDePeriodo', () => {
  it('CP-56 semana de lunes a domingo y mes calendario en Cancún; domingo 23:30 pertenece a esa semana, lunes 00:00 a la siguiente', () => {
    // Semana (lunes a domingo) de cualquier día de ella.
    for (const dia of ['2026-11-09', '2026-11-11', '2026-11-15']) {
      expect(rangoDePeriodo('semanal', dia)).toEqual({
        desde: '2026-11-09',
        hasta: '2026-11-15',
      });
    }
    // Semana que cruza el fin de año.
    expect(rangoDePeriodo('semanal', '2026-12-31')).toEqual({
      desde: '2026-12-28',
      hasta: '2027-01-03',
    });
    // Mes calendario, con febrero bisiesto y diciembre.
    expect(rangoDePeriodo('mensual', '2026-11-11')).toEqual({
      desde: '2026-11-01',
      hasta: '2026-11-30',
    });
    expect(rangoDePeriodo('mensual', '2028-02-10')).toEqual({
      desde: '2028-02-01',
      hasta: '2028-02-29',
    });
    expect(rangoDePeriodo('mensual', '2026-12-31')).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-31',
    });

    // Borde de zona: domingo 8 de noviembre, 23:30 en Cancún (04:30 UTC del lunes) sigue en esa semana...
    const domingoNoche = fechaLocal(new Date('2026-11-09T04:30:00Z'));
    expect(rangoDePeriodo('semanal', domingoNoche)).toEqual({
      desde: '2026-11-02',
      hasta: '2026-11-08',
    });
    // ...y el lunes 9 a las 00:00 de Cancún (05:00 UTC) ya es la siguiente.
    const lunesMadrugada = fechaLocal(new Date('2026-11-09T05:00:00Z'));
    expect(rangoDePeriodo('semanal', lunesMadrugada)).toEqual({
      desde: '2026-11-09',
      hasta: '2026-11-15',
    });
  });

  it('rechaza una fecha que no existe en el calendario', () => {
    expect(() => rangoDePeriodo('semanal', '2026-02-30')).toThrow();
    expect(() => rangoDePeriodo('mensual', 'no-es-fecha')).toThrow();
  });
});

describe('rangoDePeriodo: trimestres y bordes', () => {
  it.each([
    ['2026-01-01', '2026-01-01', '2026-03-31'],
    ['2026-03-31', '2026-01-01', '2026-03-31'],
    ['2026-04-01', '2026-04-01', '2026-06-30'],
    ['2026-06-30', '2026-04-01', '2026-06-30'],
    ['2026-07-15', '2026-07-01', '2026-09-30'],
    ['2026-09-30', '2026-07-01', '2026-09-30'],
    ['2026-10-01', '2026-10-01', '2026-12-31'],
    ['2026-12-31', '2026-10-01', '2026-12-31'],
    ['2028-02-29', '2028-01-01', '2028-03-31'],
  ])('trimestral de %s es %s a %s', (fecha, desde, hasta) => {
    expect(rangoDePeriodo('trimestral', fecha)).toEqual({ desde, hasta });
  });

  it('semanal: lunes y domingo son los extremos; cruza mes y año bisiesto', () => {
    expect(rangoDePeriodo('semanal', '2026-12-07')).toEqual({
      desde: '2026-12-07',
      hasta: '2026-12-13',
    });
    expect(rangoDePeriodo('semanal', '2026-12-13')).toEqual({
      desde: '2026-12-07',
      hasta: '2026-12-13',
    });
    expect(rangoDePeriodo('semanal', '2028-02-29')).toEqual({
      desde: '2028-02-28',
      hasta: '2028-03-05',
    });
    expect(rangoDePeriodo('semanal', '2026-03-01')).toEqual({
      desde: '2026-02-23',
      hasta: '2026-03-01',
    });
  });

  it('mensual: fines de mes de 28, 29, 30 y 31 días', () => {
    expect(rangoDePeriodo('mensual', '2026-02-15').hasta).toBe('2026-02-28');
    expect(rangoDePeriodo('mensual', '2028-02-15').hasta).toBe('2028-02-29');
    expect(rangoDePeriodo('mensual', '2100-02-15').hasta).toBe('2100-02-28'); // 2100 no es bisiesto
    expect(rangoDePeriodo('mensual', '2026-04-10').hasta).toBe('2026-04-30');
    expect(rangoDePeriodo('mensual', '2026-01-10').hasta).toBe('2026-01-31');
  });

  it.each([
    '2026-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-04-31',
    '2026-1-1',
    '',
    '2026-11-11T00:00',
    ' 2026-11-11',
  ])('rechaza la fecha inválida %p', (f) => {
    expect(() => rangoDePeriodo('mensual', f)).toThrow(/Fecha inválida/);
    expect(() => rangoDePeriodo('trimestral', f)).toThrow(/Fecha inválida/);
    expect(() => rangoDePeriodo('semanal', f)).toThrow(/Fecha inválida/);
  });
});

describe('sumarDias', () => {
  it('suma y resta días cruzando mes, año y febrero bisiesto', () => {
    expect(sumarDias('2026-11-30', 1)).toBe('2026-12-01');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(sumarDias('2027-01-01', -1)).toBe('2026-12-31');
    expect(sumarDias('2028-02-28', 1)).toBe('2028-02-29');
    expect(sumarDias('2028-02-29', 1)).toBe('2028-03-01');
    expect(sumarDias('2026-02-28', 1)).toBe('2026-03-01');
    expect(sumarDias('2026-11-11', 0)).toBe('2026-11-11');
    expect(sumarDias('2026-01-01', 365)).toBe('2027-01-01');
    expect(sumarDias('2026-11-11', 2)).toBe('2026-11-13');
  });

  it('rechaza una fecha inexistente', () => {
    expect(() => sumarDias('2026-02-30', 1)).toThrow(/Fecha inválida/);
  });
});
