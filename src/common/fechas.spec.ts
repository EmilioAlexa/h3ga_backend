import { DIAS_ANTES_AVISO, fechaLocal, Reloj, ZONA } from './fechas';

describe('fechas', () => {
  it('usa la zona de Cancún y avisa 2 días antes', () => {
    expect(ZONA).toBe('America/Cancun');
    expect(DIAS_ANTES_AVISO).toBe(2);
  });

  it('fechaLocal devuelve el día calendario de Cancún (UTC-5)', () => {
    expect(fechaLocal(new Date('2026-11-12T04:59:59Z'))).toBe('2026-11-11');
    expect(fechaLocal(new Date('2026-11-12T05:00:00Z'))).toBe('2026-11-12');
    expect(fechaLocal(new Date('2026-11-10T23:30:00-05:00'))).toBe('2026-11-10');
  });

  it('Reloj.ahora devuelve la hora actual y se puede fijar con jest.spyOn', () => {
    const reloj = new Reloj();
    expect(Math.abs(reloj.ahora().getTime() - Date.now())).toBeLessThan(1000);
    const fija = new Date('2026-11-10T05:00:00Z');
    jest.spyOn(reloj, 'ahora').mockReturnValue(fija);
    expect(reloj.ahora()).toBe(fija);
  });
});
