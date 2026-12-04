import { ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { GuardarHistorialLaboralDto } from './dto/historial-laboral.dto';
import { GuardarInformacionIsssteDto } from './dto/informacion-issste.dto';
import { HistorialLaboralController } from './historial-laboral.controller';
import { HistorialLaboralService } from './historial-laboral.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const HISTORIAL = '55555555-5555-4555-8555-555555555555';
const OTRO_ID = '66666666-6666-4666-8666-666666666666';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

const cuerpoHistorial = { semanas_issste: 520, salario_promedio: 18500.5, ultimo_patron: 'Patrón', vigencia_derechos: 'si' as never };
const cuerpoIssste = { nss_issste: '12345678901', regimen_pensionario: 'Décimo transitorio' };

function montar(opciones: { cliente?: { id: string; pausado: boolean } | null; historial?: { id: string } | null } = {}) {
  const cliente = opciones.cliente === undefined ? { id: CLIENTE, pausado: false } : opciones.cliente;
  const historial = opciones.historial === undefined ? { id: HISTORIAL } : opciones.historial;
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(cliente) },
    historial_laboral: {
      findUnique: jest.fn().mockResolvedValue(historial && { cliente_id: CLIENTE, salario_promedio: null, activo: true, ...historial }),
      upsert: jest.fn().mockImplementation(({ create }) =>
        Promise.resolve({ id: HISTORIAL, ...create, salario_promedio: new Prisma.Decimal(create.salario_promedio) }),
      ),
    },
    informacion_issste: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockImplementation(({ create }) =>
        Promise.resolve({ ...create, anios_laborados: create.anios_laborados === null ? null : new Prisma.Decimal(create.anios_laborados) }),
      ),
    },
  };
  return { prisma, service: new HistorialLaboralService(prisma as never) };
}

