import { ArrayMinSize, ArrayUnique, IsArray, IsUUID, IsBoolean, IsOptional, Matches } from 'class-validator';

export class ConfirmarAdministrativaDto {
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  version_distribucion?: string;

  @IsOptional()
  @IsUUID()
  solicitud_id?: string;

  @IsBoolean()
  general: boolean;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  comision_ids: string[];
}
