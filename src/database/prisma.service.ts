import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { leerDbPoolMax } from './pool-max';

// Tablas con la columna orden_captura (listas del F1 y correcciones).
export const ORDEN_CAPTURA_TABLAS = [
  'plan_accion',
  'periodos_inconsistencias',
  'situacion_patrimonial_hijos',
  'modalidad10_criterios',
  'modalidad40_criterios',
  'retroactivo_evaluacion_conveniencia',
  'correcciones_cliente',
] as const;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
    options: '-c timezone=UTC',
    max: leerDbPoolMax(process.env.DB_POOL_MAX),
  });

  super({
    adapter,
    // orden_captura es interna (solo sirve para ordenar las listas por orden de captura): nunca sale en una respuesta, ni en una
    // consulta con include. Se ordena por ella con orderBy (omit no lo impide). Ver la migración 20261207120000_orden_captura_listas.
    omit: Object.fromEntries(ORDEN_CAPTURA_TABLAS.map((tabla) => [tabla, { orden_captura: true }])),
  });
}

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}