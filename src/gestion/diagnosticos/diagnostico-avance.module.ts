import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AvanceEtapa1Service } from './avance-etapa1.service';
import { AvanceF1Interceptor } from './avance-f1.interceptor';

@Module({
  providers: [AvanceEtapa1Service, { provide: APP_INTERCEPTOR, useClass: AvanceF1Interceptor }],
  exports: [AvanceEtapa1Service],
})
export class DiagnosticoAvanceModule {}
