import { describe, expect, it } from 'vitest'
import webpush from 'web-push'
import { messagePreview, pushHostAllowed, vapidKeysValid, vapidSubjectValid, webEndpoint, webPushResult, webTopic } from './web-push.rules'
import { OffWebPushSender, VapidSender, createWebPushSender } from './web-push.sender'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const quiet = { log: () => undefined, warn: () => undefined }

describe('web push rules', () => {
  it('accepts the browser push services and nothing else', () => {
    expect(pushHostAllowed('fcm.googleapis.com')).toBe(true)
    expect(pushHostAllowed('updates.push.services.mozilla.com')).toBe(true)
    expect(pushHostAllowed('web.push.apple.com')).toBe(true)
    expect(pushHostAllowed('wns2-par02p.notify.windows.com')).toBe(true)
    expect(pushHostAllowed('notify.windows.com')).toBe(false)
    expect(pushHostAllowed('fcm.googleapis.com.evil.example')).toBe(false)
    expect(pushHostAllowed('127.0.0.1')).toBe(false)
    expect(webEndpoint('https://fcm.googleapis.com:8443/fcm/send/x')).toBeNull()
    expect(webEndpoint(`https://fcm.googleapis.com/${'x'.repeat(1100)}`)).toBeNull()
    expect(webEndpoint(' https://fcm.googleapis.com/fcm/send/x ')).toBe('https://fcm.googleapis.com/fcm/send/x')
  })

  it('keeps previews to one short line', () => {
    expect(messagePreview('  a\n\n b\tc ')).toBe('a b c')
    expect(messagePreview('x'.repeat(200))).toHaveLength(140)
  })

  it('uses a topic only when it fits the header', () => {
    expect(webTopic('tm-chat')).toBe('tm-chat')
    expect(webTopic('tm-chat-c1000000-0000-4000-8000-000000000001')).toBeUndefined()
    expect(webTopic(undefined)).toBeUndefined()
  })

  it('maps push service answers, forgetting gone subscriptions', () => {
    expect(webPushResult(201, '')).toEqual({ status: 'sent', code: 201, reason: null })
    expect(webPushResult(410, 'push subscription has unsubscribed or expired.')).toEqual({ status: 'rejected', code: 410, reason: 'Unregistered' })
    expect(webPushResult(404, '')).toEqual({ status: 'rejected', code: 404, reason: 'Unregistered' })
    expect(webPushResult(429, ' Too   many ')).toEqual({ status: 'rejected', code: 429, reason: 'Too many' })
  })

  it('checks the VAPID pair and subject', () => {
    const keys = webpush.generateVAPIDKeys()

    expect(vapidKeysValid(keys)).toBe(true)
    expect(vapidKeysValid({ publicKey: keys.privateKey, privateKey: keys.publicKey })).toBe(false)
    expect(vapidSubjectValid('https://www.tripme.uz')).toBe(true)
    expect(vapidSubjectValid('mailto:hello@tripme.uz')).toBe(true)
    expect(vapidSubjectValid('tripme.uz')).toBe(false)
  })
})

describe('web push sender', () => {
  it('stays off without keys or with a broken pair', () => {
    expect(createWebPushSender({}, quiet)).toBeInstanceOf(OffWebPushSender)
    expect(createWebPushSender({ WEB_PUSH_PUBLIC_KEY: 'abc', WEB_PUSH_PRIVATE_KEY: 'def' }, quiet)).toBeInstanceOf(OffWebPushSender)
    expect(new OffWebPushSender().publicKey).toBeNull()
  })

  it('turns on with a valid pair and signs every request with it', async () => {
    const keys = webpush.generateVAPIDKeys()
    const sender = createWebPushSender({ WEB_PUSH_PUBLIC_KEY: keys.publicKey, WEB_PUSH_PRIVATE_KEY: keys.privateKey }, quiet)

    expect(sender).toBeInstanceOf(VapidSender)
    expect(sender.publicKey).toBe(keys.publicKey)

    const requests: unknown[] = []
    const vapid = new VapidSender({ ...keys, subject: 'https://www.tripme.uz', timeoutMs: 5000 }, async (subscription, payload, options) => {
      requests.push({ subscription, payload: JSON.parse(payload), options })

      return { statusCode: 201, body: '', headers: {} }
    })

    const result = await vapid.send(
      { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'p', auth: 'a' },
      { title: 'T', body: 'B', url: '/ru/account/messages', tag: 'tm-chat' },
      'tm-chat',
    )

    expect(result.status).toBe('sent')
    expect(requests).toEqual([{
      subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'p', auth: 'a' } },
      payload: { title: 'T', body: 'B', url: '/ru/account/messages', tag: 'tm-chat' },
      options: expect.objectContaining({ TTL: 86400, urgency: 'high', topic: 'tm-chat', timeout: 5000, vapidDetails: { subject: 'https://www.tripme.uz', ...keys } }),
    }])
  })

  it('reports rejected and failed requests without throwing', async () => {
    const keys = webpush.generateVAPIDKeys()
    const config = { ...keys, subject: 'https://www.tripme.uz', timeoutMs: 5000 }
    const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'p', auth: 'a' }
    const payload = { title: 'T', body: 'B', url: '/', tag: 't' }

    const gone = new VapidSender(config, async () => { throw new webpush.WebPushError('Received unexpected response code', 410, {}, 'expired', subscription.endpoint) })
    const broken = new VapidSender(config, async () => { throw new Error('socket hang up') })

    expect(await gone.send(subscription, payload)).toEqual({ status: 'rejected', code: 410, reason: 'Unregistered' })
    expect(await broken.send(subscription, payload)).toEqual({ status: 'error', code: null, reason: 'socket hang up' })
  })
})
