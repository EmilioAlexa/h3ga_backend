import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { AlmacenLimiteLoginRuta, LimiteLoginRutaGuard, LimiteLoginRutaInterceptor } from './limite-login-ruta';
import { SesionController } from './sesion.controller';
import { SesionService } from './sesion.service';

// AuthModule aporta el JwtModule (mismo secreto y vigencia que el login de Emilio) y el limitador global.
@Module({
  imports: [AuthModule],
  controllers: [SesionController],
  providers: [SesionService, { provide: AlmacenLimiteLoginRuta, useFactory: () => new AlmacenLimiteLoginRuta() }, LimiteLoginRutaGuard, LimiteLoginRutaInterceptor],
  exports: [SesionService],
})
export class SesionModule {}
