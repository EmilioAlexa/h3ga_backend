-- Siembra los catálogos que usa la API de Isaac y que este repo no sembraba, con los MISMOS ids que en su
-- backend (db/migrations/202610301007_semillas_catalogos.sql, 202611111000_f1_guardado_por_pasos.sql y
-- 202611131000_tipos_documento_correcciones.sql del repo Isaac-Hernandez-A/h3ga-backend). Su API envía y
-- guarda estos ids (tipo_documento_id, etapa_id, objetivo_id...), así que deben coincidir exactamente.
--
-- Solo agrega: INSERT ... ON CONFLICT (id) DO NOTHING con ids explícitos y, al final de cada tabla, un setval
-- de su secuencia a MAX(id) para que los INSERT sin id no choquen. Es idempotente.
-- No toca roles, tipos_asesor, estatus_tramite, objetivo_modalidad_10/40, tipo_documento_diagnostico ni la
-- descripción de estatus_tramite (se deciden aparte).
--
-- etapas_proceso: id (1 a 16) y numero_paso (0 a 15) son cosas distintas.

-- Guarda: si una tabla ya tiene el mismo nombre con otro id, o el mismo id con otro nombre, los ids de este
-- repo y los de la API de Isaac divergirían (y en tablas sin UNIQUE se duplicarían valores). En ese caso
-- aborta con un mensaje claro para reconciliarlo a mano antes de sembrar. Filas extra con otros ids y otros
-- nombres no son conflicto.
DO $$
DECLARE
  conflictos BIGINT;
  detalle TEXT := '';
