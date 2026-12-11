'use strict';
// Precarga SOLO para pruebas (node -r): imprime una marca cuando Nest corre los ganchos de destrucción (onModuleDestroy,
// que cierra Prisma) tras una señal. Solo los dispara la señal si la app llamó a enableShutdownHooks(); sirve para comprobarlo
// en test/arranque-despliegue.e2e-spec.ts.
const { NestApplication } = require('@nestjs/core');
const contexto = Object.getPrototypeOf(NestApplication.prototype);
const original = contexto.callDestroyHook;
contexto.callDestroyHook = function (...args) {
  process.stdout.write('MARCA_APP_CERRADA\n');
  return original.apply(this, args);
};
