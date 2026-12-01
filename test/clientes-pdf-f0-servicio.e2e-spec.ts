import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { INestApplication } from '@nestjs/common';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { F0PdfService } from '../src/gestion/clientes/pdf/f0-pdf.service';
import { textoDePdf as textoDe, textosPorPagina } from './texto-de-pdf';

// Generación del formato F0 contra la base de pruebas real (portada de f0-pdf.service.spec de Isaac: CP-51, CP-52,
// formato de 2 páginas, observaciones largas, 404 y CP-54); el texto se lee de vuelta con pdf-parse.
jest.setTimeout(120_000);

const prefix = `CLI-PDF-${randomUUID().slice(0, 10)}`;

describe('F0PdfService con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let servicio: F0PdfService;
  let asesorId: string;
  let rolCreado: number | null = null;
  const clienteIds: string[] = [];

  async function cliente(extra: Record<string, unknown> = {}) {
    const fila = await prisma.clientes.create({
      data: {
        nombre: 'Cliente',
        apellido_paterno: `${prefix}`,
        apellido_materno: 'Prueba',
        asesor_id: asesorId,
        telefono: '9990000000',
        correo_electronico: 'cliente@ejemplo.invalid',
        fecha_ingreso: new Date('2026-11-01'),
        fecha_nacimiento: new Date('1970-05-17'),
        sexo: 'hombre',
        estado_civil: 'casado',
        domicilio: 'Calle Ficticia 1',
        estado: 'Quintana Roo',
        subdelegacion_imss_probable: 'Subdelegación ficticia',
        cambio_afore: 'no',
        objetivo_cliente: 'mejorar_monto_pension',
        semanas_imss_reconocidas: 640,
        referido_por: 'Un amigo',
        observaciones_generales: 'Sin observaciones.',
        ley_probable_id: 1,
        afore_id: 1,
        ...extra,
      },
      select: { id: true },
    });
    clienteIds.push(fila.id);
    return fila.id;
  }

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 60_000, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = modulo.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    servicio = app.get(F0PdfService);

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }

    let rol = await prisma.roles.findUnique({ where: { nombre: 'asesor' } });
    if (!rol) {
      rol = await prisma.roles.create({ data: { nombre: 'asesor', descripcion: `${prefix} test` } });
      rolCreado = rol.id;
    }
    const u = await prisma.usuarios.create({
      data: { rol_id: rol.id, nombre: 'Prueba', apellido_paterno: prefix, correo_electronico: `${prefix}.asesor@example.test`.toLowerCase(), activo: true },
    });
    asesorId = u.id;
  }, 60_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      const where = { cliente_id: { in: clienteIds } };
      await prisma.cliente_objetivos_especificos.deleteMany({ where });
      await prisma.historial_laboral.deleteMany({ where });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: asesorId } });
      if (rolCreado) await prisma.roles.deleteMany({ where: { id: rolCreado } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-51 el texto del PDF contiene el nombre, la CURP y los datos del cliente de prueba', async () => {
    const curp = 'PEPJ700517HQRRRN09';
    const id = await cliente({ nombre: 'José Ángel', apellido_paterno: 'Pérez', apellido_materno: 'Núñez', curp, rfc: 'PEPJ700517AB1', nss: '12345678901', ocupacion: 'Docente' });
    await prisma.historial_laboral.create({
      data: { cliente_id: id, semanas_issste: 120, salario_promedio: 15234.5, ultimo_patron: 'Patrón ficticio S.A.', vigencia_derechos: 'si', activo: true },
    });
    const objetivo = await prisma.objetivo_especifico_inicial.findFirstOrThrow({ orderBy: { id: 'asc' } });
    await prisma.cliente_objetivos_especificos.create({ data: { cliente_id: id, objetivo_id: objetivo.id } });

    const pdf = await servicio.generar(id);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const texto = await textoDe(pdf);
    for (const esperado of ['José Ángel', 'Pérez', 'Núñez', curp, 'PEPJ700517AB1', 'Patrón ficticio S.A.', objetivo.nombre, 'Ley 73']) {
      expect(texto).toContain(esperado);
    }
  });

  it('CP-52 un cliente sin datos opcionales genera el PDF sin error', async () => {
    const id = await cliente();
    const pdf = await servicio.generar(id);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const texto = await textoDe(pdf);
    expect(texto).toContain('Cliente');
    expect(texto).not.toMatch(/undefined|null|NaN/);
  });

  it('un cliente de la alta mínima (casi todo nulo) también genera el PDF sin imprimir null ni undefined', async () => {
    const fila = await prisma.clientes.create({ data: { nombre: 'Minimo', apellido_paterno: prefix }, select: { id: true } });
    clienteIds.push(fila.id);
    const pdf = await servicio.generar(fila.id);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(await textoDe(pdf)).not.toMatch(/undefined|null|NaN/);
  });

  it('el PDF replica el formato oficial: 2 páginas, encabezado en cada una y las 6 secciones', async () => {
    const id = await cliente();
    const paginas = await textosPorPagina(await servicio.generar(id));
    expect(paginas).toHaveLength(2);
    const [p1, p2] = paginas;
    for (const pagina of paginas) {
      for (const texto of ['CONSULTORÍA EN PENSIONES', 'DIAGNÓSTICO INICIAL', 'UNIDAD PREMIUM', 'Recuperación de Semanas']) expect(pagina).toContain(texto);
    }
    for (const texto of [
      '1. Datos Generales del Cliente (asegurado)',
      'Nombre completo:',
      'Régimen IMSS (73 / 97):',
      'Subdelegación IMSS probable:',
      '2. Documentación inicial',
      '3. Diagnóstico Inicial',
      'Pensionarse lo antes posible',
      '13. Juicio y jurisdicción',
    ]) {
      expect(p1).toContain(texto);
    }
    for (const texto of [
      '4. Correcciones y Validaciones',
      'Corrección CURP',
      '5. Historial Laboral',
      'Vigencia de derechos',
      '6. Observaciones Generales',
      'NOTAS IMPORTANTES:',
      'asistentehega@gmail.com',
      'https://h3ga.vercel.app/',
    ]) {
      expect(p2).toContain(texto);
    }
  });

  it('observaciones muy largas hacen crecer el formato a una tercera página sin perder las notas', async () => {
    const largo = Array.from({ length: 60 }, (_, i) => `Observación ficticia número ${i + 1}.`).join(' ');
    const id = await cliente({ observaciones_generales: largo });
    const paginas = await textosPorPagina(await servicio.generar(id));
    expect(paginas.length).toBeGreaterThanOrEqual(3);
    const todo = paginas.join('\n').replace(/\s+/g, ' ');
    expect(todo).toContain('Observación ficticia número 1.');
    expect(todo).toContain('Observación ficticia número 60.');
    expect(todo).toContain('NOTAS IMPORTANTES:');
  });

  it('un cliente que no existe responde 404', async () => {
    await expect(servicio.generar(randomUUID())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('CP-54 mide e imprime el tiempo de generación (sin umbral)', async () => {
    const id = await cliente();
    await servicio.generar(id);
    const t0 = process.hrtime.bigint();
    const pdf = await servicio.generar(id);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.info(`[CP-54] Generación del PDF F0: ${ms.toFixed(1)} ms (${pdf.length} bytes)`);
    expect(ms).toBeGreaterThan(0);
  });
});
