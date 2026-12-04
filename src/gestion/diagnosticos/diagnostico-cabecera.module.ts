import { Module } from '@nestjs/common';
import { DiagnosticoCabeceraController } from './diagnostico-cabecera.controller';
import { DiagnosticoCabeceraService } from './diagnostico-cabecera.service';
import { DiagnosticoCatalogosController } from './diagnostico-catalogos.controller';
import { DiagnosticoCatalogosService } from './diagnostico-catalogos.service';

@Module({
  controllers: [DiagnosticoCabeceraController, DiagnosticoCatalogosController],
  providers: [DiagnosticoCabeceraService, DiagnosticoCatalogosService],
  exports: [DiagnosticoCabeceraService],
})
export class DiagnosticoCabeceraModule {}
