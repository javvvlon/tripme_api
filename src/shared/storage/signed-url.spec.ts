import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ServiceUnavailableException } from '@nestjs/common'
import { SIGNED_URL_TTL_SECONDS, StorageService } from './storage.service'
import { ALLOWED_ATTACHMENTS, MAX_ATTACHMENT_BYTES } from '~/modules/orders/documents/documents.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const KEYS = [
  'SUPABASE_S3_ENDPOINT', 'SUPABASE_S3_PUBLIC_ENDPOINT', 'SUPABASE_S3_REGION', 'SUPABASE_S3_ACCESS_KEY_ID', 'SUPABASE_S3_SECRET_ACCESS_KEY',
  'SUPABASE_BUCKET', 'SUPABASE_PRIVATE_BUCKET', 'SUPABASE_URL', 'DATABASE_URL',
] as const

let saved: Record<string, string | undefined>

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map(key => [key, process.env[key]]))

  for (const key of KEYS) delete process.env[key]

  process.env.SUPABASE_S3_ENDPOINT = 'https://ref.storage.supabase.co/storage/v1/s3'
  process.env.SUPABASE_S3_REGION = 'ap-southeast-1'
  process.env.SUPABASE_S3_ACCESS_KEY_ID = 'test-access-key'
  process.env.SUPABASE_S3_SECRET_ACCESS_KEY = 'test-secret-key'
  process.env.SUPABASE_URL = 'https://ref.supabase.co'
})

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

describe('signed document URLs', () => {
  it('signs from the private bucket by default, for five minutes', async () => {
    const before = Date.now()
    const { url, expires_at } = await new StorageService().signedUrl('documents/abc.pdf')
    const parsed = new URL(url)

    expect(parsed.origin).toBe('https://ref.storage.supabase.co')
    expect(parsed.pathname).toBe('/storage/v1/s3/tripme_documents/documents/abc.pdf')
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe(String(SIGNED_URL_TTL_SECONDS))
    expect(parsed.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/)
    expect(SIGNED_URL_TTL_SECONDS).toBeLessThanOrEqual(600)

    const expires = new Date(expires_at).getTime()

    expect(expires - before).toBeGreaterThanOrEqual(SIGNED_URL_TTL_SECONDS * 1000)
    expect(expires - Date.now()).toBeLessThanOrEqual(SIGNED_URL_TTL_SECONDS * 1000)
  })

  it('signs for the public endpoint when the store sits on a private network', async () => {
    process.env.SUPABASE_S3_ENDPOINT = 'http://garage:3900'
    process.env.SUPABASE_S3_REGION = 'garage'
    process.env.SUPABASE_S3_PUBLIC_ENDPOINT = 'https://files.tripme.uz'
    process.env.SUPABASE_PRIVATE_BUCKET = 'tripme-documents'

    const parsed = new URL((await new StorageService().signedUrl('documents/abc.pdf')).url)

    expect(parsed.origin).toBe('https://files.tripme.uz')
    expect(parsed.pathname).toBe('/tripme-documents/documents/abc.pdf')
    expect(parsed.searchParams.get('X-Amz-Credential')).toContain('/garage/s3/aws4_request')
  })

  it('keeps signing for the S3 endpoint when no public endpoint is set', async () => {
    process.env.SUPABASE_S3_PUBLIC_ENDPOINT = '  '

    const parsed = new URL((await new StorageService().signedUrl('documents/abc.pdf')).url)

    expect(parsed.origin).toBe('https://ref.storage.supabase.co')
  })

  it('never hands out the public object URL or the secret key', async () => {
    const { url } = await new StorageService().signedUrl('documents/abc.pdf')

    expect(url).not.toContain('/object/public/')
    expect(url).not.toContain('test-secret-key')
  })

  it('signs a plain GET with no checksum mode an S3-compatible store might reject', async () => {
    const { url } = await new StorageService().signedUrl('documents/abc.pdf')

    const names = [...new URL(url).searchParams.keys()]

    expect(names.filter(name => /checksum/i.test(name))).toEqual([])
    expect(names.filter(name => !name.startsWith('X-Amz-')).sort()).toEqual(['x-id'])
  })

  it('reads the bucket name from SUPABASE_PRIVATE_BUCKET', async () => {
    process.env.SUPABASE_PRIVATE_BUCKET = 'tm_private'

    const { url } = await new StorageService().signedUrl('documents/abc.pdf')

    expect(new URL(url).pathname).toBe('/storage/v1/s3/tm_private/documents/abc.pdf')
  })

  it('can sign a not-yet-migrated object in the public bucket', async () => {
    const { url } = await new StorageService().signedUrl('documents/old.pdf', 'public')

    expect(new URL(url).pathname).toBe('/storage/v1/s3/tripme_content/documents/old.pdf')
  })

  it('refuses to sign when storage keys are missing', async () => {
    delete process.env.SUPABASE_S3_SECRET_ACCESS_KEY

    await expect(new StorageService().signedUrl('documents/abc.pdf')).rejects.toBeInstanceOf(ServiceUnavailableException)
  })
})

describe('private uploads', () => {
  it('holds documents to the same type and size limits as before', async () => {
    const storage = new StorageService()
    const limits = { allowed: ALLOWED_ATTACHMENTS, maxBytes: MAX_ATTACHMENT_BYTES }

    await expect(storage.uploadPrivate({ buffer: Buffer.alloc(1), mimetype: 'application/x-msdownload', originalname: 'x.exe', size: 1 }, 'documents', limits))
      .rejects.toThrow('Unsupported file type application/x-msdownload')

    await expect(storage.uploadPrivate({ buffer: Buffer.alloc(1), mimetype: 'application/pdf', originalname: 'big.pdf', size: MAX_ATTACHMENT_BYTES + 1 }, 'documents', limits))
      .rejects.toThrow('File is larger than 15MB')
  })

  it('needs no public origin to store a private file, only the S3 keys', () => {
    delete process.env.SUPABASE_URL

    const storage = new StorageService()

    expect(storage.privateConfigured).toBe(true)
    expect(storage.configured).toBe(false)
  })
})
