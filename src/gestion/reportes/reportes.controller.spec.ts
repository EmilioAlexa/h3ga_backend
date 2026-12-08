import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import { PrismaService } from '../../database/prisma.service';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { ReportesController } from './reportes.controller';
import { ReportesService } from './reportes.service';

const id = '11111111-1111-4111-8111-111111111111';
const secret = 'reportes-test-secret';
// La ruta propia es /api/gestion/reportes; /api/ruta/reportes es el alias para el frontend de Isaac (mismo servicio).
describe.each(['/api/gestion/reportes', '/api/ruta/reportes'])('GET %s', (ruta) => {
  let app: INestApplication;
  let jwt: JwtService;
  const reportes = { generar: jest.fn().mockResolvedValue({ periodo: 'mensual' }) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret })], controllers: [ReportesController],
      providers: [JwtStrategy, RolesGuard,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: PrismaService, useValue: { usuarios: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ id, activo: true, roles: { nombre: where.id } })) } } },
        { provide: ReportesService, useValue: reportes }],
    }).compile();
    app = module.createNestApplication(); app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    jwt = module.get(JwtService); await app.init();
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => app.close());
  const token = (role: string) => jwt.sign({ sub: role });
  const get = (url: string, role = 'asesor') => request(app.getHttpServer()).get(url).auth(token(role), { type: 'bearer' });

  it('requiere JWT', async () => { await request(app.getHttpServer()).get(`${ruta}?periodo=mensual`).expect(401); });
  it.each(['asesor', 'administrador'])('admite %s y entrega periodo y fecha al servicio', async (role) => {
    await get(`${ruta}?periodo=trimestral&fecha=2026-11-15`, role).expect(200);
    expect(reportes.generar).toHaveBeenCalledWith(expect.objectContaining({ roles: { nombre: role } }), { periodo: 'trimestral', fecha: '2026-11-15' });
  });
  it.each(['auxiliar administrativo', 'administrador financiero', 'desconocido'])('rechaza %s con 403 antes de llegar al servicio', async (role) => {
    await get(`${ruta}?periodo=mensual`, role).expect(403);
    expect(reportes.generar).not.toHaveBeenCalled();
  });
  it.each([['sin periodo', ''], ['periodo inválido', '?periodo=anual'], ['fecha con formato inválido', '?periodo=mensual&fecha=15-11-2026'], ['parámetro desconocido', '?periodo=mensual&limite=5'], ['parámetro desconocido solo', '?foo=1&periodo=semanal']])('400: %s', async (_caso, consulta) => {
    await get(`${ruta}${consulta}`).expect(400);
    expect(reportes.generar).not.toHaveBeenCalled();
  });
  it('la fecha es opcional', async () => {
    await get(`${ruta}?periodo=semanal`).expect(200);
    expect(reportes.generar).toHaveBeenCalledWith(expect.anything(), { periodo: 'semanal' });
  });
});
