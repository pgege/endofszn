import type { RoutingStore } from './edge';
import type { FileStore } from './storage';

/**
 * The AWS adapters: S3 for built storefronts and caches, the CloudFront KeyValueStore the edge routes by, and
 * CodeArtifact tokens for installing packages. The SDK is loaded when an adapter is first used, so local development
 * (folders and a JSON file) never needs it; index.ts lists the packages.
 */

interface Client {
  send(command: unknown): Promise<Record<string, unknown>>;
}
type ClientClass = new (config: Record<string, unknown>) => Client;
type CommandClass = new (input: Record<string, unknown>) => unknown;

const load = <T>(name: string): Promise<T> => import(name) as Promise<T>;

const errorName = (error: unknown) => (error as { name?: string }).name;
const statusOf = (error: unknown) => (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

interface S3Module {
  S3Client: ClientClass;
  GetObjectCommand: CommandClass;
  PutObjectCommand: CommandClass;
  HeadObjectCommand: CommandClass;
}

export class S3FileStore implements FileStore {
  private sdk?: Promise<{ client: Client; module: S3Module }>;

  constructor(
    private readonly bucket: string,
    private readonly region: string,
  ) {}

  async get(key: string): Promise<Buffer | null> {
    const { client, module } = await this.connect();
    try {
      const response = await client.send(new module.GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return Buffer.from(await (response.Body as { transformToByteArray(): Promise<Uint8Array> }).transformToByteArray());
    } catch (error) {
      if (errorName(error) === 'NoSuchKey') return null;
      throw error;
    }
  }

  async put(key: string, body: Buffer | string, contentType: string, cacheControl?: string): Promise<void> {
    const { client, module } = await this.connect();
    await client.send(new module.PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, CacheControl: cacheControl }));
  }

  async has(key: string): Promise<boolean> {
    const { client, module } = await this.connect();
    try {
      await client.send(new module.HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (error) {
      if (errorName(error) === 'NotFound' || statusOf(error) === 404) return false;
      throw error;
    }
  }

  private connect() {
    this.sdk ??= load<S3Module>('@aws-sdk/client-s3').then(module => ({ module, client: new module.S3Client({ region: this.region }) }));
    return this.sdk;
  }
}

interface KeyValueStoreModule {
  CloudFrontKeyValueStoreClient: ClientClass;
  GetKeyCommand: CommandClass;
  PutKeyCommand: CommandClass;
  DeleteKeyCommand: CommandClass;
  DescribeKeyValueStoreCommand: CommandClass;
}

const isConflict = (error: unknown) => errorName(error) === 'ConflictException' || statusOf(error) === 412;

/** The edge's KeyValueStore. Writes carry the store's ETag; a concurrent write makes one retry with the new one. */
export class KeyValueStoreRouting implements RoutingStore {
  private sdk?: Promise<{ client: Client; module: KeyValueStoreModule }>;

  constructor(private readonly arn: string) {}

  async get(key: string): Promise<string | null> {
    const { client, module } = await this.connect();
    try {
      return ((await client.send(new module.GetKeyCommand({ KvsARN: this.arn, Key: key }))).Value as string | undefined) ?? null;
    } catch (error) {
      if (errorName(error) === 'ResourceNotFoundException') return null;
      throw error;
    }
  }

  async put(key: string, value: string): Promise<void> {
    const { client, module } = await this.connect();
    await this.withEtag(async etag => void (await client.send(new module.PutKeyCommand({ KvsARN: this.arn, Key: key, Value: value, IfMatch: etag }))));
  }

  async delete(key: string): Promise<void> {
    if ((await this.get(key)) === null) return;
    const { client, module } = await this.connect();
    await this.withEtag(async etag => void (await client.send(new module.DeleteKeyCommand({ KvsARN: this.arn, Key: key, IfMatch: etag }))));
  }

  /** Each attempt reads the current ETag, so a conflict means another write landed in between; try again with it. */
  private async withEtag(work: (etag: string) => Promise<void>): Promise<void> {
    const { client, module } = await this.connect();
    for (let attempt = 0; ; attempt++) {
      const { ETag } = (await client.send(new module.DescribeKeyValueStoreCommand({ KvsARN: this.arn }))) as { ETag?: string };
      try {
        return await work(ETag!);
      } catch (error) {
        if (!isConflict(error) || attempt >= 4) throw error;
      }
    }
  }

  private connect() {
    // The KeyValueStore API is signed with SigV4a, which the SDK adds when this package is loaded.
    this.sdk ??= load<unknown>('@aws-sdk/signature-v4a')
      .then(() => load<KeyValueStoreModule>('@aws-sdk/client-cloudfront-keyvaluestore'))
      .then(module => ({ module, client: new module.CloudFrontKeyValueStoreClient({ region: 'us-east-1' }) }));
    return this.sdk;
  }
}

interface CodeArtifactModule {
  CodeartifactClient: ClientClass;
  GetAuthorizationTokenCommand: CommandClass;
}

const TOKEN_SECONDS = 12 * 3600;
/** A token is renewed when it has less than this left, so no install outlives it. */
const RENEW_BEFORE_MS = 8 * 3600_000;

/** Short-lived tokens for the CodeArtifact npm registry, the only registry sandboxes reach on AWS. */
export class CodeArtifactTokens {
  private client?: Promise<{ client: Client; module: CodeArtifactModule }>;
  private token?: { value: string; expires: number };

  constructor(private readonly options: { domain: string; owner?: string; region: string }) {}

  async get(): Promise<string> {
    if (!this.token || this.token.expires - Date.now() < RENEW_BEFORE_MS) {
      this.client ??= load<CodeArtifactModule>('@aws-sdk/client-codeartifact').then(module => ({ module, client: new module.CodeartifactClient({ region: this.options.region }) }));
      const { client, module } = await this.client;
      const result = (await client.send(new module.GetAuthorizationTokenCommand({ domain: this.options.domain, domainOwner: this.options.owner || undefined, durationSeconds: TOKEN_SECONDS }))) as {
        authorizationToken?: string;
        expiration?: Date;
      };
      this.token = { value: result.authorizationToken!, expires: result.expiration?.getTime() ?? Date.now() + TOKEN_SECONDS * 1000 };
    }
    return this.token.value;
  }
}