BEGIN
  SELECT count(*) INTO conflictos FROM "afore" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Azteca'),
    (2, 'Profuturo'),
    (3, 'Citibanamex'),
    (4, 'Coppel'),
    (5, 'Inbursa'),
    (6, 'Invercap'),
    (7, 'PENSIONISSSTE'),
    (8, 'Principal'),
    (9, 'Sura'),
    (10, 'XXI Banorte')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' afore (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "regimen_principal" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'IMSS'),
    (2, 'ISSSTE'),
    (3, 'Mixto IMSS-ISSSTE'),
    (4, 'Independiente'),
    (5, 'No determinado')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' regimen_principal (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "ley_probable" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Ley 73'),
    (2, 'Ley 97'),
    (3, 'Décimo Transitorio ISSSTE'),
    (4, 'Cuenta Individual ISSSTE'),
    (5, 'Mixto/revisar'),
    (6, 'No determinado')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' ley_probable (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "etapas_proceso" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 0, 'Diagnóstico inicial'),
    (2, 1, 'Diagnóstico especializado'),
    (3, 2, 'Corrección de datos personales'),
    (4, 3, 'Unificación de NSS'),
    (5, 4, 'Aclaración/recuperación de semanas'),
    (6, 5, 'Estrategia Modalidad 10'),
    (7, 6, 'Estrategia Modalidad 40'),
    (8, 7, 'Modalidad 40 retroactiva'),
    (9, 8, 'IMSS-ISSSTE/doble pensión'),
    (10, 9, 'Unificación AFORE/cuentas'),
    (11, 10, 'SAR 92'),
    (12, 11, 'Solicitud de pensión'),
    (13, 12, 'Negativa de pensión/recuperación de recursos'),
    (14, 13, 'Juicio/Jurisdicción'),
    (15, 14, 'Cobranza Final'),
    (16, 15, 'Finalización')
  ) AS s(id, numero_paso, nombre)
  WHERE (s.id = e.id AND (s.numero_paso <> e.numero_paso OR s.nombre <> e.nombre))
     OR (s.numero_paso = e.numero_paso AND s.id <> e.id)
     OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' etapas_proceso (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "tipo_documento" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Acta de Nacimiento'),
    (2, 'CURP'),
    (3, 'INE'),
    (4, 'Comprobante de Domicilio'),
    (5, 'RFC'),
    (6, 'Constancia de Semanas Cotizadas (IMSS)'),
    (7, 'Reporte de semanas cotizadas'),
    (8, 'Estado de Cuenta AFORE'),
    (9, 'Historial Laboral / Reporte Detallado IMSS'),
    (10, 'Comprobantes de pagos Modalidad 10'),
    (11, 'Comprobantes de pagos Modalidad 40 / 40 retroactivo'),
    (12, 'Resoluciones, Negativas o Trámites Previos'),
    (13, 'Recibos de Nómina / Constancias Laborales'),
    (14, 'Semanas ISSSTE / Constancia de Portabilidad'),
    (15, 'Certificación de regularización y/o corrección de datos personales del asegurado (IMSS)'),
    (16, 'Constancia de Aclaración de Semanas Cotizadas (IMSS)'),
    (17, 'Solicitud de Reintegro de Recursos (AFORE)')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' tipo_documento (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "tipo_correccion" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Corrección de CURP'),
    (2, 'Corrección de RFC'),
    (3, 'Corrección de Acta de Nacimiento'),
    (4, 'Corrección de Nombre y/o Apellidos'),
    (5, 'Corrección de Fecha o Lugar de Nacimiento'),
    (6, 'Corrección de Sexo / Género'),
    (7, 'Unificación de NSS (Duplicidad / Multiplicidad)'),
    (8, 'Corrección de Datos en AFORE'),
    (9, 'Regularización / Actualización de Datos ante IMSS (SINDO)'),
    (10, 'Corrección de Domicilio'),
    (11, 'Corrección de Clave de Elector (INE)'),
    (12, 'Otro')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' tipo_correccion (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "estrategia_recomendada_tipo" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Pensionarse sin cambios'),
    (2, 'Solicitar recuperación/aclaración de semanas'),
    (3, 'Corregir datos personales o NSS'),
    (4, 'Inscribirse a Modalidad 10'),
    (5, 'Inscribirse a Modalidad 40'),
    (6, 'Inscribirse a Modalidad 40 con pago retroactivo'),
    (7, 'Reingresar o regularizar Modalidad 40'),
    (8, 'Esperar y seguir cotizando con patrón'),
    (9, 'Estrategia mixta'),
    (10, 'No se recomienda realizar aportación adicional'),
    (11, 'Otro')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' estrategia_recomendada_tipo (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "objetivo_diagnostico" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Pensionarse lo antes posible'),
    (2, 'Maximizar pensión mensual'),
    (3, 'Negativa de pensión'),
    (4, 'Recuperar semanas no reconocidas'),
    (5, 'Reactivar conservación de derechos'),
    (6, 'Mejorar salario promedio'),
    (7, 'Evaluar Modalidad 40'),
    (8, 'Evaluar Modalidad 10 / trabajador independiente'),
    (9, 'Evaluar pago retroactivo de Modalidad 40'),
    (10, 'Regularizar historial IMSS'),
    (11, 'Determinar si conviene seguir trabajando'),
    (12, 'Otro')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' objetivo_diagnostico (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "tipo_inconsistencia_detectada" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Hay periodos laborados no reconocidos'),
    (2, 'Hay duplicidad de NSS'),
    (3, 'Hay homonimia o datos personales incorrectos'),
    (4, 'Hay semanas descontadas sin explicación clara'),
    (5, 'Hay periodos con salario menor al real'),
    (6, 'Hay patrón desaparecido o sin registros completos'),
    (7, 'Hay posible portabilidad ISSSTE-IMSS'),
    (8, 'No se detectan inconsistencias relevantes'),
    (9, 'Otro')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' tipo_inconsistencia_detectada (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "tipo_gestion_recuperacion" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Aclaración de semanas cotizadas ante IMSS'),
    (2, 'Recuperación de semanas cotizadas ante PNT'),
    (3, 'Corrección de datos personales'),
    (4, 'Unificación de NSS'),
    (5, 'Revisión de semanas descontadas'),
    (6, 'Búsqueda de evidencia patronal'),
    (7, 'Portabilidad ISSSTE-IMSS'),
    (8, 'Otro')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' tipo_gestion_recuperacion (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "tipo_evidencia_recuperacion" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Recibos de nómina'),
    (2, 'Constancias laborales'),
    (3, 'Hojas rosas / avisos afiliatorios'),
    (4, 'Estados de cuenta AFORE / SAR'),
    (5, 'Contratos laborales'),
    (6, 'Credenciales o documentos del patrón'),
    (7, 'Declaraciones fiscales o comprobantes de pago'),
    (8, 'Otro')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' tipo_evidencia_recuperacion (%s fila(s));', conflictos);
  END IF;
  SELECT count(*) INTO conflictos FROM "objetivo_especifico_inicial" e
  WHERE EXISTS (SELECT 1 FROM (VALUES
    (1, 'Corrección de datos personales'),
    (2, 'Unificación de NSS'),
    (3, 'Aclaración/Recuperación de Semanas'),
    (4, 'Modalidad 10'),
    (5, 'Modalidad 40'),
    (6, 'Modalidad 40 retroactiva'),
    (7, 'IMSS-ISSSTE/Portabilidad'),
    (8, 'Unificación AFORE/cuentas'),
    (9, 'SAR92/Recursos'),
    (10, 'Solicitud de pensión'),
    (11, 'Negativa de pensión/recuperación de recursos'),
    (12, 'Juicio y jurisdicción')
  ) AS s(id, nombre)
  WHERE (s.id = e.id AND s.nombre <> e.nombre) OR (s.nombre = e.nombre AND s.id <> e.id));
  IF conflictos > 0 THEN
    detalle := detalle || format(' objetivo_especifico_inicial (%s fila(s));', conflictos);
  END IF;
  IF detalle <> '' THEN
    RAISE EXCEPTION 'No se pueden sembrar los catálogos: hay filas con el mismo nombre y otro id (o el mismo id y otro nombre) en:%. Reconcilia esas tablas con los ids de la API de Isaac y vuelve a ejecutar la migración.', detalle;
  END IF;
