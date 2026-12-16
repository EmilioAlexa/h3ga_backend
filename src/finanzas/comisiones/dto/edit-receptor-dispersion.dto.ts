import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class EditReceptorDispersionDto {
  @ApiProperty({ maxLength: 150, description: 'Corrección descriptiva del mismo destinatario externo.' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  nombre_externo: string;

}
