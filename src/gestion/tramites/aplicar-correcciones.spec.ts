import { copiarCorreccionesAlCliente } from './aplicar-correcciones';

const CLIENTE = '44444444-4444-4444-8444-444444444444';
const CURP = 'Corrección de CURP';
const RFC = 'Corrección de RFC';
const NACIMIENTO = 'Corrección de Fecha o Lugar de Nacimiento';
const SEXO = 'Corrección de Sexo / Género';
const NOMBRE = 'Corrección de Nombre y/o Apellidos';

const ACTUAL = { curp: 'AAAA010101HQRAAA01', rfc: 'AAAA010101AB1', fecha_nacimiento: new Date('1980-01-01T00:00:00Z'), sexo: 'hombre', nombre: 'Rosa' };
const corr = (tipo: string, dato: string | null) => ({ dato_correcto: dato, tipo_correccion: { nombre: tipo } });

function montar(correcciones: ReturnType<typeof corr>[], opciones: { actual?: Partial<typeof ACTUAL>; curpRepetida?: boolean; existe?: boolean } = {}) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue(opciones.existe === false ? [] : [{ id: CLIENTE }]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    correcciones_cliente: { findMany: jest.fn().mockResolvedValue(correcciones) },
    clientes: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ ...ACTUAL, ...opciones.actual }),
      findFirst: jest.fn().mockResolvedValue(opciones.curpRepetida ? { id: 'otro' } : null),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  return { tx, copiar: () => copiarCorreccionesAlCliente(tx as never, CLIENTE) };
}
const cambios = (m: ReturnType<typeof montar>) => m.tx.clientes.update.mock.calls[0][0].data;

describe('copiarCorreccionesAlCliente (regla D2)', () => {
  it('copia los cinco campos corregidos y valida cada uno', async () => {
    const m = montar([
      corr(CURP, 'pepj700517hqrrrn09'), corr(RFC, 'pepj700517ab1'), corr(NACIMIENTO, '1970-05-17'), corr(SEXO, 'mujer'), corr(NOMBRE, ' María '),
    ]);
    const r = await m.copiar();
    expect(r.aplicados.sort()).toEqual(['curp', 'fecha_nacimiento', 'nombre', 'rfc', 'sexo']);
    expect(r.omitidos).toEqual([]);
    expect(m.tx.clientes.update).toHaveBeenCalledTimes(1);
    expect(m.tx.clientes.update.mock.calls[0][0].where).toEqual({ id: CLIENTE });
    expect(cambios(m)).toEqual({ curp: 'PEPJ700517HQRRRN09', rfc: 'PEPJ700517AB1', fecha_nacimiento: new Date('1970-05-17T00:00:00Z'), sexo: 'mujer', nombre: 'María' });
  });

  it('bloquea la fila del cliente antes de leer y copiar', async () => {
    const m = montar([corr(SEXO, 'mujer')]);
    await m.copiar();
    expect(String(m.tx.$queryRaw.mock.calls[0][0].strings.join(''))).toContain('FOR UPDATE');
    expect(m.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(m.tx.correcciones_cliente.findMany.mock.invocationCallOrder[0]);
  });

  it('un dato inválido se omite y el resto sigue', async () => {
    const m = montar([corr(CURP, 'MALA'), corr(SEXO, 'mujer'), corr(NACIMIENTO, '1980-02-30')]);
    const r = await m.copiar();
    expect(r.aplicados).toEqual(['sexo']);
    expect(r.omitidos.sort()).toEqual(['curp', 'fecha_nacimiento']);
    expect(cambios(m)).toEqual({ sexo: 'mujer' });
  });

  it.each([null, '', '   '])('un dato vacío (%j) no sobrescribe: el campo se omite y no se escribe nada', async (vacio) => {
    const m = montar([corr(CURP, vacio), corr(NOMBRE, vacio)]);
    const r = await m.copiar();
    expect(r.aplicados).toEqual([]);
    expect(r.omitidos.sort()).toEqual(['curp', 'nombre']);
    expect(m.tx.clientes.update).not.toHaveBeenCalled();
  });

  it('un dato igual al del expediente no se escribe (CURP sin distinguir mayúsculas) y tampoco cuenta como omitido', async () => {
    const m = montar([corr(CURP, 'aaaa010101hqraaa01'), corr(SEXO, 'hombre'), corr(NACIMIENTO, '1980-01-01'), corr(NOMBRE, 'Rosa')]);
    const r = await m.copiar();
    expect(r).toEqual({ aplicados: [], omitidos: [] });
    expect(m.tx.clientes.update).not.toHaveBeenCalled();
    expect(m.tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('solo escribe las columnas que cambian', async () => {
    const m = montar([corr(SEXO, 'hombre'), corr(NOMBRE, 'Rosa María')]);
    await m.copiar();
    expect(cambios(m)).toEqual({ nombre: 'Rosa María' });
  });

  it('con varias correcciones del mismo tipo vale la última capturada; si la última es inválida no se copia ninguna', async () => {
    const buena = montar([corr(SEXO, 'hombre'), corr(SEXO, 'mujer')]);
    await buena.copiar();
    expect(cambios(buena)).toEqual({ sexo: 'mujer' });
    const mala = montar([corr(SEXO, 'mujer'), corr(SEXO, 'x')]);
    expect((await mala.copiar()).omitidos).toEqual(['sexo']);
    expect(mala.tx.clientes.update).not.toHaveBeenCalled();
  });

  it('una CURP que ya tiene otro cliente se omite (con bloqueo y búsqueda sin contar al propio cliente)', async () => {
    const m = montar([corr(CURP, 'PEPJ700517HQRRRN09'), corr(SEXO, 'mujer')], { curpRepetida: true });
    const r = await m.copiar();
    expect(r.omitidos).toEqual(['curp']);
    expect(r.aplicados).toEqual(['sexo']);
    expect(m.tx.clientes.findFirst.mock.calls[0][0].where).toEqual({ curp: { equals: 'PEPJ700517HQRRRN09', mode: 'insensitive' }, id: { not: CLIENTE } });
    expect(m.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(cambios(m)).toEqual({ sexo: 'mujer' });
  });

  it('las correcciones de otros tipos (Acta, AFORE, NSS...) no tocan el expediente', async () => {
    const m = montar([corr('Corrección de Acta de Nacimiento', 'X'), corr('Unificación de NSS (Duplicidad / Multiplicidad)', 'Y')]);
    expect(await m.copiar()).toEqual({ aplicados: [], omitidos: [] });
    expect(m.tx.clientes.update).not.toHaveBeenCalled();
  });

  it('un cliente que ya no existe no hace nada', async () => {
    const m = montar([corr(SEXO, 'mujer')], { existe: false });
    expect(await m.copiar()).toEqual({ aplicados: [], omitidos: [] });
    expect(m.tx.clientes.update).not.toHaveBeenCalled();
  });

  it('si la escritura falla, el error sale tal cual (la transacción de quien llama se revierte)', async () => {
    const m = montar([corr(SEXO, 'mujer')]);
    m.tx.clientes.update.mockRejectedValue(new Error('falla en clientes'));
    await expect(m.copiar()).rejects.toThrow('falla en clientes');
  });
});
