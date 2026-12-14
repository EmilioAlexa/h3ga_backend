import { spawn } from 'node:child_process';
import { join } from 'node:path';

// PDF.js carga su worker fuera de Jest. Cada lote reutiliza un proceso,
// pero cada PDF conserva su propio lector y se cierra tras extraerlo.
const SCRIPT = `
const { PDFParse } = require('pdf-parse');
const partes = [];
process.stdin.on('data', (parte) => partes.push(parte)).on('end', () => {
  async function extraer() {
    const archivos = JSON.parse(Buffer.concat(partes).toString('utf8'));
    const resultados = [];
    for (const archivo of archivos) {
      const lector = new PDFParse({ data: new Uint8Array(Buffer.from(archivo, 'base64')) });
      try {
        const { pages } = await lector.getText();
        resultados.push(pages.map((pagina) => pagina.text));
      } finally {
        await lector.destroy();
      }
    }
    process.stdout.write(JSON.stringify(resultados));
  }
  extraer().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
});
`;

export function textosPorPaginaEnLote(pdfs: readonly Buffer[]): Promise<string[][]> {
  return new Promise((resolver, rechazar) => {
    const proceso = spawn(process.execPath, ['-e', SCRIPT], { cwd: join(__dirname, '..') });
    const salida: Buffer[] = [];
    const errores: Buffer[] = [];
    proceso.stdout.on('data', (parte: Buffer) => salida.push(parte));
    proceso.stderr.on('data', (parte: Buffer) => errores.push(parte));
    proceso.once('error', rechazar);
    proceso.stdin.once('error', rechazar);
    proceso.once('close', (codigo) => {
      if (codigo !== 0) {
        rechazar(new Error(`pdf-parse falló (${codigo}): ${Buffer.concat(errores).toString()}`));
        return;
      }
      try {
        resolver(JSON.parse(Buffer.concat(salida).toString('utf8')) as string[][]);
      } catch (error) {
        rechazar(error);
      }
    });
    proceso.stdin.end(JSON.stringify(pdfs.map(pdf => pdf.toString('base64'))));
  });
}

export async function textosPorPagina(pdf: Buffer): Promise<string[]> {
  const [paginas] = await textosPorPaginaEnLote([pdf]);
  return paginas;
}

export async function textoDePdf(pdf: Buffer): Promise<string> {
  return (await textosPorPagina(pdf)).join('\n');
}
