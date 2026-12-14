import { IsIn, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class RevisarEnvioDto {
  @IsIn(['validado', 'no_validado', 'cancelado'])
  resultado!: 'validado' | 'no_validado' | 'cancelado';

  @ValidateIf((dto: RevisarEnvioDto) => dto.resultado === 'no_validado')
  @IsString()
  @MaxLength(4000)
  comentario?: string;

  @ValidateIf((dto: RevisarEnvioDto) => dto.resultado !== 'cancelado')
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  observacion?: string;
}
