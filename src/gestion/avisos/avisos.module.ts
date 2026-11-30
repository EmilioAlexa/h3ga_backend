import { Module } from '@nestjs/common';
import { Reloj } from '../../common/fechas';
import { AvisosController } from './avisos.controller';
import { AvisosService } from './avisos.service';

@Module({
  controllers: [AvisosController],
  providers: [AvisosService, Reloj],
  exports: [AvisosService, Reloj],
})
export class AvisosModule {}
