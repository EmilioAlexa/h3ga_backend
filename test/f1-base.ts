import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// Base común de las pruebas e2e del diagnóstico especializado (F1): levanta la aplicación real contra
// PostgreSQL de pruebas, crea usuarios por rol (asesor A y B, auxiliar con autorización, administrador, administrador
// financiero), clientes y etapas, y borra lo que creó. Solo datos ficticios.
export interface BaseF1 {
  app: INestApplication;
  prisma: PrismaService;
  prefix: string;
  asesorA: string;
  asesorB: string;
  auxiliar: string;
  administrador: string;
  financiero: string;
  tokens: { A: string; B: string; aux: string; admin: string; fin: string };
  get: (ruta: string, token?: string) => request.Test;
  post: (ruta: string, token?: string, cuerpo?: object) => request.Test;
  patch: (ruta: string, token?: string, cuerpo?: object) => request.Test;
  put: (ruta: string, token?: string, cuerpo?: object) => request.Test;
  del: (ruta: string, token?: string) => request.Test;
  usuario: (rol: 'asesor' | 'auxiliar administrativo' | 'administrador' | 'administrador financiero', sufijo: string) => Promise<string>;
  tokenDe: (id: string) => Promise<string>;
  cliente: (asesor: string, sufijo: string, extra?: Record<string, unknown>) => Promise<string>;
  autorizar: (clienteId: string, auxiliarId: string, activo: boolean) => Promise<void>;
  tipo: (nombre: string) => Promise<number>;
  corregir: (clienteId: string, tipoNombre: string, extra?: Record<string, unknown>) => Promise<string>;
  etapa: (clienteId: string, paso: number, estatus: string, avance: number, extra?: Record<string, unknown>) => Promise<string>;
  limpiar: () => Promise<void>;
}

