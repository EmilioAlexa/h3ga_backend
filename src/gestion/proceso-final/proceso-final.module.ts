import { Module } from '@nestjs/common';
import { AlmacenamientoDocumentosModule } from '../almacenamiento-documentos/almacenamiento-documentos.module';
import { AvisosModule } from '../avisos/avisos.module';
import { ProcesoFinalController } from './proceso-final.controller';
import { ProcesoFinalService } from './proceso-final.service';
import { ProcesoFinalDocumentosService } from './proceso-final-documentos.service';

@Module({
  imports: [AlmacenamientoDocumentosModule, AvisosModule],
  controllers: [ProcesoFinalController],
  providers: [ProcesoFinalService, ProcesoFinalDocumentosService],
})
export class ProcesoFinalModule {}
