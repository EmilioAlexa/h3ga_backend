import { Module } from '@nestjs/common';
import { ClientesAuxiliaresController } from './clientes-auxiliares.controller';
import { ClientesAuxiliaresService } from './clientes-auxiliares.service';
import { GestionAuxiliaresModule } from './gestion-auxiliares.module';

@Module({
  imports: [GestionAuxiliaresModule],
  controllers: [ClientesAuxiliaresController],
  providers: [ClientesAuxiliaresService],
})
export class ClientesAuxiliaresModule {}
