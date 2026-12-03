import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { SesionController } from './sesion.controller';
import { SesionService } from './sesion.service';

// AuthModule aporta el JwtModule (mismo secreto y vigencia que el login de Emilio) y el limitador global.
@Module({
  imports: [AuthModule],
  controllers: [SesionController],
  providers: [SesionService],
  exports: [SesionService],
})
export class SesionModule {}