export async function iniciarBaseF1(nombre: string): Promise<BaseF1> {
  const prefix = `F1-${nombre}-${randomUUID().slice(0, 8)}`;
  const modulo = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ThrottlerStorage)
    .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 60_000, isBlocked: false, timeToBlockExpire: 0 }) })
    .compile();
  const app = modulo.createNestApplication();
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.init();
  const prisma = app.get(PrismaService);
  const jwt = app.get(JwtService);

  if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
  const url = new URL(process.env.DATABASE_URL!);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
    throw new Error('DATABASE_URL fuera de una base de pruebas local');
  }

  const server = app.getHttpServer();
  const conToken = (r: request.Test, token?: string) => (token ? r.set('Authorization', `Bearer ${token}`) : r);
  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const autorizacionIds: string[] = [];

  const rol = async (nombreRol: string) => {
    const existente = await prisma.roles.findUnique({ where: { nombre: nombreRol } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre: nombreRol, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  };
  const usuario: BaseF1['usuario'] = async (nombreRol, sufijo) => {
    const fila = await prisma.usuarios.create({
      data: { rol_id: await rol(nombreRol), nombre: 'Prueba', apellido_paterno: `${prefix}-${sufijo}`, correo_electronico: `${prefix}.${sufijo}@example.test`.toLowerCase(), activo: true },
    });
    userIds.push(fila.id);
    return fila.id;
  };
  const tokenDe = (id: string) => jwt.signAsync({ sub: id });

  const asesorA = await usuario('asesor', 'asesorA');
  const asesorB = await usuario('asesor', 'asesorB');
  const auxiliar = await usuario('auxiliar administrativo', 'auxiliar');
  const administrador = await usuario('administrador', 'admin');
  const financiero = await usuario('administrador financiero', 'financiero');
  const [A, B, aux, admin, fin] = await Promise.all([asesorA, asesorB, auxiliar, administrador, financiero].map(tokenDe));

  return {
    app,
    prisma,
    prefix,
    asesorA,
    asesorB,
    auxiliar,
    administrador,
    financiero,
    tokens: { A, B, aux, admin, fin },
    get: (ruta, token) => conToken(request(server).get(`/api${ruta}`), token),
    post: (ruta, token, cuerpo) => conToken(request(server).post(`/api${ruta}`), token).send(cuerpo ?? {}),
    patch: (ruta, token, cuerpo) => conToken(request(server).patch(`/api${ruta}`), token).send(cuerpo ?? {}),
    put: (ruta, token, cuerpo) => conToken(request(server).put(`/api${ruta}`), token).send(cuerpo ?? {}),
    del: (ruta, token) => conToken(request(server).delete(`/api${ruta}`), token),
    usuario,
    tokenDe,
    cliente: async (asesor, sufijo, extra = {}) => {
      const fila = await prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesor, ...extra }, select: { id: true } });
      clienteIds.push(fila.id);
      return fila.id;
    },
    autorizar: async (clienteId, auxiliarId, activo) => {
      const fila = await prisma.cliente_auxiliares.create({ data: { cliente_id: clienteId, auxiliar_id: auxiliarId, autorizado_por: asesorA, activo } });
      autorizacionIds.push(fila.id);
    },
    tipo: async (nombreTipo) => (await prisma.tipo_correccion.findFirstOrThrow({ where: { nombre: nombreTipo }, select: { id: true } })).id,
    corregir: async (clienteId, tipoNombre, extra = {}) => {
      const tipo_correccion_id = (await prisma.tipo_correccion.findFirstOrThrow({ where: { nombre: tipoNombre }, select: { id: true } })).id;
      return (await prisma.correcciones_cliente.create({ data: { cliente_id: clienteId, tipo_correccion_id, ...extra }, select: { id: true } })).id;
    },
    etapa: async (clienteId, paso, estatus, avance, extra = {}) => {
      const etapa = await prisma.etapas_proceso.findFirstOrThrow({ where: { numero_paso: paso }, select: { id: true } });
      const est = await prisma.estatus_tramite.findFirstOrThrow({ where: { nombre: estatus }, select: { id: true } });
      return (await prisma.etapas_tramite.create({ data: { cliente_id: clienteId, etapa_id: etapa.id, estatus_id: est.id, avance_porcentaje: avance, ...extra }, select: { id: true } })).id;
    },
    // Borra todo lo que cuelga de los clientes creados, en el orden de las claves foráneas.
    limpiar: async () => {
      try {
        const donde = { cliente_id: { in: clienteIds } };
        await prisma.unificacion_nss_secundarios.deleteMany({ where: { unificacion_nss_detalle: { correcciones_cliente: donde } } });
        await prisma.unificacion_nss_detalle.deleteMany({ where: { correcciones_cliente: donde } });
        await prisma.correcciones_cliente.deleteMany({ where: donde });
        const dx = { diagnostico_especializado: donde };
        await prisma.recuperacion_gestiones.deleteMany({ where: { analisis_recuperacion_semanas: dx } });
        await prisma.recuperacion_evidencias.deleteMany({ where: { analisis_recuperacion_semanas: dx } });
        await prisma.analisis_recuperacion_semanas.deleteMany({ where: dx });
        await prisma.retroactivo_evaluacion_conveniencia.deleteMany({ where: { analisis_modalidad40_retroactivo: dx } });
        await prisma.analisis_modalidad40_retroactivo.deleteMany({ where: dx });
        for (const tabla of ['diagnostico_objetivos', 'diagnostico_estrategias_recomendadas', 'diagnostico_inconsistencias_generales', 'diagnostico_objetivos_m10', 'diagnostico_objetivos_m40', 'diagnostico_documentos', 'modalidad10_criterios', 'modalidad40_criterios', 'escenario_pension', 'plan_accion']) {
          await (prisma as unknown as Record<string, { deleteMany: (a: object) => Promise<unknown> }>)[tabla].deleteMany({ where: dx });
        }
        await prisma.diagnostico_especializado.deleteMany({ where: donde });
        await prisma.documentos_clientes.deleteMany({ where: donde });
        await prisma.etapas_tramite_historial.deleteMany({ where: { etapas_tramite: donde } });
        await prisma.etapas_tramite.deleteMany({ where: donde });
        await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
        await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
        await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
        await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      } finally {
        await app.close();
      }
    },
  };
}