END
$$;

-- afore: 10 filas.
INSERT INTO "afore" ("id", "nombre") VALUES
  (1, 'Azteca'),
  (2, 'Profuturo'),
  (3, 'Citibanamex'),
  (4, 'Coppel'),
  (5, 'Inbursa'),
  (6, 'Invercap'),
  (7, 'PENSIONISSSTE'),
  (8, 'Principal'),
  (9, 'Sura'),
  (10, 'XXI Banorte')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"afore"', 'id'), (SELECT MAX("id") FROM "afore"));

-- regimen_principal: 5 filas.
INSERT INTO "regimen_principal" ("id", "nombre") VALUES
  (1, 'IMSS'),
  (2, 'ISSSTE'),
  (3, 'Mixto IMSS-ISSSTE'),
  (4, 'Independiente'),
  (5, 'No determinado')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"regimen_principal"', 'id'), (SELECT MAX("id") FROM "regimen_principal"));

-- ley_probable: 6 filas.
INSERT INTO "ley_probable" ("id", "nombre") VALUES
  (1, 'Ley 73'),
  (2, 'Ley 97'),
  (3, 'Décimo Transitorio ISSSTE'),
  (4, 'Cuenta Individual ISSSTE'),
  (5, 'Mixto/revisar'),
  (6, 'No determinado')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"ley_probable"', 'id'), (SELECT MAX("id") FROM "ley_probable"));

