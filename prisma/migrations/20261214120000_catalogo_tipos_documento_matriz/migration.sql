-- Catálogo de tipos de documento del expediente alineado con la matriz documental (Excel «Matriz documental», 47 documentos).
-- Aditiva e idempotente, solo datos: sin cambios de esquema y sin borrar filas (los documentos ya subidos conservan su tipo).
-- 1) Renombra los 10 tipos equivalentes a una fila de la matriz (mismos ids); cada UPDATE solo aplica si el nombre sigue siendo el de la semilla.
-- 2) Agrega los 37 tipos que faltan con ids explícitos 18..54 y nombre tal cual el Excel (ON CONFLICT DO NOTHING).
-- 3) Reajusta la secuencia. Los tipos que no están en la matriz (ids 7, 10, 11, 12, 14, 16 y 17) NO se tocan aquí: el backend los oculta del
--    catálogo seleccionable con una lista en código (la tabla no tiene columna de activo).

UPDATE "tipo_documento" SET "nombre" = 'Acta de nacimiento certificada' WHERE "id" = 1 AND "nombre" = 'Acta de Nacimiento';
UPDATE "tipo_documento" SET "nombre" = 'CURP actualizada' WHERE "id" = 2 AND "nombre" = 'CURP';
UPDATE "tipo_documento" SET "nombre" = 'Identificación oficial vigente (INE)' WHERE "id" = 3 AND "nombre" = 'INE';
UPDATE "tipo_documento" SET "nombre" = 'RFC / constancia de situación fiscal' WHERE "id" = 5 AND "nombre" = 'RFC';
UPDATE "tipo_documento" SET "nombre" = 'Comprobante de domicilio reciente' WHERE "id" = 4 AND "nombre" = 'Comprobante de Domicilio';
UPDATE "tipo_documento" SET "nombre" = 'Constancia de semanas cotizadas IMSS' WHERE "id" = 6 AND "nombre" = 'Constancia de Semanas Cotizadas (IMSS)';
UPDATE "tipo_documento" SET "nombre" = 'Estado de cuenta AFORE reciente' WHERE "id" = 8 AND "nombre" = 'Estado de Cuenta AFORE';
UPDATE "tipo_documento" SET "nombre" = 'Historial laboral /contratos laborales/ fechas de alta y baja' WHERE "id" = 9 AND "nombre" = 'Historial Laboral / Reporte Detallado IMSS';
UPDATE "tipo_documento" SET "nombre" = 'Recibos de nómina / talones de pago/hojas liquidación-finiquito' WHERE "id" = 13 AND "nombre" = 'Recibos de Nómina / Constancias Laborales';
UPDATE "tipo_documento" SET "nombre" = 'Certificación de regularización de datos personales' WHERE "id" = 15 AND "nombre" = 'Certificación de regularización y/o corrección de datos personales del asegurado (IMSS)';

INSERT INTO "tipo_documento" ("id", "nombre") VALUES
  (18, 'Número de Seguridad Social (NSS) / constancia (uno por cada número que tenga)'),
  (19, 'Acta de matrimonio / constancia concubinato'),
  (20, 'Actas de nacimiento de beneficiarios'),
  (21, 'Comprobante de domicilio (dueño de la casa)'),
  (22, 'Hojas únicas de servicios ISSSTE /Historial laboral ISSSTE'),
  (23, 'Estados de cuenta bancarios / CLABE a nombre del titular'),
  (24, 'Comprobantes SAR 92: SAR-02, SAR-03, SAR-04, banco o talones'),
  (25, 'Resolución de pensión'),
  (26, 'Negativa de pensión emitida por IMSS/ISSSTE'),
  (27, 'Constancia de baja del régimen obligatorio/aviso de baja del IMSS'),
  (28, 'Documentos que acrediten identidad divergente / homonimia/familiar fallecido'),
  (29, 'Acta de defunción'),
  (30, 'Poder notarial / carta poder / acreditación de representación'),
  (31, 'Dictámenes, laudos, sentencias y constancias de notificación'),
  (32, 'E.firma / archivos .cer, .key y contraseña (cuando el trámite digital lo exige)'),
  (33, 'Expediente Electrónico Único del ISSSTE'),
  (34, 'Expediente de identificación AFORE'),
  (35, 'Presupuesto inicial de mejora'),
  (36, 'Carta bajo protesta sobre mejoras / mano de obra'),
  (37, 'Fotografías de la vivienda'),
  (38, 'Líneas de captura'),
  (39, 'SolIcitud de corrección de datos (IMSS-OS-012)'),
  (40, 'Constancia de periodos reconocidos IMSS/ISSSTE'),
  (41, 'Solicitud de unificación de cuentas'),
  (42, 'Solicitud de disposición de recursos'),
  (43, 'Carta libranza'),
  (44, 'Cuestionario de perfil financiero'),
  (45, 'Cuestionario de salud'),
  (46, 'Documento de diagnóstico inicial'),
  (47, 'Documento de diagnóstico especializado'),
  (48, 'Proyección pensionaria'),
  (49, 'Contrato'),
  (50, 'Pagaré'),
  (51, 'Comprobante de pago de servicios H3GA'),
  (52, 'Comprobante despósito bancario'),
  (53, 'Escrito libre del cliente'),
  (54, 'Formato interno Modalidad 10')
ON CONFLICT DO NOTHING;

SELECT setval(pg_get_serial_sequence('"tipo_documento"', 'id'), (SELECT MAX("id") FROM "tipo_documento"));
