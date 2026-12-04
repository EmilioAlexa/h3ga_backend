import { Module } from '@nestjs/common';
import { UnificacionNssController } from './unificacion-nss.controller';
import { UnificacionNssService } from './unificacion-nss.service';

@Module({
  controllers: [UnificacionNssController],
  providers: [UnificacionNssService],
  exports: [UnificacionNssService],
})
export class UnificacionNssModule {}