-- etapas_proceso: 16 filas.
INSERT INTO "etapas_proceso" ("id", "numero_paso", "nombre") VALUES
  (1, 0, 'Diagnóstico inicial'),
  (2, 1, 'Diagnóstico especializado'),
  (3, 2, 'Corrección de datos personales'),
  (4, 3, 'Unificación de NSS'),
  (5, 4, 'Aclaración/recuperación de semanas'),
  (6, 5, 'Estrategia Modalidad 10'),
  (7, 6, 'Estrategia Modalidad 40'),
  (8, 7, 'Modalidad 40 retroactiva'),
  (9, 8, 'IMSS-ISSSTE/doble pensión'),
  (10, 9, 'Unificación AFORE/cuentas'),
  (11, 10, 'SAR 92'),
  (12, 11, 'Solicitud de pensión'),
  (13, 12, 'Negativa de pensión/recuperación de recursos'),
  (14, 13, 'Juicio/Jurisdicción'),
  (15, 14, 'Cobranza Final'),
  (16, 15, 'Finalización')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"etapas_proceso"', 'id'), (SELECT MAX("id") FROM "etapas_proceso"));

-- tipo_documento: 17 filas.
INSERT INTO "tipo_documento" ("id", "nombre") VALUES
  (1, 'Acta de Nacimiento'),
  (2, 'CURP'),
  (3, 'INE'),
  (4, 'Comprobante de Domicilio'),
  (5, 'RFC'),
  (6, 'Constancia de Semanas Cotizadas (IMSS)'),
  (7, 'Reporte de semanas cotizadas'),
  (8, 'Estado de Cuenta AFORE'),
  (9, 'Historial Laboral / Reporte Detallado IMSS'),
  (10, 'Comprobantes de pagos Modalidad 10'),
  (11, 'Comprobantes de pagos Modalidad 40 / 40 retroactivo'),
  (12, 'Resoluciones, Negativas o Trámites Previos'),
  (13, 'Recibos de Nómina / Constancias Laborales'),
  (14, 'Semanas ISSSTE / Constancia de Portabilidad'),
  (15, 'Certificación de regularización y/o corrección de datos personales del asegurado (IMSS)'),
  (16, 'Constancia de Aclaración de Semanas Cotizadas (IMSS)'),
  (17, 'Solicitud de Reintegro de Recursos (AFORE)')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"tipo_documento"', 'id'), (SELECT MAX("id") FROM "tipo_documento"));

-- tipo_correccion: 12 filas.
INSERT INTO "tipo_correccion" ("id", "nombre") VALUES
  (1, 'Corrección de CURP'),
  (2, 'Corrección de RFC'),
  (3, 'Corrección de Acta de Nacimiento'),
  (4, 'Corrección de Nombre y/o Apellidos'),
  (5, 'Corrección de Fecha o Lugar de Nacimiento'),
  (6, 'Corrección de Sexo / Género'),
  (7, 'Unificación de NSS (Duplicidad / Multiplicidad)'),
  (8, 'Corrección de Datos en AFORE'),
  (9, 'Regularización / Actualización de Datos ante IMSS (SINDO)'),
  (10, 'Corrección de Domicilio'),
  (11, 'Corrección de Clave de Elector (INE)'),
  (12, 'Otro')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"tipo_correccion"', 'id'), (SELECT MAX("id") FROM "tipo_correccion"));

-- estrategia_recomendada_tipo: 11 filas.
INSERT INTO "estrategia_recomendada_tipo" ("id", "nombre") VALUES
  (1, 'Pensionarse sin cambios'),
  (2, 'Solicitar recuperación/aclaración de semanas'),
  (3, 'Corregir datos personales o NSS'),
  (4, 'Inscribirse a Modalidad 10'),
  (5, 'Inscribirse a Modalidad 40'),
  (6, 'Inscribirse a Modalidad 40 con pago retroactivo'),
  (7, 'Reingresar o regularizar Modalidad 40'),
  (8, 'Esperar y seguir cotizando con patrón'),
  (9, 'Estrategia mixta'),
  (10, 'No se recomienda realizar aportación adicional'),
  (11, 'Otro')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"estrategia_recomendada_tipo"', 'id'), (SELECT MAX("id") FROM "estrategia_recomendada_tipo"));

