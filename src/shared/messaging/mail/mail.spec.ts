import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { DeliveryError } from '../messenger'
import { LogMessenger } from '../log.messenger'
import { RoutingMessenger } from '../routing.messenger'
import type { IMailLetter } from './mail.client'
import { SmtpClient } from './mail.client'
import { mailConfig } from './mail.config'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const FULL = { MAIL_HOST: 'smtp.example.uz', MAIL_FROM: 'TripMe <noreply@example.uz>', MAIL_USER: 'noreply@example.uz', MAIL_PASSWORD: 'secret' }

let server: Server | null = null

async function smtp(refuse = false): Promise<{ port: number, lines: string[] }> {
  const lines: string[] = []

  server = createServer((socket) => {
    let body = false

    socket.write('220 test\r\n')
    socket.on('error', () => undefined)
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        lines.push(line)
        if (body) {
          if (line === '.') {
            body = false
            socket.write('250 queued\r\n')
          }
          continue
        }
        if (line.startsWith('DATA')) {
          body = true
          socket.write('354 go\r\n')
        }
        else if (line.startsWith('RCPT') && refuse) socket.write('550 no such user\r\n')
        else if (line.startsWith('QUIT')) socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })

  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))

  return { port: (server.address() as AddressInfo).port, lines }
}

afterEach(async () => {
  if (server) await new Promise(resolve => server!.close(resolve))
  server = null
})

describe('mail settings', () => {
  it('stay closed without a host and a sender', () => {
    expect(mailConfig({})).toBeNull()
    expect(mailConfig({ MAIL_HOST: 'smtp.example.uz' })).toBeNull()
    expect(mailConfig({ MAIL_FROM: 'a@example.uz' })).toBeNull()
  })

  it('use STARTTLS on 587 and TLS from the first byte on 465', () => {
    expect(mailConfig(FULL)).toMatchObject({ port: 587, secure: false, requireTls: true, notifications: false, from: { name: 'TripMe', address: 'noreply@example.uz' } })
    expect(mailConfig({ ...FULL, MAIL_PORT: '465', MAIL_NOTIFICATIONS: '1' })).toMatchObject({ port: 465, secure: true, requireTls: false, notifications: true })
    expect(mailConfig({ MAIL_HOST: '127.0.0.1', MAIL_PORT: '1025', MAIL_FROM: 'a@example.uz' })).toMatchObject({ requireTls: false, user: null, from: { name: 'TripMe', address: 'a@example.uz' } })
  })

  it('refuse half a configuration', () => {
    expect(() => mailConfig({ ...FULL, MAIL_PASSWORD: '' })).toThrow('together')
    expect(() => mailConfig({ ...FULL, MAIL_PORT: 'smtp' })).toThrow('MAIL_PORT')
    expect(() => mailConfig({ ...FULL, MAIL_FROM: 'TripMe' })).toThrow('MAIL_FROM')
  })
})

describe('sending a letter', () => {
  const route = (options: { notifications?: boolean, fail?: Error } = {}) => {
    const letters: IMailLetter[] = []
    const client = {
      send: async (letter: IMailLetter) => {
        letters.push(letter)
        if (options.fail) throw options.fail

        return { id: 'm1' }
      },
    }

    return { letters, messenger: new RoutingMessenger(new LogMessenger([]), {} as never, null, { client, notifications: options.notifications ?? false }) }
  }

  it('opens email only, and lets codes through while notifications wait for the switch', async () => {
    const off = route()
    const on = route({ notifications: true })

    expect(off.messenger.available('email')).toBe(true)
    expect(off.messenger.available('sms')).toBe(false)

    for (const { messenger } of [off, on]) {
      await messenger.send({ channel: 'email', to: 'a@example.uz', subject: 's', text: 't', kind: 'sign_code' })
      await messenger.send({ channel: 'email', to: 'a@example.uz', subject: 's', text: 't', kind: 'order_confirmed' })
    }

    expect(off.letters).toEqual([{ to: 'a@example.uz', subject: 's', text: 't' }])
    expect(on.letters).toHaveLength(2)
  })

  it('reports a failure without the code or the full address', async () => {
    const { messenger } = route({ fail: new Error('550 timur@example.uz rejected 482913') })
    const error = await messenger.send({ channel: 'email', to: 'timur@example.uz', subject: 's', text: 't', kind: 'sign_code' }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(DeliveryError)
    expect((error as DeliveryError).channel).toBe('email')
    expect((error as Error).message).not.toContain('482913')
    expect((error as Error).message).not.toContain('timur@')
  })

  it('speaks SMTP to a real server, one recipient whatever the address looks like', async () => {
    const { port, lines } = await smtp()
    const client = new SmtpClient(mailConfig({ MAIL_HOST: '127.0.0.1', MAIL_PORT: String(port), MAIL_FROM: 'TripMe <noreply@example.uz>' })!)

    await client.send({ to: 'timur@example.uz', subject: 'Code to sign order ORD-1', text: 'Code: 482913' })

    expect(lines).toContain('MAIL FROM:<noreply@example.uz>')
    expect(lines.filter(line => line.startsWith('RCPT'))).toEqual(['RCPT TO:<timur@example.uz>'])
    expect(lines).toContain('Subject: Code to sign order ORD-1')
    expect(lines).toContain('Code: 482913')
  })

  it('throws when the server refuses the address', async () => {
    const { port } = await smtp(true)
    const client = new SmtpClient(mailConfig({ MAIL_HOST: '127.0.0.1', MAIL_PORT: String(port), MAIL_FROM: 'noreply@example.uz' })!)

    await expect(client.send({ to: 'nobody@example.uz', subject: 's', text: 't' })).rejects.toThrow()
  })
})
