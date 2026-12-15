import { BadRequestException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { DocumentosClienteController } from './documentos-cliente.controller';
import { ARCHIVO_NO_DISPONIBLE, DocumentosClienteService } from './documentos-cliente.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const DOC = '55555555-5555-4555-8555-555555555555';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

const fila = (extra: object = {}) => ({
  id: DOC,
  cliente_id: CLIENTE,
  tipo_documento_id: 1,
  nombre_archivo_original: 'Acta.pdf',
  mime_type: 'application/pdf',
  estatus: 'si',
  numero_referencia: null,
  fecha_carga: new Date('2026-11-01T10:00:00Z'),
  subido_por: ID,
  observaciones: null,
  etapa_tramite_id: null,
  ...extra,
});

function montar(opciones: { acceso?: { id: string; pausado: boolean } | null; documento?: object | null; archivo?: 'ok' | 'falta' } = {}) {
  const acceso = opciones.acceso === undefined ? { id: CLIENTE, pausado: false } : opciones.acceso;
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso) },
    documentos_clientes: {
      findMany: jest.fn().mockResolvedValue([fila(), fila({ id: 'x', estatus: null, etapa_tramite_id: 'e1' })]),
      findFirst: jest.fn().mockResolvedValue(opciones.documento === undefined ? fila() : opciones.documento),
    },
    tipo_documento: { findMany: jest.fn().mockResolvedValue([{ id: 4, nombre: 'Comprobante de domicilio reciente' }, { id: 1, nombre: 'Acta de nacimiento certificada' }, { id: 7, nombre: 'Reporte de semanas cotizadas' }]) },
  };
  const storage = {
    get: jest.fn().mockImplementation(() =>
      opciones.archivo === 'falta' ? Promise.reject(new NotFoundException('Archivo no encontrado')) : Promise.resolve({ stream: { fake: true }, buffer: Buffer.from('%PDF-1') }),
    ),
  };
  return { prisma, storage, service: new DocumentosClienteService(prisma as never, storage as never) };
}

