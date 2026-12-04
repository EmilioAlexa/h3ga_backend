import { Module } from '@nestjs/common';
import { CorreccionesEscrituraController } from './correcciones-escritura.controller';
import { CorreccionesEscrituraService } from './correcciones-escritura.service';

@Module({
  controllers: [CorreccionesEscrituraController],
  providers: [CorreccionesEscrituraService],
  exports: [CorreccionesEscrituraService],
})
export class CorreccionesEscrituraModule {}
