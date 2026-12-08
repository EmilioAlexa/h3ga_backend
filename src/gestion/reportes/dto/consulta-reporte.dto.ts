import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, Matches } from 'class-validator';
import type { PeriodoReporte } from '../periodos';

export const PERIODOS_REPORTE: PeriodoReporte[] = ['semanal', 'mensual', 'trimestral'];

// GET /reportes: periodo semanal (lunes a domingo), mensual (mes calendario) o trimestral (trimestre de calendario)
// que contiene a `fecha` (por defecto, hoy en Cancún). Que la fecha exista en el calendario se valida en el servicio.
// El ValidationPipe global (whitelist + forbidNonWhitelisted) rechaza cualquier parámetro que no esté aquí.
export class ConsultaReporteDto {
  @ApiProperty({ enum: PERIODOS_REPORTE, example: 'trimestral' })
  @IsIn(PERIODOS_REPORTE, { message: 'periodo debe ser semanal, mensual o trimestral.' })
  periodo!: PeriodoReporte;

  @ApiPropertyOptional({ example: '2026-11-15', description: 'AAAA-MM-DD; por omisión, hoy en Cancún.' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'fecha debe tener el formato AAAA-MM-DD.' })
  fecha?: string;
}
