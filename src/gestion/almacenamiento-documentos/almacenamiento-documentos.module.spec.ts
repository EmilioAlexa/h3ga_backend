import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AlmacenamientoDocumentosModule } from './almacenamiento-documentos.module';
import { DocumentStorageService } from './document-storage.service';

@Module({ imports: [AlmacenamientoDocumentosModule], providers: [{ provide: 'lector', useFactory: (storage: DocumentStorageService) => storage, inject: [DocumentStorageService] }], exports: ['lector'] })
class LectorModule {}

@Module({ imports: [AlmacenamientoDocumentosModule], providers: [{ provide: 'escritor', useFactory: (storage: DocumentStorageService) => storage, inject: [DocumentStorageService] }], exports: ['escritor'] })
class EscritorModule {}

describe('AlmacenamientoDocumentosModule', () => {
  it('comparte una sola instancia entre módulos consumidores', async () => {
    const modulo = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ storage: { localPath: './storage/evidencias' } })] }), LectorModule, EscritorModule],
    }).compile();
    try {
      expect(modulo.get('lector')).toBe(modulo.get('escritor'));
      expect(modulo.get('lector')).toBe(modulo.get(DocumentStorageService));
    } finally {
      await modulo.close();
    }
  });
});
