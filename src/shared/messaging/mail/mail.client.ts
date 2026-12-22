import { createTransport } from 'nodemailer'
import type { IMailConfig } from './mail.config'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IMailLetter {
  to: string
  subject: string
  text: string
}

export interface IMailClient {
  send(letter: IMailLetter): Promise<{ id: string }>
}

export class SmtpClient implements IMailClient {
  private readonly transport: ReturnType<typeof createTransport>

  constructor(private readonly config: IMailConfig) {
    this.transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      requireTLS: config.requireTls,
      ...(config.user && config.password ? { auth: { user: config.user, pass: config.password } } : {}),
      connectionTimeout: config.timeoutMs,
      greetingTimeout: config.timeoutMs,
      socketTimeout: config.timeoutMs,
      disableFileAccess: true,
      disableUrlAccess: true,
    })
  }

  async send(letter: IMailLetter): Promise<{ id: string }> {
    const info = await this.transport.sendMail({
      from: this.config.from,
      to: { name: '', address: letter.to },
      subject: letter.subject,
      text: letter.text,
    }) as { messageId?: string } | undefined

    return { id: info?.messageId ?? '' }
  }
}
