import { estadoGeneral } from './modalidades.rules';
import {
  hoyCancun,
  clasificarFecha,
  clasificarEvento,
} from './modalidades.rules';

describe('Modalidades - Fechas y zona horaria', () => {
  const now = new Date('2026-11-21T02:00:00Z');

  describe('hoyCancun', () => {
    it('conserva la fecha civil al cruzar medianoche UTC', () => {
      expect(hoyCancun(now)).toBe('2026-11-20');
    });

    it('cambia de fecha a medianoche de Cancún', () => {
      expect(hoyCancun(new Date('2026-11-21T04:59:59Z'))).toBe('2026-11-20');

      expect(hoyCancun(new Date('2026-11-21T05:00:00Z'))).toBe('2026-11-21');
    });
  });

  describe('clasificarFecha', () => {
    it('clasifica fechas civiles al cruzar medianoche UTC', () => {
      expect(clasificarFecha(new Date('2026-11-20'), now)).toBe('hoy');

      expect(clasificarFecha(new Date('2026-11-19'), now)).toBe('vencido');

      expect(clasificarFecha(new Date('2026-11-21'), now)).toBe('futuro');
    });
  });

  describe('clasificarEvento', () => {
    it('clasifica como hoy un evento sin hora', () => {
      expect(clasificarEvento(new Date('2026-11-20'), null, now)).toBe('hoy');
    });

    it('clasifica como vencido un evento cuya hora ya pasó', () => {
      expect(
        clasificarEvento(
          new Date('2026-11-20'),
          new Date('1970-01-01T20:00:00Z'),
          now,
        ),
      ).toBe('vencido');
    });

    it('clasifica como futuro un evento cuya hora no ha llegado', () => {
      expect(
        clasificarEvento(
          new Date('2026-11-20'),
          new Date('1970-01-01T22:00:00Z'),
          now,
        ),
      ).toBe('futuro');
    });

    it('clasifica como futuro un evento del día siguiente', () => {
      expect(
        clasificarEvento(
          new Date('2026-11-21'),
          new Date('1970-01-01T08:00:00Z'),
          now,
        ),
      ).toBe('futuro');
    });
  });
});

describe('Estado general con modalidades No aplica', () => {
  it('devuelve null cuando ninguna modalidad aplica', () => {
    expect(estadoGeneral(['No aplica'])).toBeNull();
  });

  it('devuelve PENDIENTE cuando la modalidad aplicable está por iniciar', () => {
    expect(estadoGeneral(['No aplica', 'Por iniciar'])).toBe('PENDIENTE');
  });

  it('devuelve EN PROCESO cuando existe una modalidad en proceso', () => {
    expect(estadoGeneral(['No aplica', 'En proceso asesor'])).toBe(
      'EN PROCESO',
    );
  });

  it('devuelve FINALIZADO cuando la modalidad aplicable finalizó', () => {
    expect(estadoGeneral(['No aplica', 'Finalizado'])).toBe('FINALIZADO');
  });

  it('devuelve CANCELADO cuando la modalidad aplicable fue cancelada', () => {
    expect(estadoGeneral(['No aplica', 'Cancelado'])).toBe('CANCELADO');
  });

  it('devuelve null cuando todas las modalidades están en No aplica', () => {
    expect(estadoGeneral(['No aplica', 'No aplica'])).toBeNull();
  });
});
