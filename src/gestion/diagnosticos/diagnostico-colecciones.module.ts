import { Module } from '@nestjs/common';
import { DiagnosticoColeccionesController } from './diagnostico-colecciones.controller';
import { DiagnosticoColeccionesService } from './diagnostico-colecciones.service';

@Module({
  controllers: [DiagnosticoColeccionesController],
  providers: [DiagnosticoColeccionesService],
  exports: [DiagnosticoColeccionesService],
})
export class DiagnosticoColeccionesModule {}
