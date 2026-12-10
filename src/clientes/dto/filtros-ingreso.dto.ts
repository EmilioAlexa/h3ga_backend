import { BadRequestException } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';

export class FiltrosIngresoDto {
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 32767, description: 'Identificador del catálogo AFORE.' })
  @Type(() => Number) @IsOptional() @IsInt() @Min(1) @Max(32767)
  afore_id?: number;

  @ApiPropertyOptional({ type: String, format: 'date', example: '2026-01-01', description: 'Fecha de ingreso inicial inclusiva (YYYY-MM-DD).' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true })
  fecha_desde?: string;

  @ApiPropertyOptional({ type: String, format: 'date', example: '2026-12-31', description: 'Fecha de ingreso final inclusiva (YYYY-MM-DD).' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true })
  fecha_hasta?: string;
}

export function filtrosIngreso(query: FiltrosIngresoDto): Prisma.clientesWhereInput {
  if (query.fecha_desde && query.fecha_hasta && query.fecha_desde > query.fecha_hasta) {
    throw new BadRequestException('fecha_desde no puede ser posterior a fecha_hasta');
  }
  return {
    ...(query.afore_id !== undefined ? { afore_id: query.afore_id } : {}),
    ...(query.fecha_desde || query.fecha_hasta ? { fecha_ingreso: {
      ...(query.fecha_desde ? { gte: new Date(`${query.fecha_desde}T00:00:00.000Z`) } : {}),
      ...(query.fecha_hasta ? { lte: new Date(`${query.fecha_hasta}T00:00:00.000Z`) } : {}),
    } } : {}),
  };
}
