-- F1: agrega a tipo_documento_diagnostico los documentos de la columna «Diagnóstico de cliente» de la matriz documental (Excel) que
-- todavía no existían. Lista plana, sin lógica por servicio. Aditiva e idempotente, solo datos:
--  - Conserva los 9 tipos actuales (ids 1 a 9): los diagnósticos ya capturados siguen válidos. No se renombra ni se borra nada.
--  - «Constancia de semanas cotizadas IMSS» (id 1) y «Estado de cuenta AFORE» (id 4) ya existen: no se duplican.
--  - Agrega 6 tipos con ids explícitos 10..15 y nombre tal cual el Excel (ON CONFLICT DO NOTHING) y reajusta la secuencia.
INSERT INTO "tipo_documento_diagnostico" ("id", "nombre") VALUES
  (10, 'Acta de nacimiento certificada'),
  (11, 'CURP actualizada'),
  (12, 'Identificación oficial vigente (INE)'),
  (13, 'RFC / constancia de situación fiscal'),
  (14, 'Comprobante de domicilio reciente'),
  (15, 'Número de Seguridad Social (NSS) / constancia (uno por cada número que tenga)')
ON CONFLICT DO NOTHING;

SELECT setval(pg_get_serial_sequence('"tipo_documento_diagnostico"', 'id'), (SELECT MAX("id") FROM "tipo_documento_diagnostico"));
