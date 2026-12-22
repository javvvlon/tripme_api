import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const UTF8_NAMES = { defParamCharset: 'utf8' }

export const UploadedFileInterceptor = (field: string, maxBytes: number): ReturnType<typeof FileInterceptor> =>
  FileInterceptor(field, { ...UTF8_NAMES, limits: { fileSize: maxBytes } })

export const UploadedFieldsInterceptor = (
  fields: Parameters<typeof FileFieldsInterceptor>[0],
  limits: { fileSize: number, files: number },
): ReturnType<typeof FileFieldsInterceptor> =>
  FileFieldsInterceptor(fields, { ...UTF8_NAMES, limits })
