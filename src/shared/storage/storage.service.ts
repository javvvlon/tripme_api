import { randomUUID } from 'node:crypto'
import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import {
  CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client,
} from '@aws-sdk/client-s3'
import type { _Object } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif'] as const

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

export const SIGNED_URL_TTL_SECONDS = 300

export type StorageBucket = 'public' | 'private'

export interface ISignedUrl {
  url: string
  expires_at: string
}

export interface IStoredObject {
  path: string
  size: number
}

export interface IStoredFile {
  url: string
  path: string
  title: string
  folder_id: string | null
  size: number
  uploaded_at: string | null
}

export interface IUploadLimits {
  allowed?: readonly string[]
  maxBytes?: number
}

export interface IUploadedFile {
  buffer: Buffer
  mimetype: string
  originalname: string
  size: number
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name)

  private readonly bucket = process.env.SUPABASE_BUCKET ?? 'tripme_content'
  private readonly privateBucket = process.env.SUPABASE_PRIVATE_BUCKET ?? 'tripme_documents'
  private readonly endpoint = process.env.SUPABASE_S3_ENDPOINT
  private readonly signingEndpoint = process.env.SUPABASE_S3_PUBLIC_ENDPOINT?.trim() || process.env.SUPABASE_S3_ENDPOINT
  private readonly region = process.env.SUPABASE_S3_REGION ?? 'ap-southeast-1'
  private readonly accessKeyId = process.env.SUPABASE_S3_ACCESS_KEY_ID
  private readonly secretAccessKey = process.env.SUPABASE_S3_SECRET_ACCESS_KEY

  private client: S3Client | null = null
  private signer: S3Client | null = null

  private get publicOrigin(): string | null {
    if (process.env.SUPABASE_URL) return process.env.SUPABASE_URL.replace(/\/$/, '')

    const ref = /postgres\.([a-z0-9]+):/.exec(process.env.DATABASE_URL ?? '')?.[1]

    return ref ? `https://${ref}.supabase.co` : null
  }

  get configured(): boolean {
    return Boolean(this.endpoint && this.accessKeyId && this.secretAccessKey && this.publicOrigin)
  }

  get privateConfigured(): boolean {
    return Boolean(this.endpoint && this.accessKeyId && this.secretAccessKey)
  }

  bucketName(bucket: StorageBucket): string {
    return bucket === 'private' ? this.privateBucket : this.bucket
  }

  publicUrlOf(path: string, bucket: StorageBucket): string | null {
    const origin = this.publicOrigin

    return origin ? `${origin}/storage/v1/object/public/${this.bucketName(bucket)}/${path}` : null
  }

  private s3(): S3Client {
    if (this.client) return this.client

    if (!this.endpoint || !this.accessKeyId || !this.secretAccessKey) {
      throw new ServiceUnavailableException(
        'File storage is not configured — see SUPABASE_S3_ACCESS_KEY_ID',
      )
    }

    this.client = new S3Client({
      endpoint: this.endpoint,
      region: this.region,
      credentials: { accessKeyId: this.accessKeyId, secretAccessKey: this.secretAccessKey },
      forcePathStyle: true,
    })

    return this.client
  }

  private presigner(): S3Client {
    if (this.signer) return this.signer

    this.signer = new S3Client({
      endpoint: this.signingEndpoint,
      region: this.region,
      credentials: { accessKeyId: this.accessKeyId!, secretAccessKey: this.secretAccessKey! },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    })

    return this.signer
  }

  async upload(
    file: IUploadedFile,
    folder = 'content',
    limits: IUploadLimits = {},
  ): Promise<{ url: string, path: string }> {
    accept(file, limits)

    if (!this.configured) {
      throw new ServiceUnavailableException(
        'File storage is not configured — see SUPABASE_S3_ACCESS_KEY_ID in .env',
      )
    }

    const origin = this.publicOrigin!

    const path = `${folder}/${randomUUID()}${extension(file.originalname, file.mimetype)}`

    try {
      await this.s3().send(new PutObjectCommand({
        Bucket: this.bucket,
        Key: path,
        Body: file.buffer,
        ContentType: file.mimetype,
        CacheControl: 'public, max-age=31536000, immutable',
      }))
    }
    catch (error) {
      this.logger.error(`upload failed: ${String(error)}`)
      throw new ServiceUnavailableException('Could not store the file')
    }

    return { path, url: `${origin}/storage/v1/object/public/${this.bucket}/${path}` }
  }

  async uploadPrivate(file: IUploadedFile, folder: string, limits: IUploadLimits = {}): Promise<{ path: string }> {
    accept(file, limits)

    if (!this.privateConfigured) {
      throw new ServiceUnavailableException(
        'File storage is not configured — see SUPABASE_S3_ACCESS_KEY_ID in .env',
      )
    }

    const path = `${folder}/${randomUUID()}${extension(file.originalname, file.mimetype)}`

    try {
      await this.put(path, file.buffer, file.mimetype, 'private')
    }
    catch (error) {
      this.logger.error(`private upload failed: ${String(error)}`)
      throw new ServiceUnavailableException('Could not store the file')
    }

    return { path }
  }

  async put(path: string, body: Buffer | Uint8Array, contentType: string, bucket: StorageBucket): Promise<void> {
    await this.s3().send(new PutObjectCommand({
      Bucket: this.bucketName(bucket),
      Key: path,
      Body: body,
      ContentType: contentType,
      CacheControl: bucket === 'private' ? 'private, no-store' : 'public, max-age=31536000, immutable',
    }))
  }

  async signedUrl(path: string, bucket: StorageBucket = 'private', ttlSeconds = SIGNED_URL_TTL_SECONDS): Promise<ISignedUrl> {
    if (!this.privateConfigured) {
      throw new ServiceUnavailableException('File storage is not configured — see SUPABASE_S3_ACCESS_KEY_ID in .env')
    }

    const issuedAt = Date.now()

    try {
      const url = await getSignedUrl(
        this.presigner(),
        new GetObjectCommand({ Bucket: this.bucketName(bucket), Key: path }),
        { expiresIn: ttlSeconds },
      )

      return { url, expires_at: new Date(issuedAt + ttlSeconds * 1000).toISOString() }
    }
    catch (error) {
      this.logger.error(`could not sign ${bucket} object: ${String(error)}`)
      throw new ServiceUnavailableException('Could not open the file')
    }
  }

  async read(path: string, bucket: StorageBucket): Promise<{ body: Uint8Array, contentType: string }> {
    const response = await this.s3().send(new GetObjectCommand({ Bucket: this.bucketName(bucket), Key: path }))

    if (!response.Body) throw new Error(`${bucket}:${path} has no body`)

    return {
      body: await response.Body.transformToByteArray(),
      contentType: response.ContentType || contentTypeOf(path),
    }
  }

  async sizeOf(path: string, bucket: StorageBucket): Promise<number | null> {
    try {
      const response = await this.s3().send(new HeadObjectCommand({ Bucket: this.bucketName(bucket), Key: path }))

      return Number(response.ContentLength ?? 0)
    }
    catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode

      if (status === 404 || (error as { name?: string }).name === 'NotFound') return null

      throw error
    }
  }

  async objects(prefix: string, bucket: StorageBucket): Promise<IStoredObject[]> {
    const found: IStoredObject[] = []
    let token: string | undefined

    do {
      const response = await this.s3().send(new ListObjectsV2Command({
        Bucket: this.bucketName(bucket),
        Prefix: prefix,
        MaxKeys: 1000,
        ContinuationToken: token,
      }))

      for (const object of response.Contents ?? []) {
        if (object.Key && !object.Key.endsWith('/')) found.push({ path: object.Key, size: Number(object.Size ?? 0) })
      }

      token = response.IsTruncated ? response.NextContinuationToken : undefined
    } while (token)

    return found
  }

  async removeObject(path: string, bucket: StorageBucket): Promise<void> {
    if (!this.privateConfigured) return

    try {
      await this.s3().send(new DeleteObjectCommand({ Bucket: this.bucketName(bucket), Key: path }))
    }
    catch (error) {
      this.logger.warn(`could not remove ${bucket}:${path}: ${String(error)}`)
    }
  }

  async list(folder = 'content', limit = 5000): Promise<IStoredFile[]> {
    if (!this.configured || !this.publicOrigin) return []

    const origin = this.publicOrigin

    try {
      const objects: _Object[] = []
      let token: string | undefined

      do {
        const response = await this.s3().send(new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: `${folder}/`,
          MaxKeys: 1000,
          ContinuationToken: token,
        }))

        objects.push(...(response.Contents ?? []))
        token = response.IsTruncated ? response.NextContinuationToken : undefined
      } while (token && objects.length < limit)

      return objects
        .filter(object => Boolean(object.Key) && !object.Key!.endsWith('/'))
        .sort((a, b) => (b.LastModified?.getTime() ?? 0) - (a.LastModified?.getTime() ?? 0))
        .map(object => ({
          path: object.Key!,
          url: `${origin}/storage/v1/object/public/${this.bucket}/${object.Key}`,
          title: '',
          folder_id: null,
          size: object.Size ?? 0,
          uploaded_at: object.LastModified ? object.LastModified.toISOString() : null,
        }))
    }
    catch (error) {
      this.logger.warn(`could not list ${folder}: ${String(error)}`)

      return []
    }
  }

  keyOf(publicUrl: string): string | null {
    const marker = `/storage/v1/object/public/${this.bucket}/`
    const at = publicUrl.indexOf(marker)

    return at === -1 ? null : publicUrl.slice(at + marker.length)
  }

  async copy(publicUrl: string, folder = 'content'): Promise<{ url: string, path: string }> {
    const key = this.keyOf(publicUrl)

    if (!key) throw new BadRequestException('That URL is not a stored file')

    if (!this.configured) {
      throw new ServiceUnavailableException('File storage is not configured — see SUPABASE_S3_ACCESS_KEY_ID in .env')
    }

    const path = `${folder}/${randomUUID()}${/\.[a-z0-9]{2,5}$/i.exec(key)?.[0]?.toLowerCase() ?? ''}`

    try {
      await this.s3().send(new CopyObjectCommand({
        Bucket: this.bucket,
        Key: path,
        CopySource: `${this.bucket}/${key}`,
        CacheControl: 'public, max-age=31536000, immutable',
        MetadataDirective: 'REPLACE',
        ContentType: contentTypeOf(key),
      }))
    }
    catch (error) {
      this.logger.error(`copy failed: ${String(error)}`)
      throw new ServiceUnavailableException('Could not copy the file')
    }

    return { path, url: `${this.publicOrigin!}/storage/v1/object/public/${this.bucket}/${path}` }
  }

  async remove(publicUrl: string): Promise<void> {
    if (!this.configured) return

    const key = this.keyOf(publicUrl)

    if (!key) return

    try {
      await this.s3().send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }))
    }
    catch (error) {
      this.logger.warn(`could not remove ${publicUrl}: ${String(error)}`)
    }
  }
}

function accept(file: IUploadedFile, limits: IUploadLimits): void {
  const allowed = limits.allowed ?? ALLOWED_IMAGE_TYPES
  const maxBytes = limits.maxBytes ?? MAX_IMAGE_BYTES

  if (!allowed.includes(file.mimetype)) {
    throw new BadRequestException(`Unsupported file type ${file.mimetype}`)
  }

  if (file.size > maxBytes) {
    throw new BadRequestException(`File is larger than ${Math.round(maxBytes / 1024 / 1024)}MB`)
  }
}

function extension(name: string, mimetype: string): string {
  const fromName = /\.[a-z0-9]{2,5}$/i.exec(name)?.[0]

  if (fromName) return fromName.toLowerCase()

  return { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/avif': '.avif' }[mimetype] ?? ''
}

function contentTypeOf(key: string): string {
  const ext = /\.([a-z0-9]{2,5})$/i.exec(key)?.[1]?.toLowerCase() ?? ''

  return {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    avif: 'image/avif',
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }[ext] ?? 'application/octet-stream'
}