-- objetivo_diagnostico: 12 filas.
INSERT INTO "objetivo_diagnostico" ("id", "nombre") VALUES
  (1, 'Pensionarse lo antes posible'),
  (2, 'Maximizar pensión mensual'),
  (3, 'Negativa de pensión'),
  (4, 'Recuperar semanas no reconocidas'),
  (5, 'Reactivar conservación de derechos'),
  (6, 'Mejorar salario promedio'),
  (7, 'Evaluar Modalidad 40'),
  (8, 'Evaluar Modalidad 10 / trabajador independiente'),
  (9, 'Evaluar pago retroactivo de Modalidad 40'),
  (10, 'Regularizar historial IMSS'),
  (11, 'Determinar si conviene seguir trabajando'),
  (12, 'Otro')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"objetivo_diagnostico"', 'id'), (SELECT MAX("id") FROM "objetivo_diagnostico"));

-- tipo_inconsistencia_detectada: 9 filas.
INSERT INTO "tipo_inconsistencia_detectada" ("id", "nombre") VALUES
  (1, 'Hay periodos laborados no reconocidos'),
  (2, 'Hay duplicidad de NSS'),
  (3, 'Hay homonimia o datos personales incorrectos'),
  (4, 'Hay semanas descontadas sin explicación clara'),
  (5, 'Hay periodos con salario menor al real'),
  (6, 'Hay patrón desaparecido o sin registros completos'),
  (7, 'Hay posible portabilidad ISSSTE-IMSS'),
  (8, 'No se detectan inconsistencias relevantes'),
  (9, 'Otro')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"tipo_inconsistencia_detectada"', 'id'), (SELECT MAX("id") FROM "tipo_inconsistencia_detectada"));

-- tipo_gestion_recuperacion: 8 filas.
INSERT INTO "tipo_gestion_recuperacion" ("id", "nombre") VALUES
  (1, 'Aclaración de semanas cotizadas ante IMSS'),
  (2, 'Recuperación de semanas cotizadas ante PNT'),
  (3, 'Corrección de datos personales'),
  (4, 'Unificación de NSS'),
  (5, 'Revisión de semanas descontadas'),
  (6, 'Búsqueda de evidencia patronal'),
  (7, 'Portabilidad ISSSTE-IMSS'),
  (8, 'Otro')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"tipo_gestion_recuperacion"', 'id'), (SELECT MAX("id") FROM "tipo_gestion_recuperacion"));

-- tipo_evidencia_recuperacion: 8 filas.
INSERT INTO "tipo_evidencia_recuperacion" ("id", "nombre") VALUES
  (1, 'Recibos de nómina'),
  (2, 'Constancias laborales'),
  (3, 'Hojas rosas / avisos afiliatorios'),
  (4, 'Estados de cuenta AFORE / SAR'),
  (5, 'Contratos laborales'),
  (6, 'Credenciales o documentos del patrón'),
  (7, 'Declaraciones fiscales o comprobantes de pago'),
  (8, 'Otro')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"tipo_evidencia_recuperacion"', 'id'), (SELECT MAX("id") FROM "tipo_evidencia_recuperacion"));

-- objetivo_especifico_inicial: 12 filas.
INSERT INTO "objetivo_especifico_inicial" ("id", "nombre") VALUES
  (1, 'Corrección de datos personales'),
  (2, 'Unificación de NSS'),
  (3, 'Aclaración/Recuperación de Semanas'),
  (4, 'Modalidad 10'),
  (5, 'Modalidad 40'),
  (6, 'Modalidad 40 retroactiva'),
  (7, 'IMSS-ISSSTE/Portabilidad'),
  (8, 'Unificación AFORE/cuentas'),
  (9, 'SAR92/Recursos'),
  (10, 'Solicitud de pensión'),
  (11, 'Negativa de pensión/recuperación de recursos'),
  (12, 'Juicio y jurisdicción')
ON CONFLICT ("id") DO NOTHING;
SELECT setval(pg_get_serial_sequence('"objetivo_especifico_inicial"', 'id'), (SELECT MAX("id") FROM "objetivo_especifico_inicial"));
