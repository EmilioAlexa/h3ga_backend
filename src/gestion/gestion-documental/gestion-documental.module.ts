import { Module } from '@nestjs/common';
import { AlmacenamientoDocumentosModule } from '../almacenamiento-documentos/almacenamiento-documentos.module';
import { GestionDocumentalController } from './gestion-documental.controller';
import { GestionDocumentalService } from './gestion-documental.service';

@Module({ imports: [AlmacenamientoDocumentosModule], controllers: [GestionDocumentalController], providers: [GestionDocumentalService], exports: [GestionDocumentalService] })
export class GestionDocumentalModule {}
