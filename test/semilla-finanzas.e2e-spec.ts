import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { ContadorFolio, exigirBaseDePruebas, instantaneaContadores, restaurarContadores } from './guarda-base-pruebas';

// Requiere una base migrada con la semilla de Finanzas (migración 20261216120000). Los datos de la prueba son sintéticos
// (administrador, asesor, cliente y contrato) y se borran al terminar; los catálogos sembrados no se tocan.
const prefijo = `SEMILLA-${randomUUID().replaceAll('-', '').slice(0, 10)}`;

describe('Semilla de Finanzas con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let adminId: string;
  let asesorId: string;
  const clienteIds: string[] = [];
  const contratoIds: string[] = [];
  const usuarioIds: string[] = [];
  let contadoresAntes: ContadorFolio[] | undefined;
  const server = () => app.getHttpServer();
  const token = (id: string) => jwt.signAsync({ sub: id });

  async function usuario(rol: string, etiqueta: string) {
    const r = await prisma.roles.findUniqueOrThrow({ where: { nombre: rol } });
    const u = await prisma.usuarios.create({
      data: {
        rol_id: r.id,
        nombre: 'Prueba',
        apellido_paterno: etiqueta,
        correo_electronico: `${prefijo}.${etiqueta}@example.test`.toLowerCase(),
        activo: true,
      },
    });
    usuarioIds.push(u.id);
    return u.id;
  }

  beforeAll(async () => {
    exigirBaseDePruebas();
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 60_000, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    contadoresAntes = await instantaneaContadores(prisma);
    jwt = app.get(JwtService);
    adminId = await usuario('administrador', 'admin');
    asesorId = await usuario('asesor', 'asesor');
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma && contratoIds.length) {
        await prisma.contratos.deleteMany({ where: { id: { in: contratoIds } } });
      }
      if (prisma && contadoresAntes) await restaurarContadores(prisma, contadoresAntes);
      if (prisma && clienteIds.length) await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      if (prisma && usuarioIds.length) await prisma.usuarios.deleteMany({ where: { id: { in: usuarioIds } } });
    } finally {
      if (app) await app.close();
    }
  }, 30_000);

  async function nombres(catalogo: string) {
    const r = await request(server()).get(`/api/finanzas/catalogos/${catalogo}?limit=100`)
      .set('Authorization', `Bearer ${await token(adminId)}`).expect(200);
    return r.body.data as Array<Record<string, any>>;
  }

  it('los endpoints de catálogos devuelven las opciones sembradas', async () => {
    const servicios = (await nombres('servicios')).map((s) => s.nombre);
    expect(servicios).toEqual(expect.arrayContaining(['APD', 'Modalidad 10', 'Modalidad 40', 'M40 Retroactiva']));
    const estados = await nombres('estados-contrato');
    expect(estados).toEqual(expect.arrayContaining([
      expect.objectContaining({ nombre: 'Activo', orden: 3 }),
      expect.objectContaining({ nombre: 'Finalizado', orden: 4 }),
      expect.objectContaining({ nombre: 'Cancelado', orden: 5 }),
    ]));
    expect((await nombres('formas-pago')).map((f) => f.nombre)).toEqual(
      expect.arrayContaining(['Transferencia bancaria', 'Efectivo', 'Depósito bancario']),
    );
    expect((await nombres('tipos-cobro')).map((t) => t.nombre)).toEqual(
      expect.arrayContaining(['Abono', 'Mensualidad', 'Pago único', 'Penalización']),
    );
    expect((await nombres('estados-prenomina')).map((e) => e.nombre)).toEqual(
      expect.arrayContaining(['En preparación', 'Generada', 'Cancelada']),
    );
  });

  it('crea un cliente y un contrato APD en estado Activo con tipo de venta sembrado', async () => {
    const adminToken = await token(adminId);
    const cliente = await request(server()).post('/api/clientes')
      .set('Authorization', `Bearer ${await token(asesorId)}`)
      .send({ nombre: 'Prueba', apellido_paterno: prefijo }).expect(201);
    clienteIds.push(cliente.body.id);
    const apd = await prisma.servicios.findUniqueOrThrow({ where: { codigo_folio: 'APD' } });
    const venta = await prisma.tipos_venta.findUniqueOrThrow({ where: { nombre: 'Cambaceo' } });
    const contrato = await request(server()).post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cliente_id: cliente.body.id,
        servicio_id: apd.id,
        asesor_id: asesorId,
        fecha_contrato: '2026-12-16',
        tipo_venta_id: venta.id,
      }).expect(201);
    contratoIds.push(contrato.body.id);
    const guardado = await prisma.contratos.findUniqueOrThrow({
      where: { id: contrato.body.id },
      include: { estados_contratos: true },
    });
    expect(guardado.estados_contratos.nombre).toBe('Activo');
    expect(guardado.servicio_id).toBe(apd.id);
  });
});
