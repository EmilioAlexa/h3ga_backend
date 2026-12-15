import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { GestionDocumentalService } from './gestion-documental.service';

function simularTransaccionVersion(prisma: any) {
  prisma.$queryRaw = jest.fn().mockResolvedValue([{ id: 'e1' }]);
  prisma.$transaction = jest.fn().mockImplementation((callback: (tx: any) => Promise<unknown>) => callback(prisma));
}

describe('GestionDocumentalService', () => {
  const asesor = { id: 'asesor', roles: { nombre: 'asesor' } };
  const auxiliar = { id: 'auxiliar', roles: { nombre: 'auxiliar administrativo' } };
  const archivo = { buffer: Buffer.from('%PDF'), size: 4, mimetype: 'application/pdf', originalname: 'doc.pdf' } as any;
  it('agrupa fechas por etapa del cliente y conserva los valores nulos', async () => {
    const prisma = { clientes: { findFirst: jest.fn().mockResolvedValue({ id: 'c' }), findUnique: jest.fn().mockResolvedValue({ id: 'c', documentos_clientes: [] }) }, etapas_tramite: { findMany: jest.fn().mockResolvedValue([
      { id: 'e1', etapas_proceso: { numero_paso: 11, nombre: 'Solicitud' }, pension_final_datos_tramite: { fecha_solicitud: new Date('2026-01-01'), fecha_resolucion: null } },
      { id: 'e2', etapas_proceso: { numero_paso: 12, nombre: 'Otra' }, pension_final_datos_tramite: { fecha_solicitud: null, fecha_resolucion: new Date('2026-02-01') } },
    ]) } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    const result = await service.findExpediente('c', asesor);
    expect(result).toMatchObject({ fechas_institucionales: [{ etapa_tramite_id: 'e1', fecha_solicitud: new Date('2026-01-01'), fecha_resolucion: null }, { etapa_tramite_id: 'e2', fecha_solicitud: null, fecha_resolucion: new Date('2026-02-01') }] });
    expect(prisma.etapas_tramite.findMany.mock.calls[0][0].where).toMatchObject({ cliente_id: 'c', clientes: { asesor_id: asesor.id } });
    prisma.etapas_tramite.findMany.mockResolvedValueOnce([]);
    expect(await service.findExpediente('c', asesor)).toMatchObject({ fechas_institucionales: [] });
  });
  it('no consulta ni expone fechas al auxiliar asignado', async () => {
    const prisma = { cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) }, clientes: { findUnique: jest.fn().mockResolvedValue({ id: 'c' }) }, etapas_tramite: { findMany: jest.fn() } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    expect(await service.findExpediente('c', auxiliar)).toEqual({ id: 'c' });
    expect(prisma.etapas_tramite.findMany).not.toHaveBeenCalled();
  });
  it('rechaza clientes ajenos antes de consultar datos', async () => {
    const prisma = { clientes: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn() }, cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.findExpediente('c', asesor)).rejects.toThrow();
    await expect(service.findExpediente('c', auxiliar)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findUnique).not.toHaveBeenCalled();
  });
  it('consolida los datos institucionales del asesor propietario y deduplica la cita seleccionada', async () => {
    const fechaCita = new Date('2026-12-18');
    const prisma = { clientes: {
      findFirst: jest.fn().mockResolvedValue({ id: 'c' }),
      findUnique: jest.fn().mockResolvedValue({
        regimen_id: 3,
        regimen_principal: { id: 3, nombre: 'IMSS' },
        subdelegacion_imss_probable: 'Cancún',
        semanas_a_recuperar: 12,
        semanas_imss_reconocidas: 980,
        diagnostico_especializado: { fecha_primera_cotizacion: new Date('1995-01-01'), fecha_ultima_baja: new Date('2026-05-31'), fecha_vencimiento_conservacion: new Date('2031-05-31'), tiene_conservacion_derechos: 'requiere_validar', dentro_de_conservacion: 'requiere_validar', semanas_efectivas_pension: 1100 },
        historial_laboral: { ultimo_patron: 'Transportes Regionales' },
        modalidades_aplicacion: [{ aplica_m10: false, aplica_m40: true, aplica_m40r: true, seguimientos: [
          { modalidad: 'modalidad_40', fecha_cita_imss: fechaCita },
          { modalidad: 'modalidad_40_retroactiva', fecha_cita_imss: fechaCita },
          { modalidad: 'modalidad_10', fecha_cita_imss: new Date('2026-12-01') },
        ] }],
      }),
    } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    expect(await service.findDatosInstitucionales('c', asesor)).toEqual({
      cliente_id: 'c',
      regimen: { id: 3, nombre: 'IMSS' },
      primer_alta_imss: new Date('1995-01-01'),
      ultima_baja_laboral: { fecha: new Date('2026-05-31'), ultimo_patron: 'Transportes Regionales' },
      conservacion_derechos: { fecha_vencimiento: new Date('2031-05-31'), tiene_conservacion_derechos: 'requiere_validar', dentro_de_conservacion: 'requiere_validar' },
      cita_imss: { subdelegacion: 'Cancún', fecha: fechaCita },
      semanas: { a_recuperar: 12, efectivas_pension: 1100, imss_reconocidas: 980 },
    });
    expect(prisma.clientes.findUnique.mock.calls[0][0].select).not.toHaveProperty('nombre');
  });

  it('conserva null cuando el cliente no tiene diagnóstico, historial ni modalidades', async () => {
    const prisma = { clientes: {
      findFirst: jest.fn().mockResolvedValue({ id: 'c' }),
      findUnique: jest.fn().mockResolvedValue({ regimen_id: null, regimen_principal: null, subdelegacion_imss_probable: null, semanas_a_recuperar: null, semanas_imss_reconocidas: null, diagnostico_especializado: null, historial_laboral: null, modalidades_aplicacion: [] }),
    } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    expect(await service.findDatosInstitucionales('c', asesor)).toEqual({
      cliente_id: 'c', regimen: null, primer_alta_imss: null,
      ultima_baja_laboral: { fecha: null, ultimo_patron: null },
      conservacion_derechos: { fecha_vencimiento: null, tiene_conservacion_derechos: null, dentro_de_conservacion: null },
      cita_imss: { subdelegacion: null, fecha: null },
      semanas: { a_recuperar: null, efectivas_pension: null, imss_reconocidas: null },
    });
  });

  it('no atribuye una fecha de cita cuando las modalidades seleccionadas difieren', async () => {
    const prisma = { clientes: {
      findFirst: jest.fn().mockResolvedValue({ id: 'c' }),
      findUnique: jest.fn().mockResolvedValue({ regimen_principal: null, subdelegacion_imss_probable: null, semanas_a_recuperar: null, semanas_imss_reconocidas: null, diagnostico_especializado: null, historial_laboral: null, modalidades_aplicacion: [{ aplica_m10: false, aplica_m40: true, aplica_m40r: true, seguimientos: [
        { modalidad: 'modalidad_40', fecha_cita_imss: new Date('2026-12-10') },
        { modalidad: 'modalidad_40_retroactiva', fecha_cita_imss: new Date('2026-12-18') },
      ] }] }),
    } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    expect((await service.findDatosInstitucionales('c', asesor)).cita_imss.fecha).toBeNull();
  });

  it('rechaza aplicaciones de modalidad duplicadas sin conciliación', async () => {
    const prisma = { clientes: {
      findFirst: jest.fn().mockResolvedValue({ id: 'c' }),
      findUnique: jest.fn().mockResolvedValue({ modalidades_aplicacion: [{ aplica_m10: true }, { aplica_m40: true }] }),
    } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.findDatosInstitucionales('c', asesor)).rejects.toBeInstanceOf(ConflictException);
  });

  it('permite al auxiliar con asignación activa y consulta los datos', async () => {
    const prisma = {
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
      clientes: { findUnique: jest.fn().mockResolvedValue({ regimen_principal: null, subdelegacion_imss_probable: null, semanas_a_recuperar: null, semanas_imss_reconocidas: null, diagnostico_especializado: null, historial_laboral: null, modalidades_aplicacion: [] }) },
    };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.findDatosInstitucionales('c', auxiliar)).resolves.toMatchObject({ cliente_id: 'c' });
    expect(prisma.cliente_auxiliares.findFirst).toHaveBeenCalledWith({ where: { cliente_id: 'c', auxiliar_id: auxiliar.id, activo: true }, select: { id: true } });
  });

  it('rechaza al auxiliar sin asignación activa antes de consultar datos', async () => {
    const prisma = { cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue(null) }, clientes: { findUnique: jest.fn() } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.findDatosInstitucionales('c', auxiliar)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findUnique).not.toHaveBeenCalled();
  });

  it('oculta el cliente a un asesor que no es el propietario', async () => {
    const prisma = { clientes: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn() }, cliente_auxiliares: { findFirst: jest.fn() } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.findDatosInstitucionales('c', asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.clientes.findUnique).not.toHaveBeenCalled();
  });

  it('rechaza roles sin acceso al expediente documental', async () => {
    const prisma = { clientes: { findUnique: jest.fn() }, cliente_auxiliares: { findFirst: jest.fn() } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.findDatosInstitucionales('c', { id: 'admin', roles: { nombre: 'administrador' } })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findUnique).not.toHaveBeenCalled();
  });

  it('impide a un asesor consultar la bandeja privada del auxiliar', async () => {
    const service = new GestionDocumentalService({} as any, {} as any);
    await expect(service.findTareas({ id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('crea un envío asociado al cliente sin tarea cuando el auxiliar está asignado', async () => {
    const prisma = {
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
      tipo_documento: { findUnique: jest.fn().mockResolvedValue({ id: 5 }) },
      envios_documento: { create: jest.fn().mockResolvedValue({ id: 'e1' }) },
    };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.createEnvio({ cliente_id: 'c', titulo: 'Acta', tipo_documento_id: 5 }, auxiliar)).resolves.toEqual({ id: 'e1' });
    expect(prisma.cliente_auxiliares.findFirst).toHaveBeenCalledWith({ where: { cliente_id: 'c', auxiliar_id: auxiliar.id, activo: true }, select: { id: true } });
    expect(prisma.envios_documento.create).toHaveBeenCalledWith({ data: { cliente_id: 'c', tarea_id: null, titulo: 'Acta', tipo_documento_id: 5, creado_por: auxiliar.id } });
  });

  it('obtiene el cliente de la tarea y rechaza un cliente contradictorio', async () => {
    const prisma = {
      tareas_auxiliar: { findFirst: jest.fn().mockResolvedValue({ id: 't1', cliente_id: 'c-tarea' }) },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
      tipo_documento: { findUnique: jest.fn().mockResolvedValue({ id: 5 }) },
      envios_documento: { create: jest.fn().mockResolvedValue({ id: 'e1' }) },
    };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await service.createEnvio({ tarea_id: 't1', cliente_id: 'c-tarea', titulo: 'Acta', tipo_documento_id: 5 }, auxiliar);
    expect(prisma.envios_documento.create).toHaveBeenCalledWith({ data: expect.objectContaining({ cliente_id: 'c-tarea', tarea_id: 't1' }) });
    prisma.envios_documento.create.mockClear();
    await expect(service.createEnvio({ tarea_id: 't1', cliente_id: 'otro', titulo: 'Acta', tipo_documento_id: 5 }, auxiliar)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.envios_documento.create).not.toHaveBeenCalled();
  });

  it('rechaza un envío sin tarea y sin cliente', async () => {
    const service = new GestionDocumentalService({} as any, {} as any);
    await expect(service.createEnvio({ titulo: 'Acta', tipo_documento_id: 5 }, auxiliar)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('impide crear envíos sin tarea para un cliente sin asignación activa', async () => {
    const prisma = { cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue(null) }, tipo_documento: { findUnique: jest.fn() }, envios_documento: { create: jest.fn() } };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.createEnvio({ cliente_id: 'c', titulo: 'Acta', tipo_documento_id: 5 }, auxiliar)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.tipo_documento.findUnique).not.toHaveBeenCalled();
    expect(prisma.envios_documento.create).not.toHaveBeenCalled();
  });

  it('carga una versión en un envío sin tarea sin consultar ni actualizar tareas', async () => {
    const prisma = {
      envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: 'e1', cliente_id: 'c1', tarea_id: null, estatus_envio_documento: { es_final: false } }), update: jest.fn().mockResolvedValue({}) },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
      versiones_documento: { aggregate: jest.fn().mockResolvedValue({ _max: { numero_version: 1 } }), create: jest.fn().mockResolvedValue({ id: 'v2', numero_version: 2 }) },
      estatus_envio_documento: { findUnique: jest.fn().mockResolvedValue({ id: 2 }) },
      tareas_auxiliar: { findFirst: jest.fn(), update: jest.fn() },
    };
    simularTransaccionVersion(prisma);
    const storage = { save: jest.fn().mockResolvedValue('clave.pdf'), remove: jest.fn() };
    const service = new GestionDocumentalService(prisma as any, storage as any);
    await expect(service.addVersion('e1', archivo, auxiliar)).resolves.toEqual({ id: 'v2', numero_version: 2 });
    expect(prisma.envios_documento.findFirst).toHaveBeenCalledWith({ where: { id: 'e1', creado_por: auxiliar.id }, select: { id: true, cliente_id: true, tarea_id: true, documento_cliente_id: true, eliminado_en: true, estatus_envio_documento: { select: { es_final: true } } } });
    expect(prisma.cliente_auxiliares.findFirst).toHaveBeenCalledWith({ where: { cliente_id: 'c1', auxiliar_id: auxiliar.id, activo: true }, select: { id: true } });
    expect(storage.save).toHaveBeenCalledWith(archivo);
    expect(prisma.versiones_documento.create).toHaveBeenCalledWith({ data: { envio_id: 'e1', numero_version: 2, archivo_path: 'clave.pdf', subido_por: auxiliar.id, nombre_archivo_original: 'doc.pdf', mime_type: 'application/pdf' } });
    expect(prisma.tareas_auxiliar.findFirst).not.toHaveBeenCalled();
    expect(prisma.tareas_auxiliar.update).not.toHaveBeenCalled();
    expect(prisma.envios_documento.update).toHaveBeenCalled();
  });

  it('conserva la validación y el cambio de estado de la tarea en envíos con tarea', async () => {
    const prisma = {
      envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: 'e1', cliente_id: 'c1', tarea_id: 't1', estatus_envio_documento: { es_final: false } }), update: jest.fn().mockResolvedValue({}) },
      tareas_auxiliar: { findFirst: jest.fn().mockResolvedValue({ id: 't1' }), update: jest.fn().mockResolvedValue({}) },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
      versiones_documento: { aggregate: jest.fn().mockResolvedValue({ _max: { numero_version: null } }), create: jest.fn().mockResolvedValue({ id: 'v1' }) },
      estatus_envio_documento: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    simularTransaccionVersion(prisma);
    const storage = { save: jest.fn().mockResolvedValue('clave.pdf'), remove: jest.fn() };
    const service = new GestionDocumentalService(prisma as any, storage as any);
    await expect(service.addVersion('e1', archivo, auxiliar)).resolves.toEqual({ id: 'v1' });
    expect(prisma.tareas_auxiliar.findFirst).toHaveBeenCalledWith({ where: { id: 't1', auxiliar_id: auxiliar.id, estatus: { notIn: ['validada', 'cancelada'] } }, select: { id: true } });
    expect(prisma.versiones_documento.create).toHaveBeenCalledWith({ data: expect.objectContaining({ numero_version: 1 }) });
    expect(prisma.tareas_auxiliar.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { estatus: 'en_revision' } });
  });

  it('retira el archivo nuevo y no reabre el envío si la cancelación gana la carrera', async () => {
    const pendiente = { id: 'e1', cliente_id: 'c1', tarea_id: null, estatus_envio_documento: { es_final: false } };
    const cancelado = { ...pendiente, cerrado_en: new Date(), estatus_envio_documento: { es_final: true } };
    const prisma = {
      envios_documento: { findFirst: jest.fn().mockResolvedValueOnce(pendiente).mockResolvedValueOnce(cancelado), update: jest.fn() },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
      versiones_documento: { aggregate: jest.fn(), create: jest.fn() },
      estatus_envio_documento: { findUnique: jest.fn() },
      tareas_auxiliar: { findFirst: jest.fn(), update: jest.fn() },
    };
    simularTransaccionVersion(prisma);
    const storage = { save: jest.fn().mockResolvedValue('nuevo.pdf'), remove: jest.fn().mockResolvedValue(undefined) };
    const service = new GestionDocumentalService(prisma as any, storage as any);
    await expect(service.addVersion('e1', archivo, auxiliar)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.versiones_documento.create).not.toHaveBeenCalled();
    expect(prisma.envios_documento.update).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledWith('nuevo.pdf');
  });

  it('valida el archivo antes de guardarlo y no llama al almacenamiento si es inválido', async () => {
    const prisma = { envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: 'e1', cliente_id: 'c1', tarea_id: null }) }, cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) } };
    const storage = { save: jest.fn(), remove: jest.fn() };
    const service = new GestionDocumentalService(prisma as any, storage as any);
    await expect(service.addVersion('e1', { ...archivo, mimetype: 'text/plain' }, auxiliar)).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('retira solo el archivo recién guardado si falla el registro de la versión', async () => {
    const prisma = {
      envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: 'e1', cliente_id: 'c1', tarea_id: null, estatus_envio_documento: { es_final: false } }) },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
      versiones_documento: { aggregate: jest.fn().mockResolvedValue({ _max: { numero_version: 2 } }), create: jest.fn().mockRejectedValue(new Error('db')) },
      estatus_envio_documento: { findUnique: jest.fn() },
      tareas_auxiliar: { findFirst: jest.fn(), update: jest.fn() },
    };
    simularTransaccionVersion(prisma);
    const storage = { save: jest.fn().mockResolvedValue('clave.pdf'), remove: jest.fn() };
    const service = new GestionDocumentalService(prisma as any, storage as any);
    await expect(service.addVersion('e1', archivo, auxiliar)).rejects.toThrow('db');
    expect(storage.remove).toHaveBeenCalledWith('clave.pdf');
  });

  it('impide cargar versiones sin asignación activa al cliente del envío', async () => {
    const prisma = { envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: 'e1', cliente_id: 'c1', tarea_id: null }) }, cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue(null) } };
    const storage = { save: jest.fn(), remove: jest.fn() };
    const service = new GestionDocumentalService(prisma as any, storage as any);
    await expect(service.addVersion('e1', archivo, auxiliar)).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('lista los envíos del cliente sin exigir tarea', async () => {
    const prisma = {
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
      envios_documento: { findMany: jest.fn().mockResolvedValue([{ id: 'e1', tarea_id: null, versiones_documento: [] }]) },
    };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await expect(service.findEnvios('c', auxiliar)).resolves.toEqual([{ id: 'e1', tarea_id: null, versiones_documento: [] }]);
    expect(prisma.envios_documento.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { cliente_id: 'c' } }));
    expect(prisma.envios_documento.findMany.mock.calls[0][0].where).not.toHaveProperty('tarea_id');
  });

  it('permite al auxiliar consultar las versiones de su envío sin tarea', async () => {
    const prisma = {
      envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: 'e1' }) },
      versiones_documento: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new GestionDocumentalService(prisma as any, {} as any);
    await service.findVersiones('e1', auxiliar);
    const where = prisma.envios_documento.findFirst.mock.calls[0][0].where;
    expect(where).toMatchObject({ id: 'e1', OR: expect.arrayContaining([expect.objectContaining({ tarea_id: null, creado_por: auxiliar.id })]) });
  });

  it('incorpora la versión aprobada al expediente reutilizando el archivo y confirmando el documento', async () => {
    const create = jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({ id: 'doc1', ...data }));
    const findMany = jest.fn().mockResolvedValue([]);
    const tx = { tipo_documento: { findUnique: jest.fn().mockResolvedValue({ nombre: 'Acta de nacimiento certificada' }) }, documentos_clientes: { create, findMany }, $executeRaw: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([{ maximo: null }]) };
    const version = { archivo_path: 'clave.pdf', nombre_archivo_original: 'doc.pdf', mime_type: 'application/pdf', subido_por: auxiliar.id, fecha_carga: new Date('2026-01-01T00:00:00Z') };
    const service = new GestionDocumentalService({} as any, {} as any);
    await expect(service.incorporarVersionAprobada(tx as any, { cliente_id: 'c1', tipo_documento_id: 5 }, version, '  Correcto  ')).resolves.toEqual({
      documento: expect.objectContaining({ id: 'doc1' }),
      archivosReemplazados: [],
    });
    expect(create).toHaveBeenCalledWith({ data: { cliente_id: 'c1', tipo_documento_id: 5, archivo_path: 'clave.pdf', nombre_archivo_original: 'doc.pdf', mime_type: 'application/pdf', estatus: 'si', observaciones: 'Correcto', subido_por: auxiliar.id, fecha_carga: version.fecha_carga, numero_referencia: expect.stringMatching(/^\d{2}-\d{2}-001$/) }, select: expect.any(Object) });
  });

  it('no busca duplicados de un tipo que no es único', async () => {
    const create = jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({ id: 'doc1', ...data }));
    const findMany = jest.fn();
    const tx = { tipo_documento: { findUnique: jest.fn().mockResolvedValue({ nombre: 'Otro documento' }) }, documentos_clientes: { create, findMany }, $executeRaw: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([{ maximo: null }]) };
    const version = { archivo_path: 'clave.pdf', nombre_archivo_original: 'doc.pdf', mime_type: 'application/pdf', subido_por: auxiliar.id, fecha_carga: new Date('2026-01-01T00:00:00Z') };
    const service = new GestionDocumentalService({} as any, {} as any);
    await service.incorporarVersionAprobada(tx as any, { cliente_id: 'c1', tipo_documento_id: 9 }, version, undefined);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('reemplaza el borrador general del mismo tipo único y devuelve el archivo anterior para limpieza posterior', async () => {
    const create = jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({ id: 'doc1', ...data }));
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const findMany = jest.fn().mockResolvedValue([{ id: 'viejo', archivo_path: 'viejo.pdf', estatus: 'por_confirmar', _count: { envios_documento: 0, serviciosComplementariosDocumentos: 0 } }]);
    const tx = { tipo_documento: { findUnique: jest.fn().mockResolvedValue({ nombre: 'CURP actualizada' }) }, documentos_clientes: { create, findMany, deleteMany }, $executeRaw: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([{ maximo: null }]) };
    const version = { archivo_path: 'clave.pdf', nombre_archivo_original: 'doc.pdf', mime_type: 'application/pdf', subido_por: auxiliar.id, fecha_carga: new Date('2026-01-01T00:00:00Z') };
    const service = new GestionDocumentalService({} as any, {} as any);
    await expect(service.incorporarVersionAprobada(tx as any, { cliente_id: 'c1', tipo_documento_id: 5 }, version, undefined)).resolves.toMatchObject({ archivosReemplazados: ['viejo.pdf'] });
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['viejo'] } } });
  });

  it('bloquea la incorporación si el tipo único vigente ya está confirmado o referenciado', async () => {
    for (const vigente of [
      { id: 'v', archivo_path: 'v.pdf', estatus: 'si', _count: { envios_documento: 0, serviciosComplementariosDocumentos: 0 } },
      { id: 'v', archivo_path: 'v.pdf', estatus: 'por_confirmar', _count: { envios_documento: 1, serviciosComplementariosDocumentos: 0 } },
      { id: 'v', archivo_path: 'v.pdf', estatus: null, _count: { envios_documento: 0, serviciosComplementariosDocumentos: 1 } },
    ]) {
      const create = jest.fn();
      const deleteMany = jest.fn();
      const tx = { tipo_documento: { findUnique: jest.fn().mockResolvedValue({ nombre: 'Identificación oficial vigente (INE)' }) }, documentos_clientes: { create, findMany: jest.fn().mockResolvedValue([vigente]), deleteMany }, $executeRaw: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([{ maximo: null }]) };
      const version = { archivo_path: 'clave.pdf', nombre_archivo_original: 'doc.pdf', mime_type: 'application/pdf', subido_por: auxiliar.id, fecha_carga: new Date('2026-01-01T00:00:00Z') };
      const service = new GestionDocumentalService({} as any, {} as any);
      await expect(service.incorporarVersionAprobada(tx as any, { cliente_id: 'c1', tipo_documento_id: 5 }, version, undefined)).rejects.toBeInstanceOf(ConflictException);
      expect(create).not.toHaveBeenCalled();
      expect(deleteMany).not.toHaveBeenCalled();
    }
  });

  it('elimina los archivos reemplazados después del commit sin fallar si alguno ya no existe', async () => {
    const storage = { remove: jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no existe')) };
    const service = new GestionDocumentalService({} as any, storage as any);
    await expect(service.limpiarArchivosReemplazados(['uno.pdf', 'dos.pdf'])).resolves.toBeUndefined();
    expect(storage.remove).toHaveBeenNthCalledWith(1, 'uno.pdf');
    expect(storage.remove).toHaveBeenNthCalledWith(2, 'dos.pdf');
  });

  it('no permite una nueva versión de un envío ya validado o cerrado', async () => {
    const prisma = { envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: 'e1', cliente_id: 'c1', tarea_id: null, documento_cliente_id: 'doc1', estatus_envio_documento: { es_final: true } }) } };
    const storage = { save: jest.fn(), remove: jest.fn() };
    const service = new GestionDocumentalService(prisma as any, storage as any);
    await expect(service.addVersion('e1', archivo, auxiliar)).rejects.toBeInstanceOf(ConflictException);
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });
});
