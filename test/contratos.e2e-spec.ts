import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { setupSwagger } from '../src/config/swagger.config';
import { PrismaService } from '../src/database/prisma.service';

const ids = {
  admin: '75f88a9b-5680-4330-9fc8-474d6092ec1d',
  financial: '3918f25e-20d2-4ef8-8a2a-a3263991196c',
  advisor: '0ffac71e-e568-450c-8578-d4656a520047',
  otherAdvisor: 'db0cbb62-a8ef-4587-8c28-1f3aaf63b20a',
  customer: 'e96a633b-2a1e-43c4-a870-ea67de1fb4cd',
  newCustomer: 'dc65ab54-0e7a-4ad8-82df-2e42077449dc',
  foreignCustomer: '4dbb51d1-18c4-4eb9-a673-62ab38a64543',
  debtor: '00b6360b-ee3f-45ab-992a-0710755bef77',
  contract: 'caf2c963-4531-4998-80d8-655cb904d192',
  otherContract: '58f338c7-e50a-417f-8681-44c74f3a215b',
};

describe('Contratos API (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let contracts: Record<string, any>[];
  let prisma: Record<string, any>;

  const userRecords = new Map([
    [
      ids.admin,
      { id: ids.admin, activo: true, roles: { nombre: 'administrador' } },
    ],
    [
      ids.financial,
      {
        id: ids.financial,
        activo: true,
        roles: { nombre: 'administrador financiero' },
      },
    ],
    [
      ids.advisor,
      { id: ids.advisor, activo: true, roles: { nombre: 'asesor' } },
    ],
    [
      ids.otherAdvisor,
      { id: ids.otherAdvisor, activo: true, roles: { nombre: 'asesor' } },
    ],
  ]);

  const contractRecord = (data: Record<string, any>, id: string) => ({
    id,
    ...data,
    creado_en: new Date('2026-11-09T12:00:00.000Z'),
    clientes: {
      id: data.cliente_id,
      nombre: 'Cliente',
      apellido_paterno: 'Prueba',
      apellido_materno: null,
    },
    servicios: { id: 1, nombre: 'Servicio prueba' },
    usuarios: {
      id: data.asesor_id,
      nombre: 'Asesor',
      apellido_paterno: 'Prueba',
      apellido_materno: null,
    },
    estados_contratos: data.estado_contrato_id === 109
      ? { id: 109, nombre: 'Finalizado', orden: 2 }
      : { id: 108, nombre: 'Activo', orden: 1 },
  });

  async function tokenFor(userId: string) {
    return jwt.signAsync({ sub: userId });
  }

  beforeEach(async () => {
    contracts = [
      contractRecord(
        {
          cliente_id: ids.customer,
          servicio_id: 1,
          asesor_id: ids.advisor,
          folio: 'E2E-OWN',
          fecha_contrato: new Date('2026-11-09T00:00:00.000Z'),
          estado_contrato_id: 108,
          cantidad_pagos: null,
          observaciones: null,
        },
        ids.contract,
      ),
      contractRecord(
        {
          cliente_id: ids.foreignCustomer,
          servicio_id: 1,
          asesor_id: ids.otherAdvisor,
          folio: 'E2E-OTHER',
          fecha_contrato: new Date('2026-11-09T00:00:00.000Z'),
          estado_contrato_id: 108,
          cantidad_pagos: null,
          observaciones: null,
        },
        ids.otherContract,
      ),
      contractRecord({
        cliente_id: ids.debtor,
        servicio_id: 1,
        asesor_id: ids.advisor,
        folio: 'E2E-CERRADO',
        fecha_contrato: new Date('2026-11-09T00:00:00.000Z'),
        estado_contrato_id: 109,
      }, 'cfce206f-fe9e-482f-aa46-4bb4b8bd7645'),
    ];

    const transaction = {
      $queryRaw: jest.fn(async (query: { strings: string[]; values: string[] }) => {
        const sql = query.strings.join('');
        if (sql.includes('FOR UPDATE')) {
          const id = query.values[0];
          return [ids.customer, ids.newCustomer, ids.debtor].includes(id)
            ? [{ id, pausado: false, asesor_id: ids.advisor }]
            : [];
        }
        if (sql.includes('clock_timestamp')) return [{ instante: new Date('2026-11-09T12:00:00Z'), anio: 2026 }];
        if (sql.includes('INSERT INTO')) return [{ ultimo: 1n }];
        return [];
      }),
      $executeRaw: jest.fn(async (parts: TemplateStringsArray, ...values: unknown[]) => {
        const id = values.at(-1);
        return parts.join('').includes('UPDATE public.contratos') &&
          contracts.some(contract => contract.id === id) ? 1 : 0;
      }),
      pagos_programados: {
        findMany: jest.fn(async ({ where }: any) => where.contratos.cliente_id === ids.debtor
          ? [{
            monto_esperado: '100.00',
            fecha_vencimiento: new Date('2026-11-10T00:00:00Z'),
            estados_pago_programado: { nombre: 'Pendiente' },
            pagos: [],
          }]
          : []),
      },
      pagos: { findMany: jest.fn(async () => []) },
      servicios: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === 1 && where.activo ? { id: 1, codigo_folio: 'APD' } : null,
        ),
      },
      estados_contratos: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.nombre === 'Activo' ? { id: 108, nombre: 'Activo' } : null,
        ),
      },
      usuarios: {
        findUnique: jest.fn(
          async ({ where }: any) => userRecords.get(where.id) ?? null,
        ),
      },
      contratos: {
        findMany: jest.fn(async ({ where }: any) =>
          contracts.filter(contract => contract.cliente_id === where.cliente_id),
        ),
        create: jest.fn(async ({ data }: any) => {
          const created = contractRecord(
            data,
            '43cc15f3-2d6e-4dca-8934-240b8a3018f4',
          );
          contracts.push(created);
          return created;
        }),
      },
    };
    prisma = {
      $queryRaw: jest.fn(async (parts: TemplateStringsArray | { strings: string[] }) => {
        const sql = ('strings' in parts ? parts.strings : parts).join('');
        if (sql.includes('ck_contratos_monto_total_pactado_no_negativo')) return [{ ready: true }];
        if (sql.includes('public.documentos_contrato')) return [{ documentos: false }];
        if (sql.includes('SELECT id,monto_total_pactado')) return [];
        throw new Error('Consulta de prueba no modelada');
      }),
      usuarios: {
        findUnique: jest.fn(
          async ({ where }: any) => userRecords.get(where.id) ?? null,
        ),
      },
      $transaction: jest.fn(async (callback: (tx: any) => unknown) =>
        callback(transaction),
      ),
      contratos: {
        findMany: jest.fn(async ({ where, skip, take }: any) =>
          contracts
            .filter((record) =>
              Object.entries(where).every(
                ([key, value]) => record[key] === value,
              ),
            )
            .slice(skip, skip + take),
        ),
        count: jest.fn(
          async ({ where }: any) =>
            contracts.filter((record) =>
              Object.entries(where).every(
                ([key, value]) => record[key] === value,
              ),
            ).length,
        ),
        findFirst: jest.fn(
          async ({ where }: any) =>
            contracts.find((record) =>
              Object.entries(where).every(
                ([key, value]) => record[key] === value,
              ),
            ) ?? null,
        ),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const record = contracts.find((item) =>
            Object.entries(where).every(([key, value]) => item[key] === value),
          );
          if (!record) return { count: 0 };
          Object.assign(record, data);
          return { count: 1 };
        }),
      },
    };

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    setupSwagger(app);
    await app.init();
    jwt = app.get(JwtService);
  });

  afterEach(async () => app.close());

  it('assigns advisor-created contracts to the authenticated user', async () => {
    const token = await tokenFor(ids.advisor);
    const response = await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cliente_id: ids.newCustomer,
        servicio_id: 1,
        fecha_contrato: '2026-11-09',
      })
      .expect(201);

    expect(response.body.asesor_id).toBe(ids.advisor);
    expect(response.body.estados_contratos.nombre).toBe('Activo');
    expect(response.body.estado_contrato_id).toBe(108);
    expect(response.body.folio).toBe('2026000001');
  });

  it.each([ids.admin, ids.financial])('lets administrator %s select an advisor and requires that assignment', async (adminId) => {
    const token = await tokenFor(adminId);
    const response = await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cliente_id: ids.newCustomer,
        servicio_id: 1,
        asesor_id: ids.otherAdvisor,
        fecha_contrato: '2026-11-09',
      })
      .expect(201);
    expect(response.body.asesor_id).toBe(ids.otherAdvisor);
    expect(response.body.estados_contratos.nombre).toBe('Activo');
    expect(response.body.folio).toBe('2026000001');

    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cliente_id: ids.newCustomer,
        servicio_id: 1,
        fecha_contrato: '2026-11-09',
      })
      .expect(400);
  });

  it.each([
    [ids.customer, 'CLIENTE_CON_CONTRATO_ACTIVO'],
    [ids.debtor, 'CONTRATO_ANTERIOR_CON_PENDIENTES'],
  ])('rechaza altas con conflictos pendientes del cliente %s', async (cliente_id, codigo) => {
    const token = await tokenFor(ids.advisor);
    const response = await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({ cliente_id, servicio_id: 1, fecha_contrato: '2026-11-09' })
      .expect(409);
    expect(response.body.codigo).toBe(codigo);
    expect(contracts).toHaveLength(3);
  });

  it.each([{ estado_contrato_id: 108 }, { folio: 'MANUAL' }])(
    'rechaza atributos reservados al servidor %j',
    async (extra) => {
      const token = await tokenFor(ids.advisor);
      await request(app.getHttpServer())
        .post('/api/finanzas/contratos')
        .set('Authorization', `Bearer ${token}`)
        .send({ cliente_id: ids.newCustomer, servicio_id: 1, fecha_contrato: '2026-11-09', ...extra })
        .expect(400);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('oculta el cliente ajeno en el alta del asesor', async () => {
    const token = await tokenFor(ids.otherAdvisor);
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({ cliente_id: ids.newCustomer, servicio_id: 1, fecha_contrato: '2026-11-09' })
      .expect(404);
    expect(contracts).toHaveLength(3);
  });

  it('rejects advisor impersonation and hides foreign contracts from GET and PATCH', async () => {
    const token = await tokenFor(ids.advisor);
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cliente_id: ids.newCustomer,
        servicio_id: 1,
        asesor_id: ids.otherAdvisor,
        fecha_contrato: '2026-11-09',
      })
      .expect(400);

    await request(app.getHttpServer())
      .get(`/api/finanzas/contratos/${ids.otherContract}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/api/finanzas/contratos/${ids.otherContract}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ observaciones: 'No permitido' })
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/api/finanzas/contratos/${ids.contract}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ observaciones: 'Actualización propia' })
      .expect(200);
  });
});
