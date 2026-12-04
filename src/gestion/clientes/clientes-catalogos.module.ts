import { Module } from '@nestjs/common';
import { ClientesCatalogosController } from './clientes-catalogos.controller';
import { ClientesCatalogosService } from './clientes-catalogos.service';

@Module({
  controllers: [ClientesCatalogosController],
  providers: [ClientesCatalogosService],
  exports: [ClientesCatalogosService],
})
export class ClientesCatalogosModule {}
