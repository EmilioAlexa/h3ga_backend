import { columnaDeCorreccion, errorDeDatoCorrecto } from './reglas-correcciones';

// Qué correcciones F2 modifican el expediente y cómo se valida su dato_correcto.
const CURP = 'Corrección de CURP';
const RFC = 'Corrección de RFC';
const NACIMIENTO = 'Corrección de Fecha o Lugar de Nacimiento';
const SEXO = 'Corrección de Sexo / Género';
const NOMBRE = 'Corrección de Nombre y/o Apellidos';

describe('columnaDeCorreccion', () => {
  it('CURP, RFC, nacimiento, sexo y nombre apuntan a su columna de clientes', () => {
    expect(columnaDeCorreccion(CURP)).toBe('curp');
    expect(columnaDeCorreccion(RFC)).toBe('rfc');
    expect(columnaDeCorreccion(NACIMIENTO)).toBe('fecha_nacimiento');
    expect(columnaDeCorreccion(SEXO)).toBe('sexo');
    expect(columnaDeCorreccion(NOMBRE)).toBe('nombre');
  });

  it('Acta, AFORE, IMSS, Otro, Domicilio, INE y NSS solo registran el trámite; nombres del prototipo no resuelven', () => {
    for (const nombre of [
      'Corrección de Acta de Nacimiento',
      'Corrección de Datos en AFORE',
      'Regularización / Actualización de Datos ante IMSS (SINDO)',
      'Otro',
      'Corrección de Domicilio',
      'Corrección de Clave de Elector (INE)',
      'Unificación de NSS (Duplicidad / Multiplicidad)',
      'constructor',
      'toString',
    ]) {
      expect(columnaDeCorreccion(nombre)).toBeUndefined();
    }
  });
});

describe('errorDeDatoCorrecto', () => {
  it('los tipos que actualizan el expediente exigen dato_correcto (no vacío, ni solo espacios, ni null)', () => {
    for (const tipo of [CURP, RFC, NACIMIENTO, SEXO, NOMBRE]) {
      for (const dato of [undefined, null, '', '   ']) expect(errorDeDatoCorrecto(tipo, dato)).toMatch(/dato_correcto es obligatorio/);
    }
  });

  it('los demás tipos no lo exigen ni lo validan', () => {
    expect(errorDeDatoCorrecto('Otro', undefined)).toBeNull();
    expect(errorDeDatoCorrecto('Otro', null)).toBeNull();
    expect(errorDeDatoCorrecto('Corrección de Datos en AFORE', 'cualquier texto')).toBeNull();
  });

  it('valida el formato de la CURP (mayúsculas, fecha y sexo) y recorta los espacios', () => {
    expect(errorDeDatoCorrecto(CURP, 'PEPJ700517HQRRRN09')).toBeNull();
    expect(errorDeDatoCorrecto(CURP, '  PEPJ700517HQRRRN09  ')).toBeNull();
    expect(errorDeDatoCorrecto(CURP, 'CURP-MALA')).toMatch(/CURP/);
    expect(errorDeDatoCorrecto(CURP, 'pepj700517hqrrrn09')).not.toBeNull();
    expect(errorDeDatoCorrecto(CURP, 'PEPJ701317HQRRRN09')).not.toBeNull(); // mes 13
    expect(errorDeDatoCorrecto(CURP, 'PEPJ700517XQRRRN09')).not.toBeNull(); // sexo X
  });

  it('valida el formato del RFC (12 o 13 caracteres)', () => {
    expect(errorDeDatoCorrecto(RFC, 'PEPJ700517AB1')).toBeNull();
    expect(errorDeDatoCorrecto(RFC, 'PEP700517AB1')).toBeNull();
    expect(errorDeDatoCorrecto(RFC, 'RFC-MALO')).toMatch(/RFC/);
    expect(errorDeDatoCorrecto(RFC, 'PEPJ701317AB1')).not.toBeNull();
  });

  it('la fecha de nacimiento debe ser una fecha real AAAA-MM-DD', () => {
    expect(errorDeDatoCorrecto(NACIMIENTO, '1980-02-28')).toBeNull();
    expect(errorDeDatoCorrecto(NACIMIENTO, '1980-02-29')).toBeNull(); // bisiesto
    expect(errorDeDatoCorrecto(NACIMIENTO, '1981-02-29')).not.toBeNull();
    expect(errorDeDatoCorrecto(NACIMIENTO, '1980-02-30')).not.toBeNull();
    expect(errorDeDatoCorrecto(NACIMIENTO, 'Mérida, Yucatán')).not.toBeNull();
    expect(errorDeDatoCorrecto(NACIMIENTO, '28/02/1980')).not.toBeNull();
  });

  it('el sexo debe ser hombre o mujer', () => {
    expect(errorDeDatoCorrecto(SEXO, 'mujer')).toBeNull();
    expect(errorDeDatoCorrecto(SEXO, 'hombre')).toBeNull();
    expect(errorDeDatoCorrecto(SEXO, 'otro')).toMatch(/hombre/);
    expect(errorDeDatoCorrecto(SEXO, 'Mujer')).not.toBeNull();
  });

  it('el nombre solo exige texto no vacío', () => {
    expect(errorDeDatoCorrecto(NOMBRE, 'María Fernanda')).toBeNull();
  });
});