describe('HistorialLaboralService', () => {
  describe('roles y acceso al cliente', () => {
    it.each(['administrador financiero', 'supervisor', 'cualquier otro'])('el rol "%s" recibe 403 y no toca la base', async (rol) => {
      const { service, prisma } = montar();
      await expect(service.obtenerHistorialLaboral(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.obtenerInformacionIssste(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.guardarHistorialLaboral(usuario(rol), CLIENTE, cuerpoHistorial)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.guardarInformacionIssste(usuario(rol), CLIENTE, cuerpoIssste)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
      expect(prisma.historial_laboral.upsert).not.toHaveBeenCalled();
    });

    it('el acceso depende del rol: asesor sus clientes, administrador todos', async () => {
      const casos: Array<[string, unknown]> = [
        ['asesor', { id: CLIENTE, asesor_id: ID }],
        ['administrador', { id: CLIENTE }],
      ];
      for (const [rol, where] of casos) {
        const { service, prisma } = montar();
        await service.obtenerHistorialLaboral(usuario(rol), CLIENTE);
        expect(prisma.clientes.findFirst.mock.calls[0][0].where).toEqual(where);
      }
    });

    it('un cliente ajeno, inexistente o con un id que no es UUID da 404', async () => {
      const ajeno = montar({ cliente: null });
      await expect(ajeno.service.obtenerHistorialLaboral(usuario('asesor'), CLIENTE)).rejects.toThrow('Cliente no encontrado.');
      const mal = montar();
      await expect(mal.service.obtenerHistorialLaboral(usuario('asesor'), 'no-es-uuid')).rejects.toBeInstanceOf(NotFoundException);
      expect(mal.prisma.clientes.findFirst).not.toHaveBeenCalled();
    });

    it('el administrador no escribe: PUT da 403 aunque el cliente exista', async () => {
      const { service, prisma } = montar();
      await expect(service.guardarHistorialLaboral(usuario('administrador'), CLIENTE, cuerpoHistorial)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.guardarInformacionIssste(usuario('administrador'), CLIENTE, cuerpoIssste)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.historial_laboral.upsert).not.toHaveBeenCalled();
      expect(prisma.informacion_issste.upsert).not.toHaveBeenCalled();
    });

    it('un cliente pausado se lee pero no se modifica (409)', async () => {
      const { service, prisma } = montar({ cliente: { id: CLIENTE, pausado: true } });
      prisma.historial_laboral.findUnique.mockResolvedValue({ id: HISTORIAL, cliente_id: CLIENTE, salario_promedio: null, activo: true });
      await expect(service.obtenerHistorialLaboral(usuario('asesor'), CLIENTE)).resolves.toBeDefined();
      await expect(service.guardarHistorialLaboral(usuario('asesor'), CLIENTE, cuerpoHistorial)).rejects.toBeInstanceOf(ConflictException);
      await expect(service.guardarInformacionIssste(usuario('asesor'), CLIENTE, cuerpoIssste)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.historial_laboral.upsert).not.toHaveBeenCalled();
      expect(prisma.informacion_issste.upsert).not.toHaveBeenCalled();
    });
  });

  describe('historial laboral', () => {
    it('sin historial responde null (200 vacío)', async () => {
      const { service } = montar({ historial: null });
      expect(await service.obtenerHistorialLaboral(usuario('asesor'), CLIENTE)).toBeNull();
    });

    it('expone salario_promedio como número', async () => {
      const { service, prisma } = montar();
      prisma.historial_laboral.findUnique.mockResolvedValue({ id: HISTORIAL, cliente_id: CLIENTE, salario_promedio: new Prisma.Decimal('18500.50'), activo: true });
      const r = await service.obtenerHistorialLaboral(usuario('asesor'), CLIENTE);
      expect(r?.salario_promedio).toBe(18500.5);
    });

    it('PUT es un upsert por cliente_id y activo vale true por omisión', async () => {
      const { service, prisma } = montar();
      const r = await service.guardarHistorialLaboral(usuario('asesor'), CLIENTE, cuerpoHistorial);
      const arg = prisma.historial_laboral.upsert.mock.calls[0][0];
      expect(arg.where).toEqual({ cliente_id: CLIENTE });
      expect(arg.create).toMatchObject({ cliente_id: CLIENTE, activo: true });
      expect(arg.update).not.toHaveProperty('cliente_id');
      expect(r.salario_promedio).toBe(18500.5);
    });

    it('respeta activo=false', async () => {
      const { service, prisma } = montar();
      await service.guardarHistorialLaboral(usuario('asesor'), CLIENTE, { ...cuerpoHistorial, activo: false });
      expect(prisma.historial_laboral.upsert.mock.calls[0][0].update.activo).toBe(false);
    });
  });

  describe('información ISSSTE', () => {
    it('sin historial o sin información responde null', async () => {
      const sin = montar({ historial: null });
      expect(await sin.service.obtenerInformacionIssste(usuario('asesor'), CLIENTE)).toBeNull();
      expect(sin.prisma.informacion_issste.findUnique).not.toHaveBeenCalled();
      expect(await montar().service.obtenerInformacionIssste(usuario('asesor'), CLIENTE)).toBeNull();
    });

    it('PUT sin historial laboral responde 409 con el mensaje de Isaac', async () => {
      const { service, prisma } = montar({ historial: null });
      await expect(service.guardarInformacionIssste(usuario('asesor'), CLIENTE, cuerpoIssste)).rejects.toThrow(
        'Primero registra el historial laboral del cliente.',
      );
      expect(prisma.informacion_issste.upsert).not.toHaveBeenCalled();
    });

    it('PUT es un upsert por historial_laboral_id; el id del cuerpo solo se usa al crear', async () => {
      const { service, prisma } = montar();
      await service.guardarInformacionIssste(usuario('asesor'), CLIENTE, { ...cuerpoIssste, id: OTRO_ID, anios_laborados: 18.5 });
      const arg = prisma.informacion_issste.upsert.mock.calls[0][0];
      expect(arg.where).toEqual({ historial_laboral_id: HISTORIAL });
      expect(arg.create).toMatchObject({ id: OTRO_ID, historial_laboral_id: HISTORIAL, activo: true });
      expect(arg.update).not.toHaveProperty('id');
      expect(arg.update).not.toHaveProperty('historial_laboral_id');
    });

    it('sin id en el cuerpo genera uno y anios_laborados ausente queda en null', async () => {
      const { service, prisma } = montar();
      const r = await service.guardarInformacionIssste(usuario('asesor'), CLIENTE, cuerpoIssste);
      const arg = prisma.informacion_issste.upsert.mock.calls[0][0];
      expect(arg.create.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(arg.update.anios_laborados).toBeNull();
      expect(r.anios_laborados).toBeNull();
    });

    it('un id que ya es de otra fila (P2002) responde 409, no 500', async () => {
      const { service, prisma } = montar();
      prisma.informacion_issste.upsert.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
      await expect(service.guardarInformacionIssste(usuario('asesor'), CLIENTE, { ...cuerpoIssste, id: OTRO_ID })).rejects.toThrow(
        'El id enviado ya pertenece a otra información ISSSTE.',
      );
    });

    it('otros errores de base se propagan', async () => {
      const { service, prisma } = montar();
      prisma.informacion_issste.upsert.mockRejectedValue(new Error('boom'));
      await expect(service.guardarInformacionIssste(usuario('asesor'), CLIENTE, cuerpoIssste)).rejects.toThrow('boom');
    });
  });
});

describe('DTOs de historial laboral e ISSSTE', () => {
  const validarHistorial = async (o: object) => validate(plainToInstance(GuardarHistorialLaboralDto, o));
  const validarIssste = async (o: object) => validate(plainToInstance(GuardarInformacionIsssteDto, o));
  const base = { semanas_issste: 520, salario_promedio: 18500.5, ultimo_patron: 'P', vigencia_derechos: 'si' };

  it('historial válido pasa; límites de INTEGER y NUMERIC(10,2) se rechazan', async () => {
    expect(await validarHistorial(base)).toHaveLength(0);
    expect(await validarHistorial({ ...base, semanas_issste: 2147483648 })).not.toHaveLength(0);
    expect(await validarHistorial({ ...base, semanas_issste: -1 })).not.toHaveLength(0);
    expect(await validarHistorial({ ...base, semanas_issste: 1.5 })).not.toHaveLength(0);
    expect(await validarHistorial({ ...base, salario_promedio: 100000000 })).not.toHaveLength(0);
    expect(await validarHistorial({ ...base, salario_promedio: 1.234 })).not.toHaveLength(0);
    expect(await validarHistorial({ ...base, salario_promedio: -1 })).not.toHaveLength(0);
    expect(await validarHistorial({ ...base, vigencia_derechos: 'otra' })).not.toHaveLength(0);
    expect(await validarHistorial({ ...base, ultimo_patron: undefined })).not.toHaveLength(0);
  });

  it('ISSSTE: nss obligatorio y ≤20, régimen obligatorio, años 0..999.99 con 2 decimales, id UUID', async () => {
    expect(await validarIssste(cuerpoIssste)).toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, anios_laborados: null })).toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, anios_laborados: 999.99 })).toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, nss_issste: '' })).not.toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, nss_issste: '1'.repeat(21) })).not.toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, regimen_pensionario: '' })).not.toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, anios_laborados: 1000 })).not.toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, anios_laborados: -0.01 })).not.toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, anios_laborados: 1.234 })).not.toHaveLength(0);
    expect(await validarIssste({ ...cuerpoIssste, id: 'no-uuid' })).not.toHaveLength(0);
  });
});

