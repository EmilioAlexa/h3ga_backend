import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

function normalizarOrden(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const v = value.trim().toLowerCase();
  if (v === 'más recientes' || v === 'mas recientes' || v === 'mas_recientes' || v === 'recientes') return 'recientes';
  if (v === 'más antiguos' || v === 'mas antiguos' || v === 'mas_antiguos' || v === 'antiguos') return 'antiguos';
  if (v === 'nombre' || v === 'compromiso') return v;
  return value.trim();
}

export class QueryProcesoFinalClientesDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(8)
  @Max(14)
  etapa_paso?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32767)
  estatus_id?: number;

  @IsOptional()
  @Transform(({ value }) => normalizarOrden(value))
  @IsIn(['nombre', 'compromiso', 'recientes', 'antiguos'])
  orden: 'nombre' | 'compromiso' | 'recientes' | 'antiguos' = 'nombre';

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsIn(['Pendiente', 'En proceso', 'Finalizado', 'Cancelado'])
  estado?: 'Pendiente' | 'En proceso' | 'Finalizado' | 'Cancelado';
}
