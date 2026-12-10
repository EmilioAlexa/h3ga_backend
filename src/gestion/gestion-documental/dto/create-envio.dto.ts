import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

export class CreateEnvioDto {
  // Opcional: si se envía, el cliente se obtiene de la tarea y no del DTO.
  @IsOptional()
  @IsUUID()
  tarea_id?: string;

  @IsOptional()
  @IsUUID()
  cliente_id?: string;

  @IsString()
  @MaxLength(250)
  titulo!: string;

  @IsInt()
  @Min(1)
  @Type(() => Number)
  tipo_documento_id!: number;
}
