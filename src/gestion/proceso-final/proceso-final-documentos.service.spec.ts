import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ProcesoFinalDocumentosService } from './proceso-final-documentos.service';

const asesor = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };
const otro = { id: '22222222-2222-4222-8222-222222222222', roles: { nombre: 'administrador' } };

const etapaF11 = { id: 'etapa-11', cliente_id: 'cliente-1', estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' }, etapas_proceso: { id: 11, numero_paso: 11, nombre: 'Solicitud de pensión' } };
const etapaF12 = { id: 'etapa-12', cliente_id: 'cliente-1', estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' }, etapas_proceso: { id: 12, numero_paso: 12, nombre: 'Control interno AFORE' } };
const etapaNoAplica = { id: 'etapa-8', cliente_id: 'cliente-1', estatus_tramite: { id: 9, nombre: 'No aplica', categoria: 'no_aplica' }, etapas_proceso: { id: 8, numero_paso: 8, nombre: 'Baja Modalidad 40' } };

const docBase = {
  id: 'doc-1', cliente_id: 'cliente-1', tipo_documento_id: 1, etapa_tramite_id: 'etapa-11', archivo_path: 'old.pdf',
  nombre_archivo_original: 'old.pdf', mime_type: 'application/pdf', estatus: null, numero_referencia: null,
  fecha_carga: new Date('2026-12-15T00:00:00.000Z'), observaciones: null, subido_por: asesor.id, eliminado_en: null,
  clientes: { id: 'cliente-1', nombre: 'Ana', apellido_paterno: 'Lopez', apellido_materno: null },
  tipo_documento: { id: 1, nombre: 'Acta' },
  etapa_tramite: etapaF11,
};

const file = { buffer: Buffer.from('%PDF-1.4\nx'), originalname: 'nuevo.pdf', mimetype: 'application/pdf', size: 14 } as Express.Multer.File;

function makeService(overrides: any = {}) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'cliente-1' }]),
    tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 1, nombre: 'Acta' }) },
    etapas_tramite: {
      findUnique: jest.fn().mockResolvedValue(etapaF11),
      findFirst: jest.fn().mockResolvedValue(etapaF11),
    },
    documentos_clientes: {
      create: jest.fn().mockResolvedValue(docBase),
      findFirst: jest.fn().mockResolvedValue(docBase),
      update: jest.fn().mockResolvedValue(docBase),
      findUnique: jest.fn().mockResolvedValue({ id: 'doc-1', eliminado_en: null, _count: { envios_documento: 0, serviciosComplementariosDocumentos: 0 } }),
    },
    ...(overrides.tx as object | undefined),
  };
  const prisma = {
    $transaction: jest.fn(async (fn: any) => fn(tx)),
    documentos_clientes: {
      findFirst: jest.fn().mockResolvedValue(docBase),
      findUnique: jest.fn().mockResolvedValue({ _count: { envios_documento: 0, serviciosComplementariosDocumentos: 0 } }),
      ...(overrides.docs as object | undefined),
    },
    clientes: { findFirst: jest.fn().mockResolvedValue({ id: 'cliente-1' }), ...(overrides.clientes as object | undefined) },
    ...(overrides.prisma as object | undefined),
  };
  const storage = { save: jest.fn().mockResolvedValue('new.pdf'), get: jest.fn().mockResolvedValue({ stream: { pipe: jest.fn() }, buffer: Buffer.from('pdf') }), remove: jest.fn().mockResolvedValue(undefined), ...(overrides.storage as object | undefined) };
  const service = new ProcesoFinalDocumentosService(prisma as any, storage as any, { ahora: () => new Date('2026-12-15T00:00:00.000Z') } as any);
  return { service, prisma, tx, storage };
}

