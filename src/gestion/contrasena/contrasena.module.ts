import { Module } from '@nestjs/common';
import { ContrasenaController } from './contrasena.controller';
import { ContrasenaService } from './contrasena.service';

@Module({
  controllers: [ContrasenaController],
  providers: [ContrasenaService],
  exports: [ContrasenaService],
})
export class ContrasenaModule {}
