import { estatus_evento_agenda } from '../../generated/prisma/client';
import { EventoAgendaRespuesta } from './dto/evento-agenda-respuesta.dto';

// '10:00' y '10:00:00' son la misma hora: se comparan con segundos.
export function normalizarHora(hora: string): string {
  return /^\d{2}:\d{2}$/.test(hora) ? `${hora}:00` : hora;
}

// Prisma entrega `fecha` (date) y `hora` (time) como Date en UTC; la API conserva los textos de Isaac:
// fecha AAAA-MM-DD y hora HH:mm:ss. Las columnas hora, motivo y estatus pueden ser nulas en la base.
export const aFechaTexto = (fecha: Date): string => fecha.toISOString().slice(0, 10);
export const aHoraTexto = (hora: Date): string => hora.toISOString().slice(11, 19);
export const deFechaTexto = (fecha: string): Date => new Date(`${fecha}T00:00:00.000Z`);
export const deHoraTexto = (hora: string): Date => new Date(`1970-01-01T${normalizarHora(hora)}.000Z`);

export interface FilaEvento {
  id: string;
  asesor_id: string;
  cliente_id: string;
  fecha: Date;
  hora: Date | null;
  motivo: string | null;
  estatus: estatus_evento_agenda | null;
}

export function aRespuesta(fila: FilaEvento): EventoAgendaRespuesta {
  return {
    id: fila.id,
    asesor_id: fila.asesor_id,
    cliente_id: fila.cliente_id,
    fecha: aFechaTexto(fila.fecha),
    hora: fila.hora ? aHoraTexto(fila.hora) : null,
    motivo: fila.motivo,
    estatus: fila.estatus,
  };
}
