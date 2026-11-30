import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsISO8601, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { estatus_evento_agenda } from '../../../generated/prisma/client';

export class CreateEventoAgendaDto {
  // Se ignora: el evento queda a nombre del asesor que lo agenda (el id del token).
  @ApiPropertyOptional({ description: 'Se ignora: el asesor del evento es siempre el del token.' })
  @IsOptional()
  @IsUUID()
  asesor_id?: string;

  @ApiProperty()
  @IsUUID()
  cliente_id: string;

  // Fecha real del calendario (2026-02-30 se rechaza con 400).
  @ApiProperty({ example: '2026-11-12', description: 'AAAA-MM-DD' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha debe tener formato AAAA-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'La fecha no es una fecha válida del calendario' })
  fecha: string;

  @ApiProperty({ example: '10:00', description: 'HH:mm o HH:mm:ss' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, {
    message: 'La hora debe tener formato HH:mm o HH:mm:ss',
  })
  hora: string;

  @ApiProperty()
  @IsString()
  motivo: string;

  @ApiProperty({ enum: estatus_evento_agenda, enumName: 'estatus_evento_agenda' })
  @IsEnum(estatus_evento_agenda)
  estatus: estatus_evento_agenda;
}
