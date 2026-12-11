import { INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtStrategy } from '../../../auth/strategies/jwt.strategy';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../roles/guards/roles.guard';
import { PrismaService } from '../../../database/prisma.service';
import { ContractDocumentsController } from './contract-documents.controller';
import { ContractDocumentsService } from './contract-documents.service';
const contract='11111111-1111-4111-8111-111111111111',document='22222222-2222-4222-8222-222222222222';
const key='33333333-3333-4333-8333-333333333333', secret='contract-documents-http-secret-32-characters';
const bytes=Buffer.from('%PDF-1.7 test %%EOF');
describe('contract documents HTTP (real routing/JWT/pipes, mocked persistence/storage)',()=>{
 let app:INestApplication,jwt:JwtService;
 const service={list:jest.fn(),upload:jest.fn(),download:jest.fn()};
 beforeAll(async()=>{
  const module=await Test.createTestingModule({
   imports:[PassportModule.register({defaultStrategy:'jwt'}),JwtModule.register({secret})],
   controllers:[ContractDocumentsController],providers:[JwtStrategy,JwtAuthGuard,RolesGuard,
    {provide:ConfigService,useValue:{getOrThrow:()=>secret}},
    {provide:PrismaService,useValue:{usuarios:{findUnique:async({where}:any)=>({id:where.id,activo:true,roles:{nombre:where.id}})}}},
    {provide:ContractDocumentsService,useValue:service}],
  }).compile();
  app=module.createNestApplication();app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
  await app.init();jwt=app.get(JwtService);
 });
 beforeEach(()=>{
  jest.clearAllMocks();service.list.mockResolvedValue([]);
  service.upload.mockResolvedValue({id:document,contrato_id:contract,solicitud_id:key});
  service.download.mockResolvedValue({bytes,name:'contrato prueba.pdf',mime:'application/pdf'});
 });
 afterAll(async()=>app.close());
 it.each(['administrador','administrador financiero','asesor'])('routes permitted document operations for %s',async role=>{
  const token=await jwt.signAsync({sub:role}),url=`/api/finanzas/contratos/${contract}/documentos`;
  await request(app.getHttpServer()).get(url).set('Authorization',`Bearer ${token}`).expect(200,[]);
  const uploaded=await request(app.getHttpServer()).post(url).set('Authorization',`Bearer ${token}`)
   .field('solicitud_id',key).attach('file',bytes,{filename:'contrato.pdf',contentType:'application/pdf'}).expect(201);
  expect(uploaded.body.contrato_id).toBe(contract);
  expect(service.upload).toHaveBeenCalledWith(contract,key,expect.objectContaining({buffer:bytes}),expect.objectContaining({roles:{nombre:role}}));
  const downloaded=await request(app.getHttpServer()).get(`${url}/${document}/archivo`).set('Authorization',`Bearer ${token}`).expect(200);
  expect(downloaded.body).toEqual(bytes);
  expect(downloaded.headers['content-type']).toBe('application/pdf');
  expect(downloaded.headers['content-length']).toBe(String(bytes.length));
  expect(downloaded.headers['content-disposition']).toContain('contrato%20prueba.pdf');
  expect(downloaded.headers['cache-control']).toBe('private, no-store');
 });
 it('rejects unauthenticated/invalid UUID requests and returns a real not found status',async()=>{
  const url=`/api/finanzas/contratos/${contract}/documentos`,token=await jwt.signAsync({sub:'administrador'});
  await request(app.getHttpServer()).get(url).expect(401);
  await request(app.getHttpServer()).get('/api/finanzas/contratos/invalid/documentos').set('Authorization',`Bearer ${token}`).expect(400);
  await request(app.getHttpServer()).get(`${url}/invalid/archivo`).set('Authorization',`Bearer ${token}`).expect(400);
  expect(service.download).not.toHaveBeenCalled();
  service.download.mockRejectedValueOnce(new NotFoundException('El archivo no está disponible'));
  await request(app.getHttpServer()).get(`${url}/${document}/archivo`).set('Authorization',`Bearer ${token}`).expect(404);
 });
});
