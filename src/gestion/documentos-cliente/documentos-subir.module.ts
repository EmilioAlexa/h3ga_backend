import { AvisosModule } from '../avisos/avisos.module';
import { Module } from '@nestjs/common';
import { AlmacenamientoDocumentosModule } from '../almacenamiento-documentos/almacenamiento-documentos.module';
import { DocumentosSubirController } from './documentos-subir.controller';
import { DocumentosSubirService } from './documentos-subir.service';

// La subida usa el almacenamiento documental compartido.
@Module({
  imports: [AvisosModule, AlmacenamientoDocumentosModule],
  controllers: [DocumentosSubirController],
  providers: [DocumentosSubirService],
  exports: [DocumentosSubirService],
})
export class DocumentosSubirModule {}
