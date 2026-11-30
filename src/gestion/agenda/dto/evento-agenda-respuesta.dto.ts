import { ApiProperty } from '@nestjs/swagger';
import { estatus_evento_agenda } from '../../../generated/prisma/client';

// Evento de agenda tal como lo ve el usuario. fecha y hora son texto (AAAA-MM-DD y HH:mm:ss); hora, motivo y
// estatus pueden ser nulos en eventos que no se crearon por esta API.
export class EventoAgendaRespuesta {
  @ApiProperty({ example: '0b1e6f1c-6f7a-4a53-9c1d-3c1f0f3f2a10' })
  id: string;

  @ApiProperty({ description: 'Asesor dueño del evento (siempre el del token al crearlo).', example: '16699b14-2d83-4fab-9d9d-1f4f16131f61' })
  asesor_id: string;

  @ApiProperty({ example: 'f9fc07b8-677e-4e34-9ee4-7e6b43c605e3' })
  cliente_id: string;

  @ApiProperty({ description: 'Fecha de la cita (AAAA-MM-DD).', example: '2026-11-12' })
  fecha: string;

  @ApiProperty({ type: String, nullable: true, description: 'Hora de la cita (HH:mm:ss).', example: '10:00:00' })
  hora: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Revisión de expediente' })
  motivo: string | null;

  @ApiProperty({ enum: estatus_evento_agenda, enumName: 'estatus_evento_agenda', nullable: true, example: 'pendiente' })
  estatus: estatus_evento_agenda | null;
}
