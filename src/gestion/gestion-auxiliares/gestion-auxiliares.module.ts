import { Module } from '@nestjs/common';
import { GestionDocumentalModule } from '../gestion-documental/gestion-documental.module';
import { GestionAuxiliaresController } from './gestion-auxiliares.controller';
import { GestionAuxiliaresService } from './gestion-auxiliares.service';

@Module({
  imports: [GestionDocumentalModule],
  controllers: [GestionAuxiliaresController],
  providers: [GestionAuxiliaresService],
  exports: [GestionAuxiliaresService],
})
export class GestionAuxiliaresModule {}
