import { Module } from '@nestjs/common';
import { CorreccionesLecturaController } from './correcciones-lectura.controller';
import { CorreccionesLecturaService } from './correcciones-lectura.service';

@Module({
  controllers: [CorreccionesLecturaController],
  providers: [CorreccionesLecturaService],
  exports: [CorreccionesLecturaService],
})
export class CorreccionesLecturaModule {}