describe('DocumentosClienteService', () => {
  describe('acceso (todas las operaciones por cliente)', () => {
    it.each(['administrador financiero', 'supervisor', 'cualquier otro'])('el rol "%s" recibe 403 y no toca la base ni el almacenamiento', async (rol) => {
      const { service, prisma, storage } = montar();
      await expect(service.listar(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.obtener(usuario(rol), CLIENTE, DOC)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.descargar(usuario(rol), CLIENTE, DOC)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.documentos_clientes.findMany).not.toHaveBeenCalled();
      expect(prisma.documentos_clientes.findFirst).not.toHaveBeenCalled();
      expect(storage.get).not.toHaveBeenCalled();
    });

    it('el acceso depende del rol: asesor dueño, auxiliar con autorización activa, administrador todos', async () => {
      const casos: Array<[string, unknown]> = [
        ['asesor', { id: CLIENTE, asesor_id: ID }],
        ['auxiliar administrativo', { id: CLIENTE, cliente_auxiliares: { some: { auxiliar_id: ID, activo: true } } }],
        ['administrador', { id: CLIENTE }],
      ];
      for (const [rol, where] of casos) {
        const { service, prisma } = montar();
        await service.listar(usuario(rol), CLIENTE);
        expect(prisma.clientes.findFirst.mock.calls[0][0].where).toEqual(where);
      }
    });

    it('un cliente ajeno, inexistente o con un id que no es UUID da 404 sin leer documentos ni archivos', async () => {
      const ajeno = montar({ acceso: null });
      await expect(ajeno.service.listar(usuario('asesor'), CLIENTE)).rejects.toThrow('Cliente no encontrado.');
      await expect(ajeno.service.descargar(usuario('asesor'), CLIENTE, DOC)).rejects.toBeInstanceOf(NotFoundException);
      expect(ajeno.prisma.documentos_clientes.findMany).not.toHaveBeenCalled();
      expect(ajeno.storage.get).not.toHaveBeenCalled();
      const mal = montar();
      await expect(mal.service.listar(usuario('asesor'), 'no-es-uuid')).rejects.toBeInstanceOf(NotFoundException);
      expect(mal.prisma.clientes.findFirst).not.toHaveBeenCalled();
    });

    it('un cliente pausado se lee', async () => {
      const { service } = montar({ acceso: { id: CLIENTE, pausado: true } });
      await expect(service.listar(usuario('asesor'), CLIENTE)).resolves.toHaveLength(2);
    });
  });

  describe('listar', () => {
    it('filtra por el cliente, ordena por fecha de carga e id y no selecciona archivo_path', async () => {
      const { service, prisma } = montar();
      await service.listar(usuario('asesor'), CLIENTE);
      const args = prisma.documentos_clientes.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ cliente_id: CLIENTE, eliminado_en: null });
      expect(args.orderBy).toEqual([{ fecha_carga: 'asc' }, { id: 'asc' }]);
      expect(args.select).not.toHaveProperty('archivo_path');
    });

    it('un estatus nulo se lee como por_confirmar, general marca los que no son de una etapa y nunca sale archivo_path', async () => {
      const { service } = montar();
      const r = await service.listar(usuario('asesor'), CLIENTE);
      expect(r[0]).toMatchObject({ estatus: 'si', general: true });
      expect(r[1]).toMatchObject({ estatus: 'por_confirmar', general: false, etapa_tramite_id: 'e1' });
      expect(JSON.stringify(r)).not.toContain('archivo_path');
    });
  });

  describe('obtener', () => {
    it('busca el documento por id Y por cliente (uno de otro cliente da 404)', async () => {
      const { service, prisma } = montar();
      await service.obtener(usuario('asesor'), CLIENTE, DOC);
      expect(prisma.documentos_clientes.findFirst.mock.calls[0][0].where).toEqual({ id: DOC, cliente_id: CLIENTE, eliminado_en: null });
      const otro = montar({ documento: null });
      await expect(otro.service.obtener(usuario('asesor'), CLIENTE, DOC)).rejects.toThrow('Documento no encontrado.');
    });
  });

  describe('descargar', () => {
    it('devuelve el contenido con el nombre y el tipo guardados, y lee el archivo por su clave interna', async () => {
      const { service, prisma, storage } = montar({ documento: { archivo_path: 'clave.pdf', nombre_archivo_original: 'Acta.pdf', mime_type: 'application/pdf' } });
      const r = await service.descargar(usuario('asesor'), CLIENTE, DOC);
      expect(prisma.documentos_clientes.findFirst.mock.calls[0][0].where).toEqual({ id: DOC, cliente_id: CLIENTE, eliminado_en: null });
      expect(storage.get).toHaveBeenCalledWith('clave.pdf');
      expect(r).toMatchObject({ nombre: 'Acta.pdf', tipo: 'application/pdf' });
    });

    it('sin nombre ni tipo guardados usa "documento" y application/octet-stream', async () => {
      const { service } = montar({ documento: { archivo_path: 'k.pdf', nombre_archivo_original: null, mime_type: null } });
      expect(await service.descargar(usuario('asesor'), CLIENTE, DOC)).toMatchObject({ nombre: 'documento', tipo: 'application/octet-stream' });
    });

    it('un documento de otro cliente o inexistente da 404 sin tocar el almacenamiento', async () => {
      const { service, storage } = montar({ documento: null });
      await expect(service.descargar(usuario('asesor'), CLIENTE, DOC)).rejects.toBeInstanceOf(NotFoundException);
      expect(storage.get).not.toHaveBeenCalled();
    });

    it('si el archivo falta o su clave no es válida, 404 con el mensaje propio (no 400 ni 500)', async () => {
      const falta = montar({ documento: { archivo_path: 'k.pdf', nombre_archivo_original: 'a.pdf', mime_type: 'application/pdf' }, archivo: 'falta' });
      await expect(falta.service.descargar(usuario('asesor'), CLIENTE, DOC)).rejects.toThrow(ARCHIVO_NO_DISPONIBLE);
      const invalida = montar({ documento: { archivo_path: 'x/1', nombre_archivo_original: 'a.pdf', mime_type: 'application/pdf' } });
      invalida.storage.get.mockRejectedValue(new BadRequestException('Clave de archivo inválida'));
      await expect(invalida.service.descargar(usuario('asesor'), CLIENTE, DOC)).rejects.toThrow(ARCHIVO_NO_DISPONIBLE);
    });
  });

  it('el catálogo lista solo los tipos de la matriz, por grupo y en el orden del Excel (los antiguos fuera de la matriz no salen)', async () => {
    const { service, prisma } = montar();
    expect(await service.listarTiposDocumento()).toEqual([
      { id: 1, nombre: 'Acta de nacimiento certificada', grupo: 'Documentos cliente', orden: 1 },
      { id: 4, nombre: 'Comprobante de domicilio reciente', grupo: 'Documentos cliente', orden: 5 },
    ]);
    expect(prisma.tipo_documento.findMany).toHaveBeenCalledWith({ where: { nombre: { in: expect.arrayContaining(['Acta de nacimiento certificada']) } }, select: { id: true, nombre: true } });
  });
});

describe('DocumentosClienteController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const proto = DocumentosClienteController.prototype;
  const contexto = (handler: unknown, rol: string): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => DocumentosClienteController,
      switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }),
    }) as unknown as ExecutionContext;

  it('declara asesor, auxiliar administrativo y administrador en las cuatro rutas; el financiero recibe 403', () => {
    expect(Reflect.getMetadata(ROLES_KEY, DocumentosClienteController)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
    for (const m of [proto.listar, proto.obtener, proto.descargar, proto.listarTiposDocumento]) {
      for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) expect(guard.canActivate(contexto(m, rol))).toBe(true);
      expect(() => guard.canActivate(contexto(m, 'administrador financiero'))).toThrow(ForbiddenException);
    }
  });

  it('solo lectura: el controlador no tiene rutas de escritura', () => {
    expect(Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').sort()).toEqual(['descargar', 'listar', 'listarTiposDocumento', 'obtener']);
  });
});
