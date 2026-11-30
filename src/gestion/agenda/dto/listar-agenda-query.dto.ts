import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsISO8601, IsOptional, Matches } from 'class-validator';
import { estatus_evento_agenda } from '../../../generated/prisma/client';

export class ListarAgendaQueryDto {
  @ApiPropertyOptional({ example: '2026-11-12', description: 'Solo los eventos de esa fecha (AAAA-MM-DD).' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha debe tener formato AAAA-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'La fecha no es una fecha válida del calendario' })
  fecha?: string;

  @ApiPropertyOptional({ enum: estatus_evento_agenda, enumName: 'estatus_evento_agenda' })
  @IsOptional()
  @IsEnum(estatus_evento_agenda)
  estatus?: estatus_evento_agenda;
}
