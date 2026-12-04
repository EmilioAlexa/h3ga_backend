import { Module } from '@nestjs/common';
import { DiagnosticoAnalisisController } from './diagnostico-analisis.controller';
import { DiagnosticoAnalisisService } from './diagnostico-analisis.service';

@Module({
  controllers: [DiagnosticoAnalisisController],
  providers: [DiagnosticoAnalisisService],
  exports: [DiagnosticoAnalisisService],
})
export class DiagnosticoAnalisisModule {}
