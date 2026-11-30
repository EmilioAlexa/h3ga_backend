import { Injectable } from '@nestjs/common';

// Zona horaria de negocio: America/Cancún (UTC-5, sin horario de verano).
export const ZONA = 'America/Cancun';

// Días antes del compromiso en que empieza a avisarse (regla confirmada: fecha_compromiso − 2 días).
export const DIAS_ANTES_AVISO = 2;

const formato = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// Fecha calendario (AAAA-MM-DD) en la zona de negocio para un instante dado.
export function fechaLocal(ahora: Date): string {
  return formato.format(ahora);
}

// Fuente de la hora actual. Se inyecta para poder fijar la hora en las pruebas (jest.spyOn(reloj, 'ahora')).
@Injectable()
export class Reloj {
  ahora(): Date {
    return new Date();
  }
}
