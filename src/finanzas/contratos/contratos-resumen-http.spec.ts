import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import { PrismaService } from '../../database/prisma.service';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { ContratosController } from './contratos.controller';
import { ContratosService } from './contratos.service';

const id = '0ffac71e-e568-450c-8578-d4656a520047';
const other = 'db0cbb62-a8ef-4587-8c28-1f3aaf63b20a';
const secret = 'contract-summary-test-secret-of-at-least-32-chars';
const users = [
  { id, activo: true, roles: { nombre: 'asesor' } },
  { id: other, activo: true, roles: { nombre: 'administrador' } },
  {
    id: 'financial',
    activo: true,
    roles: { nombre: 'administrador financiero' },
  },
  { id: 'denied', activo: true, roles: { nombre: 'auxiliar administrativo' } },
];
const obligation = (monto_esperado: string) => ({
  monto_esperado,
  estados_pago_programado: { nombre: 'Pendiente' },
  pagos: [],
});
const contracts = [
  ...['Activo', 'Finalizado', 'Cancelado', 'Borrador'].map((state, i) => ({
    id: `own-${i}`,
    asesor_id: id,
    pagos_programados: [obligation(state === 'Activo' ? '90.01' : '500.00')],
    fecha_contrato: new Date('2026-01-15'),
    estados_contratos: { nombre: state },
    servicios: { codigo_folio: 'M10' },
    seguimiento_m10: { periodo_contrato: '12 meses' },
    seguimiento_m40: null,
  })),
  {
    id: 'foreign',
    asesor_id: other,
    pagos_programados: [obligation('10.02')],
    fecha_contrato: new Date('2026-01-15'),
    estados_contratos: { nombre: 'Activo' },
    servicios: { codigo_folio: 'APD' },
    seguimiento_m10: null,
    seguimiento_m40: null,
  },
];

describe('Optional contract summary HTTP and JWT scope', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let prisma: any;
  beforeAll(async () => {
    const visible = (where: any) =>
      contracts.filter(
        (c) =>
          (!where.asesor_id || c.asesor_id === where.asesor_id) &&
          (!where.estados_contratos ||
            c.estados_contratos.nombre === where.estados_contratos.nombre),
      );
    prisma = {
      $queryRaw: jest.fn(async () => [{ready:false}]),
      usuarios: {
        findUnique: jest.fn(async ({ where }: any) =>
          users.find((u) => u.id === where.id),
        ),
      },
      contratos: {
        findMany: jest.fn(async ({ where, skip, take }: any) => {
          const rows = visible(where);
          return take === undefined ? rows : rows.slice(skip, skip + take);
        }),
        count: jest.fn(async ({ where }: any) => visible(where).length),
      },
    };
    const module = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret }),
      ],
      controllers: [ContratosController],
      providers: [
        ContratosService,
        JwtAuthGuard,
        JwtStrategy,
        RolesGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    jwt = app.get(JwtService);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => jest.clearAllMocks());
  const get = async (user: string, query = '') =>
    request(app.getHttpServer())
      .get('/api/finanzas/contratos' + query)
      .set('Authorization', 'Bearer ' + (await jwt.signAsync({ sub: user })));
  it('keeps old response and query costs when the optional flag is absent or false', async () => {
    for (const query of ['', '?incluir_resumen=false']) {
      jest.clearAllMocks();
      const result = await get(id, query);
      expect(result.status).toBe(200);
      expect(result.body).not.toHaveProperty('resumen');
      expect(result.body.pagination.total).toBe(4);
      expect(prisma.contratos.findMany).toHaveBeenCalledTimes(1);
    }
  });
  it.each([other, 'financial'])(
    'administrative user %s receives complete portfolio summary independent of page',
    async (user) => {
      const result = await get(user, '?page=2&limit=1&incluir_resumen=true');
      expect(result.status).toBe(200);
      expect(result.body.data).toHaveLength(1);
      expect(result.body.pagination.total).toBe(5);
      expect(result.body.resumen.contratos_activos_evaluados).toBe(2);
      expect(result.body.resumen.por_finalizar).toMatchObject({
        contratos_evaluables: 1,
        no_aplica: 1,
        completo: true,
      });
      expect(result.body.resumen.valor_contratado).toMatchObject({
        contratos_sin_importe_pactado: 2,
        completo: false,
      });
      expect(result.body.resumen.saldo_por_cobrar_programado).toMatchObject({
        total_calculado: '100.03', obligaciones_programadas: 2, completo: true,
      });
      const aggregate = prisma.contratos.findMany.mock.calls.find(
        ([args]: any) => args.take === undefined,
      )[0];
      expect(aggregate.where).toEqual({
        estados_contratos: { nombre: 'Activo' },
      });
      expect(aggregate.select).not.toHaveProperty('pagos');
      expect(prisma.contratos.findMany).toHaveBeenCalledTimes(2);
    },
  );
  it('advisor cannot change the summary scope with a forged advisor filter', async () => {
    const result = await get(id, `?incluir_resumen=true&asesor_id=${other}`);
    expect(result.status).toBe(200);
    expect(result.body.resumen.contratos_activos_evaluados).toBe(1);
    expect(result.body.resumen.por_finalizar.no_aplica).toBe(0);
    expect(result.body.resumen.saldo_por_cobrar_programado).toMatchObject({
      total_calculado: '90.01', obligaciones_programadas: 1, completo: true,
    });
    const aggregate = prisma.contratos.findMany.mock.calls.find(
      ([args]: any) => args.take === undefined,
    )[0];
    expect(aggregate.where).toEqual({
      asesor_id: id,
      estados_contratos: { nombre: 'Activo' },
    });
  });
  it('rejects malformed summary flags and unauthorized requests', async () => {
    expect((await get(id, '?incluir_resumen=anything')).status).toBe(400);
    expect((await get('denied', '?incluir_resumen=true')).status).toBe(403);
    expect(
      (
        await request(app.getHttpServer()).get(
          '/api/finanzas/contratos?incluir_resumen=true',
        )
      ).status,
    ).toBe(401);
    expect(prisma.contratos.findMany).not.toHaveBeenCalled();
  });
});
