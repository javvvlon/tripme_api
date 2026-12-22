import { describe, expect, it } from 'vitest'
import { smsFallback } from './code-channel.rules'
import { maskEmail } from '~/shared/helpers/email'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const now = new Date('2026-12-22T10:00:00Z')
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000)

describe('when the email code opens', () => {
  it('waits thirty seconds for the delivery report', () => {
    expect(smsFallback({ open: true, sentAt: ago(1), status: 'waiting' }, now)).toEqual({ sms: 'waiting', ready: false, wait: 29 })
    expect(smsFallback({ open: true, sentAt: ago(29.5), status: 'transmitted' }, now)).toEqual({ sms: 'waiting', ready: false, wait: 1 })
    expect(smsFallback({ open: true, sentAt: ago(30), status: 'waiting' }, now)).toEqual({ sms: 'waiting', ready: true, wait: 0 })
    expect(smsFallback({ open: true, sentAt: ago(120), status: null }, now)).toEqual({ sms: 'waiting', ready: true, wait: 0 })
  })

  it('stays shut once the SMS reached the phone', () => {
    expect(smsFallback({ open: true, sentAt: ago(300), status: 'delivered' }, now)).toEqual({ sms: 'delivered', ready: false, wait: null })
  })

  it('opens at once when the SMS failed or SMS is off, and not before an SMS was tried', () => {
    for (const status of ['undelivered', 'rejected', 'expired', 'deleted', 'failed']) {
      expect(smsFallback({ open: true, sentAt: ago(3), status }, now), status).toEqual({ sms: 'failed', ready: true, wait: 0 })
    }

    expect(smsFallback({ open: true, sentAt: null, status: 'failed' }, now).ready).toBe(true)
    expect(smsFallback({ open: false, sentAt: null, status: null }, now)).toEqual({ sms: 'closed', ready: true, wait: 0 })
    expect(smsFallback({ open: true, sentAt: null, status: null }, now)).toEqual({ sms: 'none', ready: false, wait: null })
  })
})

describe('maskEmail', () => {
  it('shows the first letter and the domain', () => {
    expect(maskEmail('timur@gmail.com')).toBe('t•••@gmail.com')
    expect(maskEmail(' a@b.uz ')).toBe('a•••@b.uz')
    for (const value of [null, undefined, '', 'timur', '@gmail.com', 'timur@']) expect(maskEmail(value), String(value)).toBe('')
  })
})
