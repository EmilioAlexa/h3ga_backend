import { Module } from '@nestjs/common';
import { CONTROLADORES_LISTAS } from './diagnostico-listas.controller';
import { DiagnosticoListasService } from './diagnostico-listas.service';

@Module({
  controllers: CONTROLADORES_LISTAS,
  providers: [DiagnosticoListasService],
  exports: [DiagnosticoListasService],
})
export class DiagnosticoListasModule {}
