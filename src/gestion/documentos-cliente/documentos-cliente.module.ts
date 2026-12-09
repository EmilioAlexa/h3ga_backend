import { Module } from '@nestjs/common';
import { GestionDocumentalModule } from '../gestion-documental/gestion-documental.module';
import { DocumentosClienteController } from './documentos-cliente.controller';
import { DocumentosClienteService } from './documentos-cliente.service';
import { DocumentosRecibidoController } from './documentos-recibido.controller';
import { DocumentosRecibidoService } from './documentos-recibido.service';

// GestionDocumentalModule exporta DocumentStorageService: la lectura usa el mismo almacenamiento con el que sube gestión
// documental.
@Module({
  imports: [GestionDocumentalModule],
  controllers: [DocumentosClienteController, DocumentosRecibidoController],
  providers: [DocumentosClienteService, DocumentosRecibidoService],
  exports: [DocumentosClienteService],
})
export class DocumentosClienteModule {}
