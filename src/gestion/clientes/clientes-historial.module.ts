import { Module } from '@nestjs/common';
import { HistorialLaboralController } from './historial-laboral.controller';
import { HistorialLaboralService } from './historial-laboral.service';

@Module({
  controllers: [HistorialLaboralController],
  providers: [HistorialLaboralService],
  exports: [HistorialLaboralService],
})
export class ClientesHistorialModule {}
