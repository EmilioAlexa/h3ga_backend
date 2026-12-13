import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateEnvioDto {
  @ApiPropertyOptional({ maxLength: 250 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(250)
  titulo?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 32767 })
  @ValidateIf((_object, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32767)
  tipo_documento_id?: number;

  // null is accepted deliberately to detach the envio from its task.
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  tarea_id?: string | null;
}
