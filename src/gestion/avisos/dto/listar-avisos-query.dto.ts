import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

export class ListarAvisosQueryDto {
  @ApiPropertyOptional({ description: 'Filtra por avisos atendidos (true) o pendientes (false).' })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  atendido?: boolean;
}
