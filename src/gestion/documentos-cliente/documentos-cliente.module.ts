import { Module } from '@nestjs/common';
import { GestionDocumentalModule } from '../gestion-documental/gestion-documental.module';
import { DocumentosClienteController } from './documentos-cliente.controller';
import { DocumentosClienteService } from './documentos-cliente.service';

// GestionDocumentalModule exporta DocumentStorageService: la lectura usa el mismo almacenamiento con el que sube gestión
// documental.
@Module({
  imports: [GestionDocumentalModule],
  controllers: [DocumentosClienteController],
  providers: [DocumentosClienteService],
  exports: [DocumentosClienteService],
})
export class DocumentosClienteModule {}
