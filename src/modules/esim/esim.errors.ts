import { Catch, HttpException, HttpStatus } from '@nestjs/common'
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common'
import type { Request, Response } from 'express'
import { requestLocale } from '~/modules/auth/rules/sms-only.rules'
import type { AuthLocale } from '~/modules/auth/rules/sms-only.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface IEsimErrorSpec {
  status: HttpStatus
  text: Record<AuthLocale, string>
}

const refusal = (ru: string, uz: string, en: string, status = HttpStatus.BAD_REQUEST): IEsimErrorSpec =>
  ({ status, text: { ru, uz, en } })

export const ESIM_ERRORS = {
  esim_plan_required: refusal('Выберите тариф', 'Tarifni tanlang', 'Choose a plan'),
  esim_email: refusal('Проверьте email: на него придёт eSIM', 'Email manzilini tekshiring: eSIM shu manzilga keladi', 'Check the email: the eSIM is sent there'),
  esim_phone: refusal('Укажите телефон с кодом страны', 'Telefonni mamlakat kodi bilan kiriting', 'Enter the phone with the country code'),
  esim_consent_offer: refusal('Примите условия публичной оферты', 'Ommaviy oferta shartlarini qabul qiling', 'Accept the public offer'),
  esim_consent_final: refusal('Подтвердите, что выпущенная eSIM не возвращается', 'Chiqarilgan eSIM qaytarilmasligini tasdiqlang', 'Confirm that an issued eSIM is non-refundable'),
  esim_key_required: refusal('Обновите страницу и попробуйте ещё раз', 'Sahifani yangilab, qayta urinib koʻring', 'Refresh the page and try again'),
  esim_key_reused: refusal('Данные заказа изменились. Обновите страницу и оформите его заново', 'Buyurtma maʼlumotlari oʻzgardi. Sahifani yangilab, qaytadan rasmiylashtiring', 'The order details have changed. Refresh the page and start again', HttpStatus.CONFLICT),
  esim_plan_gone: refusal('Этого тарифа больше нет, выберите другой', 'Bu tarif endi mavjud emas, boshqasini tanlang', 'This plan is no longer available, choose another one'),
  esim_unavailable: refusal('eSIM пока недоступны', 'eSIM hozircha mavjud emas', 'eSIMs are not available yet', HttpStatus.NOT_FOUND),
  esim_country_missing: refusal('Для этой страны тарифов нет', 'Bu mamlakat uchun tariflar yoʻq', 'There are no plans for this country', HttpStatus.NOT_FOUND),
  esim_checkout_closed: refusal('Онлайн-оплата eSIM пока недоступна, оставьте заявку', 'eSIM uchun onlayn toʻlov hozircha mavjud emas, ariza qoldiring', 'Online eSIM payment is not available yet, leave a request instead', HttpStatus.CONFLICT),
  esim_rate_missing: refusal('Цена временно недоступна, попробуйте через несколько минут', 'Narx vaqtincha mavjud emas, bir necha daqiqadan soʻng urinib koʻring', 'The price is unavailable right now, try again in a few minutes', HttpStatus.CONFLICT),
  esim_not_payable: refusal('Этот заказ уже нельзя оплатить', 'Bu buyurtmani endi toʻlab boʻlmaydi', 'This order can no longer be paid', HttpStatus.CONFLICT),
  esim_payment_page: refusal('Страница оплаты не открылась. Попробуйте через минуту', 'Toʻlov sahifasi ochilmadi. Bir daqiqadan soʻng urinib koʻring', 'The payment page did not open. Try again in a minute', HttpStatus.BAD_GATEWAY),
  esim_not_found: refusal('Заказ eSIM не найден', 'eSIM buyurtmasi topilmadi', 'eSIM order not found', HttpStatus.NOT_FOUND),
  esim_retry_state: refusal('Повторить выпуск можно только для невыпущенной eSIM', 'Faqat chiqarilmagan eSIM uchun qayta urinish mumkin', 'Only an eSIM that was not issued can be issued again', HttpStatus.CONFLICT),
  esim_cancel_state: refusal('Отменить можно только неоплаченный заказ', 'Faqat toʻlanmagan buyurtmani bekor qilish mumkin', 'Only an unpaid order can be cancelled', HttpStatus.CONFLICT),
  esim_resend_state: refusal('Отправить можно только выпущенную eSIM', 'Faqat chiqarilgan eSIMni yuborish mumkin', 'Only an issued eSIM can be sent', HttpStatus.CONFLICT),
  esim_resend_closed: refusal('Письмо не отправлено: отправка сообщений не настроена', 'Xabar yuborilmadi: xabar yuborish sozlanmagan', 'Not sent: messaging is not set up', HttpStatus.CONFLICT),
  esim_refund_state: refusal('Вернуть деньги можно только за невыпущенную eSIM', 'Faqat chiqarilmagan eSIM uchun pul qaytariladi', 'Only an eSIM that was not issued can be refunded', HttpStatus.CONFLICT),
  esim_refund_payment: refusal('Оплата по этому заказу не найдена', 'Bu buyurtma boʻyicha toʻlov topilmadi', 'No payment was found for this order', HttpStatus.CONFLICT),
  esim_refund_failed: refusal('Банк не принял возврат. Проверьте платёж в кабинете эквайринга и повторите', 'Bank qaytarishni qabul qilmadi. Toʻlovni ekvayring kabinetida tekshirib, qayta urinib koʻring', 'The bank did not accept the refund. Check the payment in the acquiring cabinet and try again', HttpStatus.BAD_GATEWAY),
} satisfies Record<string, IEsimErrorSpec>

export type EsimErrorCode = keyof typeof ESIM_ERRORS

const isEsimCode = (value: unknown): value is EsimErrorCode =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(ESIM_ERRORS, value)

export function esimError(code: EsimErrorCode, locale: AuthLocale = 'ru'): HttpException {
  const { status, text } = ESIM_ERRORS[code]

  return new HttpException({ statusCode: status, code, message: text[locale] }, status)
}

export function localizedEsimBody(body: string | object, status: number, locale: AuthLocale): object {
  if (typeof body === 'string') return { statusCode: status, message: body }

  const code = (body as { code?: unknown }).code

  return isEsimCode(code) ? { ...body, message: ESIM_ERRORS[code].text[locale] } : body
}

@Catch(HttpException)
export class EsimErrorFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const http = host.switchToHttp()
    const status = exception.getStatus()
    const request = http.getRequest<Request>()
    const locale = requestLocale(request.body, request.headers['accept-language'])

    http.getResponse<Response>().status(status).json(localizedEsimBody(exception.getResponse(), status, locale))
  }
}
