import { Module } from '@nestjs/common';
import { AvisosModule } from '../avisos/avisos.module';
import { EtapasController } from './etapas.controller';
import { EtapasService } from './etapas.service';

// AvisosModule aporta el Reloj compartido (el mismo que usan los avisos y que las pruebas fijan).
@Module({
  imports: [AvisosModule],
  controllers: [EtapasController],
  providers: [EtapasService],
  exports: [EtapasService],
})
export class EtapasModule {}
