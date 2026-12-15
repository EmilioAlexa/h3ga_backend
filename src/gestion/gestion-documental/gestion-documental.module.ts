import { AvisosModule } from '../avisos/avisos.module';
import { Module } from '@nestjs/common';
import { AlmacenamientoDocumentosModule } from '../almacenamiento-documentos/almacenamiento-documentos.module';
import { GestionDocumentalController } from './gestion-documental.controller';
import { GestionDocumentalService } from './gestion-documental.service';

@Module({ imports: [AvisosModule, AlmacenamientoDocumentosModule], controllers: [GestionDocumentalController], providers: [GestionDocumentalService], exports: [GestionDocumentalService] })
export class GestionDocumentalModule {}
