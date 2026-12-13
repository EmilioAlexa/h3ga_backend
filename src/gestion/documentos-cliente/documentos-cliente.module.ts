import { Module } from '@nestjs/common';
import { AlmacenamientoDocumentosModule } from '../almacenamiento-documentos/almacenamiento-documentos.module';
import { DocumentosClienteController } from './documentos-cliente.controller';
import { DocumentosClienteService } from './documentos-cliente.service';
import { DocumentosRecibidoController } from './documentos-recibido.controller';
import { DocumentosRecibidoService } from './documentos-recibido.service';
import { DocumentosRevisarController } from './documentos-revisar.controller';
import { DocumentosRevisarService } from './documentos-revisar.service';

// La lectura usa el mismo almacenamiento compartido que la subida documental.
@Module({
  imports: [AlmacenamientoDocumentosModule],
  controllers: [DocumentosClienteController, DocumentosRecibidoController, DocumentosRevisarController],
  providers: [DocumentosClienteService, DocumentosRecibidoService, DocumentosRevisarService],
  exports: [DocumentosClienteService],
})
export class DocumentosClienteModule {}