describe('ProcesoFinalDocumentosService', () => {
  it('rechaza rol no asesor', async () => {
    const { service } = makeService();
    await expect(service.findOne('doc-1', otro as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('crea documento válido', async () => {
    const { service, storage, tx } = makeService();
    const res = await service.create({ cliente_id: 'cliente-1', etapa_tramite_id: 'etapa-11', tipo_documento_id: 1 } as any, file, asesor as any);
    expect(storage.save).toHaveBeenCalled();
    expect(tx.documentos_clientes.create).toHaveBeenCalled();
    expect(res.id).toBe('doc-1');
    expect(res.archivo.nombre).toBe('old.pdf');
    expect(res.fase.numero_paso).toBe(11);
  });

  it('rechaza carga sin archivo', async () => {
    const { service } = makeService();
    await expect(service.create({ cliente_id: 'cliente-1', etapa_tramite_id: 'etapa-11', tipo_documento_id: 1 } as any, undefined, asesor as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza archivo inválido', async () => {
    const { service } = makeService();
    const bad = { ...file, mimetype: 'text/plain', originalname: 'x.txt' } as any;
    await expect(service.create({ cliente_id: 'cliente-1', etapa_tramite_id: 'etapa-11', tipo_documento_id: 1 } as any, bad, asesor as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza cliente no autorizado', async () => {
    const { service } = makeService({ tx: { $queryRaw: jest.fn().mockResolvedValue([]) } });
    await expect(service.create({ cliente_id: 'cliente-1', etapa_tramite_id: 'etapa-11', tipo_documento_id: 1 } as any, file, asesor as any)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza etapa incompatible/no PF', async () => {
    const { service } = makeService({ tx: { etapas_tramite: { findUnique: jest.fn().mockResolvedValue({ ...etapaF11, etapas_proceso: { id: 1, numero_paso: 1, nombre: 'Perfilamiento' } }), findFirst: jest.fn() } } });
    await expect(service.create({ cliente_id: 'cliente-1', etapa_tramite_id: 'etapa-11', tipo_documento_id: 1 } as any, file, asesor as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza etapa no aplicable', async () => {
    const { service } = makeService({ tx: { etapas_tramite: { findUnique: jest.fn().mockResolvedValue(etapaNoAplica), findFirst: jest.fn() } } });
    await expect(service.create({ cliente_id: 'cliente-1', etapa_tramite_id: 'etapa-8', tipo_documento_id: 1 } as any, file, asesor as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('consulta individual válida', async () => {
    const { service } = makeService();
    const res = await service.findOne('doc-1', asesor as any);
    expect(res.cliente.nombre_completo).toBe('Ana Lopez');
  });

  it('edita solo archivo', async () => {
    const { service, tx, storage } = makeService();
    await service.update('doc-1', {} as any, file, asesor as any);
    expect(storage.save).toHaveBeenCalled();
    expect(tx.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ archivo_path: 'new.pdf', nombre_archivo_original: 'nuevo.pdf' }) }));
  });

  it('edita solo tipo de documento', async () => {
    const { service, tx } = makeService({ tx: { tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 2, nombre: 'INE' }) }, documentos_clientes: { findFirst: jest.fn().mockResolvedValue(docBase), update: jest.fn().mockResolvedValue({ ...docBase, tipo_documento_id: 2, tipo_documento: { id: 2, nombre: 'INE' } }), findUnique: jest.fn() }, etapas_tramite: { findUnique: jest.fn().mockResolvedValue(etapaF11), findFirst: jest.fn().mockResolvedValue(etapaF11) } } });
    const res = await service.update('doc-1', { tipo_documento_id: 2 } as any, undefined, asesor as any);
    expect(tx.documentos_clientes.update).toHaveBeenCalled();
    expect(res.tipo_documento.id).toBe(2);
  });

  it('edita solo fase', async () => {
    const { service, tx } = makeService({ tx: { etapas_tramite: { findUnique: jest.fn().mockResolvedValue(etapaF12), findFirst: jest.fn().mockResolvedValue(etapaF12) }, documentos_clientes: { findFirst: jest.fn().mockResolvedValue(docBase), update: jest.fn().mockResolvedValue({ ...docBase, etapa_tramite_id: 'etapa-12', etapa_tramite: etapaF12 }), findUnique: jest.fn() }, tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 1, nombre: 'Acta' }) } } });
    const res = await service.update('doc-1', { etapa_tramite_id: 'etapa-12' } as any, undefined, asesor as any);
    expect(res.fase.numero_paso).toBe(12);
    expect(tx.documentos_clientes.update).toHaveBeenCalled();
  });

  it('edita solo cliente mapeando etapa equivalente', async () => {
    const etapaDestino = { id: 'etapa-11-b', cliente_id: 'cliente-2', estatus_tramite: { id: 2, nombre: 'Por iniciar', categoria: 'pendiente' }, etapas_proceso: { id: 11, numero_paso: 11, nombre: 'Solicitud de pensión' } };
    const { service } = makeService({
      tx: {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'cliente-2' }]),
        etapas_tramite: { findFirst: jest.fn().mockResolvedValue(etapaDestino), findUnique: jest.fn().mockResolvedValue(etapaDestino) },
        documentos_clientes: { findFirst: jest.fn().mockResolvedValue(docBase), update: jest.fn().mockResolvedValue({ ...docBase, cliente_id: 'cliente-2', etapa_tramite_id: 'etapa-11-b', clientes: { id: 'cliente-2', nombre: 'Beto', apellido_paterno: 'Diaz', apellido_materno: null }, etapa_tramite: etapaDestino }), findUnique: jest.fn() },
        tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 1, nombre: 'Acta' }) },
      },
    });
    const res = await service.update('doc-1', { cliente_id: 'cliente-2' } as any, undefined, asesor as any);
    expect(res.cliente.id).toBe('cliente-2');
    expect(res.fase.id).toBe('etapa-11-b');
  });

  it('rechaza cambio de cliente sin etapa equivalente', async () => {
    const { service } = makeService({
      tx: {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'cliente-2' }]),
        etapas_tramite: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn() },
        documentos_clientes: { findFirst: jest.fn().mockResolvedValue(docBase), update: jest.fn(), findUnique: jest.fn() },
        tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 1, nombre: 'Acta' }) },
      },
    });
    await expect(service.update('doc-1', { cliente_id: 'cliente-2' } as any, undefined, asesor as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('edición combinada cliente+fase valida compatibilidad', async () => {
    const etapaDestino = { id: 'etapa-12-b', cliente_id: 'cliente-2', estatus_tramite: { id: 2, nombre: 'Por iniciar', categoria: 'pendiente' }, etapas_proceso: { id: 12, numero_paso: 12, nombre: 'Control interno AFORE' } };
    const { service } = makeService({
      tx: {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'cliente-2' }]),
        etapas_tramite: { findUnique: jest.fn().mockResolvedValue(etapaDestino), findFirst: jest.fn().mockResolvedValue(etapaDestino) },
        documentos_clientes: { findFirst: jest.fn().mockResolvedValue(docBase), update: jest.fn().mockResolvedValue({ ...docBase, cliente_id: 'cliente-2', etapa_tramite_id: 'etapa-12-b', etapa_tramite: etapaDestino, clientes: { id: 'cliente-2', nombre: 'B', apellido_paterno: 'D', apellido_materno: null } }), findUnique: jest.fn() },
        tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 1, nombre: 'Acta' }) },
      },
    });
    const res = await service.update('doc-1', { cliente_id: 'cliente-2', etapa_tramite_id: 'etapa-12-b' } as any, undefined, asesor as any);
    expect(res.fase.numero_paso).toBe(12);
  });

  it('rechaza edición vacía', async () => {
    const { service } = makeService();
    await expect(service.update('doc-1', {} as any, undefined, asesor as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('conserva archivo anterior ante fallo de DB', async () => {
    const { service, storage } = makeService({ tx: { $queryRaw: jest.fn().mockResolvedValue([{ id: 'cliente-1' }]), etapas_tramite: { findUnique: jest.fn().mockResolvedValue(etapaF11), findFirst: jest.fn().mockResolvedValue(etapaF11) }, tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 1, nombre: 'Acta' }) }, documentos_clientes: { findFirst: jest.fn().mockResolvedValue(docBase), update: jest.fn().mockRejectedValue(new Error('db fail')), findUnique: jest.fn() } } });
    await expect(service.update('doc-1', {} as any, file, asesor as any)).rejects.toBeTruthy();
    expect(storage.remove).toHaveBeenCalledWith('new.pdf');
  });

  it('elimina documento válido (soft delete)', async () => {
    const { service, tx } = makeService();
    await expect(service.remove('doc-1', asesor as any)).resolves.toBeUndefined();
    expect(tx.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eliminado_por: asesor.id }) }));
  });

  it('rechaza eliminación por referencias', async () => {
    const { service } = makeService({ prisma: { documentos_clientes: { findFirst: jest.fn().mockResolvedValue(docBase), findUnique: jest.fn().mockResolvedValue({ _count: { envios_documento: 1, serviciosComplementariosDocumentos: 0 } }) }, clientes: { findFirst: jest.fn().mockResolvedValue({ id: 'cliente-1' }) } } });
    await expect(service.remove('doc-1', asesor as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('obtenerArchivo devuelve stream/metadata para visualización/descarga', async () => {
    const { service, storage } = makeService();
    const res = await service.obtenerArchivo('doc-1', asesor as any);
    expect(storage.get).toHaveBeenCalledWith('old.pdf');
    expect(res.filename).toBe('old.pdf');
    expect(res.contentType).toBe('application/pdf');
    expect(res.file).toBeDefined();
  });

  it('obtenerArchivo rechaza documento eliminado/no encontrado', async () => {
    const { service } = makeService({ prisma: { documentos_clientes: { findFirst: jest.fn().mockResolvedValue(null) }, clientes: { findFirst: jest.fn().mockResolvedValue({ id: 'cliente-1' }) } } });
    await expect(service.obtenerArchivo('doc-1', asesor as any)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('obtenerArchivo rechaza documento de otro asesor', async () => {
    const { service } = makeService({ prisma: { documentos_clientes: { findFirst: jest.fn().mockResolvedValue(docBase) }, clientes: { findFirst: jest.fn().mockResolvedValue(null) } } });
    await expect(service.obtenerArchivo('doc-1', asesor as any)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('obtenerArchivo rechaza documento ajeno a Pensión Final', async () => {
    const { service } = makeService({ prisma: { documentos_clientes: { findFirst: jest.fn().mockResolvedValue({ ...docBase, etapa_tramite: { ...etapaF11, etapas_proceso: { id: 1, numero_paso: 1, nombre: 'Perfilamiento' } } }) }, clientes: { findFirst: jest.fn().mockResolvedValue({ id: 'cliente-1' }) } } });
    await expect(service.obtenerArchivo('doc-1', asesor as any)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('obtenerArchivo propaga error de almacenamiento', async () => {
    const { service } = makeService({ storage: { save: jest.fn(), get: jest.fn().mockRejectedValue(new Error('storage down')), remove: jest.fn() } });
    await expect(service.obtenerArchivo('doc-1', asesor as any)).rejects.toThrow('storage down');
  });
});
