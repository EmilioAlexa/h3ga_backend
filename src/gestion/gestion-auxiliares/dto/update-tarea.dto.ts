import { Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class UpdateTareaDto {
  @ApiPropertyOptional({ maxLength: 250 })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  titulo?: string;

  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  instrucciones?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @ValidateIf((_dto, value) => value !== undefined && value !== null)
  @IsUUID()
  etapa_tramite_id?: string | null;
}
