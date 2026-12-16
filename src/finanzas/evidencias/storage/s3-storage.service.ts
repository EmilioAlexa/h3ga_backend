import {
  BadRequestException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { StorageService, StoredObject } from './storage.service';

/** Private S3-compatible storage. Construction performs no network operations. */
export class S3StorageService implements StorageService {
  private readonly logger = new Logger(S3StorageService.name);
  private readonly bucket: string;
  private readonly endpoint: string;
  private readonly client: S3Client;

  constructor(config: ConfigService, client?: S3Client) {
    this.bucket = config.getOrThrow<string>('storage.s3.bucket');
    const endpoint = config.getOrThrow<string>('storage.s3.endpoint');
    this.endpoint = new URL(endpoint).href;
    if (new URL(endpoint).protocol !== 'https:') {
      throw new Error(
        'El almacenamiento S3 privado requiere un endpoint HTTPS',
      );
    }
    this.client =
      client ??
      new S3Client({
        endpoint,
        region: config.getOrThrow<string>('storage.s3.region'),
        credentials: {
          accessKeyId: config.getOrThrow<string>('storage.s3.accessKey'),
          secretAccessKey: config.getOrThrow<string>('storage.s3.secretKey'),
        },
      });
  }

  async save(buffer: Buffer, contentType: string): Promise<string> {
    const extension =
      contentType === 'application/pdf'
        ? '.pdf'
        : contentType === 'image/jpeg'
          ? '.jpg'
          : contentType === 'image/png'
            ? '.png'
            : null;
    if (!extension)
      throw new BadRequestException('Tipo de archivo no permitido');
    const key = `${randomUUID()}${extension}`;
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: buffer,
          ContentType: contentType,
          ACL: 'private',
          CacheControl: 'private, no-store',
        }),
      );
    } catch (error) {
      try {
        await this.client.send(
          new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
        );
      } catch {
        this.logger.error(`Limpieza S3 pendiente para objeto privado ${key}`);
      }
      throw error;
    }
    return key;
  }

  async exists(key: string): Promise<boolean> {
    this.assertKey(key);
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return true;
    } catch (error) {
      if (this.isNotFound(error)) return false;
      throw error;
    }
  }

  async get(key: string): Promise<StoredObject> {
    this.assertKey(key);
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (
        !(object.Body instanceof Readable) ||
        object.ContentLength === undefined
      ) {
        throw new InternalServerErrorException(
          'El almacenamiento no devolvió un archivo válido',
        );
      }
      return { stream: object.Body, size: object.ContentLength };
    } catch (error) {
      if (this.isNotFound(error))
        throw new NotFoundException('Archivo no encontrado');
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    this.assertKey(key);
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  async deletionScope(key: string): Promise<string> {
    this.assertKey(key);
    return `s3:${this.endpoint}:${this.bucket}`;
  }

  async purge(key: string): Promise<void> {
    this.assertKey(key);
    const options = { abortSignal: AbortSignal.timeout(12_000) };
    const versioning = await this.client.send(
      new GetBucketVersioningCommand({ Bucket: this.bucket }), options,
    );
    if (versioning.Status || versioning.MFADelete) {
      throw new Error('El bucket tiene versionado o protección de borrado');
    }
    const result = await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }), options,
    );
    if (result.DeleteMarker || result.VersionId) {
      throw new Error('El objeto puede conservar versiones en S3');
    }
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }), options);
    } catch (error) {
      if (this.isNotFound(error)) return;
      throw error;
    }
    throw new Error('El archivo sigue disponible en S3');
  }

  private assertKey(key: string): void {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png)$/i.test(
        key,
      )
    ) {
      throw new BadRequestException('Identificador de archivo no válido');
    }
  }

  private isNotFound(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      '$metadata' in error &&
      (error as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode === 404
    );
  }
}
