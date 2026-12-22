import 'reflect-metadata'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Controller, Module, Post, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { UploadedFieldsInterceptor, UploadedFileInterceptor } from './upload.interceptor'
import type { IUploadedFile } from './storage.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller()
class ProbeController {
  @Post('one')
  @UseInterceptors(UploadedFileInterceptor('file', 1024))
  one(@UploadedFile() file?: IUploadedFile) {
    return { name: file?.originalname, size: file?.size }
  }

  @Post('fields')
  @UseInterceptors(UploadedFieldsInterceptor([{ name: 'image', maxCount: 1 }, { name: 'video', maxCount: 1 }], { fileSize: 1024, files: 1 }))
  fields(@UploadedFiles() files?: { image?: IUploadedFile[] }) {
    return { name: files?.image?.[0]?.originalname }
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

let app: INestApplication
let base = ''

const send = (path: string, files: Array<[string, string, number]>): Promise<Response> => {
  const body = new FormData()

  for (const [field, name, size] of files) body.append(field, new Blob([new Uint8Array(size)], { type: 'application/pdf' }), name)

  return fetch(`${base}/${path}`, { method: 'POST', body })
}

beforeAll(async () => {
  app = await NestFactory.create(ProbeModule, { logger: false })
  await app.listen(0, '127.0.0.1')
  base = await app.getUrl()
})

afterAll(() => app.close())

describe('uploaded file names', () => {
  it.each(['Паспорт РАХИМОВ — копия.pdf', 'Toʻlov cheki gʻazna.pdf', 'passport.pdf'])('keeps %s', async name => {
    expect(await (await send('one', [['file', name, 4]])).json()).toEqual({ name, size: 4 })
    expect(await (await send('fields', [['image', name, 4]])).json()).toEqual({ name })
  })

  it('still holds the size and the number of files', async () => {
    expect((await send('one', [['file', 'Паспорт.pdf', 2048]])).status).toBe(413)
    expect((await send('fields', [['image', 'Паспорт.pdf', 2048]])).status).toBe(413)
    expect((await send('fields', [['image', 'a.pdf', 4], ['video', 'b.pdf', 4]])).status).toBe(400)
  })

  it('is the only way a controller takes a file', () => {
    const root = join(process.cwd(), 'src')
    const direct = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter(path => path.endsWith('.controller.ts'))
      .filter(path => /\b(File|Files|FileFields|AnyFiles)Interceptor\(/.test(readFileSync(join(root, path), 'utf8')))

    expect(direct).toEqual([])
  })
})
