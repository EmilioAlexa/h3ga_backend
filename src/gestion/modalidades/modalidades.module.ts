import { Module } from '@nestjs/common';
import { AlmacenamientoDocumentosModule } from '../almacenamiento-documentos/almacenamiento-documentos.module';
import { ModalidadesController } from './modalidades.controller';
import { ModalidadesService } from './modalidades.service';

@Module({ imports: [AlmacenamientoDocumentosModule], controllers: [ModalidadesController], providers: [ModalidadesService] })
export class ModalidadesModule {}
