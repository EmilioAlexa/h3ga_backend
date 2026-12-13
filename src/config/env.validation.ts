import * as Join from 'joi';

export const envValidationSchema = Join.object({
    NODE_ENV: Join.string()
        .valid('development', 'production', 'test')
        .default('development'),

    PORT: Join.number().port().default(3000),

    DATABASE_URL: Join.string().uri().required(),

    JWT_SECRET: Join.string().min(32).required(),

    JWT_EXPIRES_IN: Join.string().default('1h'),
    THROTTLE_GENERAL_LIMIT: Join.number().integer().positive().optional(),
    THROTTLE_GENERAL_TTL_SECONDS: Join.number().integer().positive().optional(),
    TRUST_PROXY: Join.string().pattern(/^(true|false|[1-9]\d{0,2})$/i).optional(),
    ALLOWED_ORIGINS: Join.string().allow('').default(''),
    SWAGGER_ENABLED: Join.string().valid('true', 'false').default('false'),
    CONTRACT_STORAGE_PROVIDER: Join.string().valid('local','s3').default('local'),
    CONTRACT_LOCAL_STORAGE_PATH: Join.string().min(1).default('./storage/contratos'),
    CONTRACT_S3_ENDPOINT: Join.string().uri().pattern(/^https:\/\//).when('CONTRACT_STORAGE_PROVIDER',{is:'s3',then:Join.required(),otherwise:Join.optional()}),
    CONTRACT_S3_REGION: Join.string().min(1).when('CONTRACT_STORAGE_PROVIDER',{is:'s3',then:Join.required(),otherwise:Join.optional()}),
    CONTRACT_S3_BUCKET: Join.string().min(1).when('CONTRACT_STORAGE_PROVIDER',{is:'s3',then:Join.required(),otherwise:Join.optional()}),
    CONTRACT_S3_ACCESS_KEY: Join.string().min(1).when('CONTRACT_STORAGE_PROVIDER',{is:'s3',then:Join.required(),otherwise:Join.optional()}),
    CONTRACT_S3_SECRET_KEY: Join.string().min(1).when('CONTRACT_STORAGE_PROVIDER',{is:'s3',then:Join.required(),otherwise:Join.optional()}),
    STORAGE_PROVIDER: Join.string().valid('local', 's3').default('local'),
    LOCAL_STORAGE_PATH: Join.string().min(1).default('./storage/evidencias'),
    MAX_FILE_SIZE_MB: Join.number().integer().min(1).max(100).default(10),
    S3_ENDPOINT: Join.string().uri().when('STORAGE_PROVIDER', {
        is: 's3', then: Join.required(), otherwise: Join.optional(),
    }),
    S3_REGION: Join.string().min(1).when('STORAGE_PROVIDER', {
        is: 's3', then: Join.required(), otherwise: Join.optional(),
    }),
    S3_BUCKET: Join.string().min(1).when('STORAGE_PROVIDER', {
        is: 's3', then: Join.required(), otherwise: Join.optional(),
    }),
    S3_ACCESS_KEY: Join.string().min(1).when('STORAGE_PROVIDER', {
        is: 's3', then: Join.required(), otherwise: Join.optional(),
    }),
    S3_SECRET_KEY: Join.string().min(1).when('STORAGE_PROVIDER', {
        is: 's3', then: Join.required(), otherwise: Join.optional(),
    }),
    // Almacenamiento de los documentos de gestión documental (src/gestion): local por omisión o DigitalOcean Spaces.
    // Las variables SPACES_* las valida con mensajes propios src/gestion/almacenamiento-documentos/storage/crear-almacen.ts.
    DOCUMENT_STORAGE_PROVIDER: Join.string().valid('local', 'spaces').default('local'),
    }).options({
    allowUnknown: true,
    abortEarly: false, 
}); 