describe('HistorialLaboralController (metadatos de roles)', () => {
  const reflector = new Reflector();
  const rolesDe = (metodo: keyof HistorialLaboralController) =>
    reflector.getAllAndOverride<string[]>(ROLES_KEY, [HistorialLaboralController.prototype[metodo], HistorialLaboralController]);
  const guard = new RolesGuard(reflector);
  const contexto = (metodo: keyof HistorialLaboralController, rol: string) =>
    ({
      getHandler: () => HistorialLaboralController.prototype[metodo],
      getClass: () => HistorialLaboralController,
      switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }),
    }) as unknown as ExecutionContext;

  it('lecturas: asesor y administrador; escrituras: solo asesor', () => {
    expect(rolesDe('obtenerHistorialLaboral')).toEqual(['asesor', 'administrador']);
    expect(rolesDe('obtenerInformacionIssste')).toEqual(['asesor', 'administrador']);
    expect(rolesDe('guardarHistorialLaboral')).toEqual(['asesor']);
    expect(rolesDe('guardarInformacionIssste')).toEqual(['asesor']);
  });

  it('el guard deja pasar solo a los roles permitidos', () => {
    for (const m of ['obtenerHistorialLaboral', 'obtenerInformacionIssste'] as const) {
      expect(guard.canActivate(contexto(m, 'asesor'))).toBe(true);
      expect(guard.canActivate(contexto(m, 'administrador'))).toBe(true);
      expect(() => guard.canActivate(contexto(m, 'auxiliar administrativo'))).toThrow(ForbiddenException);
      expect(() => guard.canActivate(contexto(m, 'administrador financiero'))).toThrow(ForbiddenException);
    }
    for (const m of ['guardarHistorialLaboral', 'guardarInformacionIssste'] as const) {
      expect(guard.canActivate(contexto(m, 'asesor'))).toBe(true);
      expect(() => guard.canActivate(contexto(m, 'administrador'))).toThrow(ForbiddenException);
    }
  });
});
