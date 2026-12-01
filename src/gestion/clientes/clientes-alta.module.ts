import { Module } from '@nestjs/common';
import { AvisosModule } from '../avisos/avisos.module';
import { EtapasModule } from '../etapas/etapas.module';
import { ClientesAltaController } from './clientes-alta.controller';
import { ClientesAltaService } from './clientes-alta.service';

// EtapasModule aporta asegurarEtapasDeCliente; AvisosModule, el Reloj compartido (el que fijan las pruebas).
@Module({
  imports: [AvisosModule, EtapasModule],
  controllers: [ClientesAltaController],
  providers: [ClientesAltaService],
  exports: [ClientesAltaService],
})
export class ClientesAltaModule {}
