import { Module } from '@nestjs/common';
import { UsuariosRutaController } from './usuarios-ruta.controller';
import { UsuariosRutaService } from './usuarios-ruta.service';

@Module({
  controllers: [UsuariosRutaController],
  providers: [UsuariosRutaService],
})
export class UsuariosRutaModule {}
