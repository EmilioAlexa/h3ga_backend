import { ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../../roles/guards/roles.guard';
import { Prisma } from '../../../generated/prisma/client';
import { F0PdfController } from '../f0-pdf.controller';
import { F0PdfService } from './f0-pdf.service';

// Dibujar el PDF carga las fuentes y el logo: con toda la suite en paralelo puede pasar de los 5 s por omisión.
jest.setTimeout(30_000);

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

function montar(opciones: { acceso?: { id: string; pausado: boolean } | null } = {}) {
  const acceso = opciones.acceso === undefined ? { id: CLIENTE, pausado: false } : opciones.acceso;
  const fila = {
    id: CLIENTE,
    nombre: 'Ana',
    apellido_paterno: 'López',
    apellido_materno: null,
    fecha_ingreso: new Date('2026-11-01'),
    fecha_nacimiento: new Date('1970-05-17'),
    semanas_imss_reconocidas: null,
    ley_probable: { nombre: 'Ley 73' },
    afore: { nombre: 'Azteca' },
    usuarios: { nombre: 'Asesor', apellido_paterno: 'Uno' },
    historial_laboral: { semanas_issste: 120, salario_promedio: new Prisma.Decimal('15234.50'), ultimo_patron: 'Patrón', vigencia_derechos: 'si' },
    cliente_objetivos_especificos: [{ objetivo_id: 1 }],
    documentos_clientes: [{ estatus: null, numero_referencia: null, tipo_documento: { nombre: 'CURP actualizada' } }],
    correcciones_cliente: [{ observaciones: 'Obs', tiempo_promedio: '2 meses', tipo_correccion: { nombre: 'Corrección de CURP' } }],
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso), findUnique: jest.fn().mockResolvedValue(fila) },
    objetivo_especifico_inicial: { findMany: jest.fn().mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ id: i + 1, nombre: `Objetivo ${i + 1}` }))) },
  };
  return { prisma, service: new F0PdfService(prisma as never) };
}

describe('F0PdfService (acceso y lecturas)', () => {
  it.each(['administrador financiero', 'supervisor', 'cualquier otro'])('el rol "%s" recibe 403 y no toca la base', async (rol) => {
    const { service, prisma } = montar();
    await expect(service.generarParaUsuario(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    expect(prisma.clientes.findUnique).not.toHaveBeenCalled();
  });

  it('un usuario sin rol recibe 403', async () => {
    await expect(montar().service.generarParaUsuario(usuario(), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('el acceso depende del rol: asesor sus clientes, auxiliar con autorización activa, administrador todos', async () => {
    const casos: Array<[string, unknown]> = [
      ['asesor', { id: CLIENTE, asesor_id: ID }],
      ['auxiliar administrativo', { id: CLIENTE, cliente_auxiliares: { some: { auxiliar_id: ID, activo: true } } }],
      ['administrador', { id: CLIENTE }],
    ];
    for (const [rol, where] of casos) {
      const { service, prisma } = montar();
      await service.generarParaUsuario(usuario(rol), CLIENTE);
      expect(prisma.clientes.findFirst.mock.calls[0][0].where).toEqual(where);
    }
  });

  it('un cliente ajeno, inexistente o con un id que no es UUID da 404 sin generar el PDF', async () => {
    const ajeno = montar({ acceso: null });
    await expect(ajeno.service.generarParaUsuario(usuario('asesor'), CLIENTE)).rejects.toBeInstanceOf(NotFoundException);
    const mal = montar();
    await expect(mal.service.generarParaUsuario(usuario('asesor'), 'no-es-uuid')).rejects.toBeInstanceOf(NotFoundException);
    expect(ajeno.prisma.clientes.findUnique).not.toHaveBeenCalled();
    expect(mal.prisma.clientes.findUnique).not.toHaveBeenCalled();
  });

  it('genera un PDF (%PDF-) con un cliente de datos parciales, decimales y estatus nulo', async () => {
    const { service } = montar();
    const pdf = await service.generarParaUsuario(usuario('asesor'), CLIENTE);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('una lectura que no encuentra el cliente responde 404', async () => {
    const { service, prisma } = montar();
    prisma.clientes.findUnique.mockResolvedValue(null);
    await expect(service.generar(CLIENTE)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('F0PdfController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const contexto = (rol: string): ExecutionContext =>
    ({
      getHandler: () => F0PdfController.prototype.descargarF0,
      getClass: () => F0PdfController,
      switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }),
    }) as unknown as ExecutionContext;

  it('declara los tres roles con acceso', () => {
    expect(Reflect.getMetadata(ROLES_KEY, F0PdfController)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
  });

  it('el guard deja pasar a asesor, auxiliar y administrador y rechaza al administrador financiero', () => {
    for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) expect(guard.canActivate(contexto(rol))).toBe(true);
    expect(() => guard.canActivate(contexto('administrador financiero'))).toThrow(ForbiddenException);
  });
});
