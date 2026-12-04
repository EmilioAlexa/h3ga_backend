import { Module } from '@nestjs/common';
import { ClientesLecturaController } from './clientes-lectura.controller';
import { ClientesLecturaService } from './clientes-lectura.service';

@Module({
  controllers: [ClientesLecturaController],
  providers: [ClientesLecturaService],
  exports: [ClientesLecturaService],
})
export class ClientesLecturaModule {}
