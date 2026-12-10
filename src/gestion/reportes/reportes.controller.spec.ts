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
import { ReportePdfService } from './pdf/reporte-pdf.service';
import { ReportesService } from './reportes.service';

const id = '11111111-1111-4111-8111-111111111111';
const secret = 'reportes-test-secret';
// La ruta propia es /api/gestion/reportes; /api/ruta/reportes es el alias para el frontend de Isaac (mismo servicio).
describe.each(['/api/gestion/reportes', '/api/ruta/reportes'])('GET %s', (ruta) => {
  let app: INestApplication;
  let jwt: JwtService;
  const reportes = { generar: jest.fn().mockResolvedValue({ periodo: 'mensual', desde: '2026-11-01' }) };
  const pdf = { generar: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.3 prueba')) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret })], controllers: [ReportesController],
      providers: [JwtStrategy, RolesGuard,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: PrismaService, useValue: { usuarios: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ id, activo: true, roles: { nombre: where.id } })) } } },
        { provide: ReportesService, useValue: reportes }, { provide: ReportePdfService, useValue: pdf }],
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

// El PDF se sirve en /pdf de las dos rutas con los mismos roles y la misma validación que el JSON.
describe.each(['/api/gestion/reportes/pdf', '/api/ruta/reportes/pdf'])('GET %s', (ruta) => {
  let app: INestApplication;
  let jwt: JwtService;
  const reportes = { generar: jest.fn() };
  const pdf = { generar: jest.fn() };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret })], controllers: [ReportesController],
      providers: [JwtStrategy, RolesGuard,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: PrismaService, useValue: { usuarios: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ id, activo: true, roles: { nombre: where.id } })) } } },
        { provide: ReportesService, useValue: reportes }, { provide: ReportePdfService, useValue: pdf }],
    }).compile();
    app = module.createNestApplication(); app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    jwt = module.get(JwtService); await app.init();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    reportes.generar.mockResolvedValue({ periodo: 'trimestral', desde: '2026-10-01' });
    pdf.generar.mockResolvedValue(Buffer.from('%PDF-1.3 prueba'));
  });
  afterAll(async () => app.close());
  const get = (url: string, role = 'asesor') => request(app.getHttpServer()).get(url).auth(jwt.sign({ sub: role }), { type: 'bearer' });

  it('requiere JWT', async () => { await request(app.getHttpServer()).get(`${ruta}?periodo=mensual`).expect(401); });
  it.each(['asesor', 'administrador'])('%s recibe el PDF con su nombre de archivo y se genera del mismo reporte que el JSON', async (role) => {
    const res = await get(`${ruta}?periodo=trimestral&fecha=2026-11-15`, role).expect(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toBe('attachment; filename="Reporte-operativo-trimestral-2026-10-01.pdf"');
    expect(res.headers['content-length']).toBe(String(Buffer.from('%PDF-1.3 prueba').length));
    expect(res.body.toString('latin1')).toBe('%PDF-1.3 prueba');
    expect(reportes.generar).toHaveBeenCalledWith(expect.objectContaining({ roles: { nombre: role } }), { periodo: 'trimestral', fecha: '2026-11-15' });
    expect(pdf.generar).toHaveBeenCalledWith({ periodo: 'trimestral', desde: '2026-10-01' });
  });
  it.each(['auxiliar administrativo', 'administrador financiero', 'desconocido'])('rechaza %s con 403 sin generar nada', async (role) => {
    await get(`${ruta}?periodo=mensual`, role).expect(403);
    expect(reportes.generar).not.toHaveBeenCalled();
    expect(pdf.generar).not.toHaveBeenCalled();
  });
  it.each([['sin periodo', ''], ['periodo inválido', '?periodo=anual'], ['fecha con formato inválido', '?periodo=mensual&fecha=15-11-2026'], ['parámetro desconocido', '?periodo=mensual&limite=5']])('400: %s', async (_caso, consulta) => {
    await get(`${ruta}${consulta}`).expect(400);
    expect(pdf.generar).not.toHaveBeenCalled();
  });
  it('si el reporte falla (fecha inexistente) no se genera el PDF', async () => {
    reportes.generar.mockRejectedValue(new Error('x'));
    await get(`${ruta}?periodo=mensual&fecha=2026-02-30`).expect(500);
    expect(pdf.generar).not.toHaveBeenCalled();
  });
});
