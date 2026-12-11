import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  IsNotEmpty,
} from 'class-validator';

export class CorrectCondicionesContratoDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') solicitud_id: string;
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) version: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(1000) motivo: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_contrato?: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @Matches(/^\d{1,8}(?:\.\d{1,2})?$/)
  salario_diario?: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @Matches(/^\d{1,10}(?:\.\d{1,2})?$/)
  monto_mensual?: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @MaxLength(100)
  periodo_contrato?: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  plazo_indefinido?: boolean;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_termino_estimada?: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(32767)
  tipo_venta_id?: number;
}
