import { Module } from '@nestjs/common';
import { GestionDocumentalModule } from '../gestion-documental/gestion-documental.module';
import { DocumentosSubirController } from './documentos-subir.controller';
import { DocumentosSubirService } from './documentos-subir.service';

// GestionDocumentalModule exporta DocumentStorageService: la subida guarda con el mismo almacenamiento que gestión documental.
@Module({
  imports: [GestionDocumentalModule],
  controllers: [DocumentosSubirController],
  providers: [DocumentosSubirService],
  exports: [DocumentosSubirService],
})
export class DocumentosSubirModule {}
