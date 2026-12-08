import { Module } from '@nestjs/common';
import { DiagnosticoPatrimonialController } from './diagnostico-patrimonial.controller';
import { DiagnosticoPatrimonialService } from './diagnostico-patrimonial.service';

@Module({
  controllers: [DiagnosticoPatrimonialController],
  providers: [DiagnosticoPatrimonialService],
  exports: [DiagnosticoPatrimonialService],
})
export class DiagnosticoPatrimonialModule {}
