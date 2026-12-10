import { uzLetters } from '../helpers/uzbek'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export type MessageKind =
  | 'email_code'
  | 'phone_code'
  | 'login_code'
  | 'delete_code'
  | 'sign_code'
  | 'reset_code'
  | 'order_confirmed'
  | 'sign_request'
  | 'order_issued'
  | 'order_cancelled'
  | 'payment_advance'
  | 'payment_full'
  | 'payment_receipt'
  | 'service_issued'
  | 'esim_ready'
  | 'new_message'

type Locale = 'ru' | 'uz' | 'en'

type Params = Record<string, string>

const TEXTS: Record<Locale, Record<MessageKind, [string, string]>> = {
  ru: {
    email_code: ['Код подтверждения TripMe', 'Ваш код: {code}. Он действует 15 минут.'],
    phone_code: ['Код TripMe', 'Код для подтверждения номера телефона в аккаунте TripMe: {code}'],
    login_code: ['Код TripMe', 'Код для входа в приложение TripMe: {code}. Никому его не сообщайте.'],
    delete_code: ['Код TripMe', 'Код для удаления аккаунта в приложении TripMe: {code}'],
    sign_code: ['Код для подписи заказа {ref}', 'Код: {code}. Подтверждаю договор {ref} на сумму {amount} сум и условия отмены. TripMe'],
    reset_code: ['Сброс пароля TripMe', 'Код для нового пароля: {code}. Если вы не запрашивали смену пароля, ничего делать не нужно.'],
    order_confirmed: ['Заказ {ref} подтверждён', 'Бронь по заказу {ref} подтверждена. Подробности: {link}'],
    sign_request: ['Заказ {ref} ждёт подписи', 'Заказ {ref} готов к подписи. Проверьте детали и подпишите договор кодом из SMS: {link}'],
    order_issued: ['Документы по заказу {ref} готовы', 'Документы для поездки по заказу {ref} готовы: {link}'],
    order_cancelled: ['Заказ {ref} отменён', 'Заказ {ref} отменён. Если у вас есть вопросы, свяжитесь с менеджером.'],
    payment_advance: ['Аванс по заказу {ref} принят', 'Оплата {amount} по заказу {ref} получена {when}, способ оплаты: {method}. Аванс принят, остаток к оплате {left}. Подробнее: {link}'],
    payment_full: ['Заказ {ref} оплачен полностью', 'Оплата {amount} по заказу {ref} получена {when}, способ оплаты: {method}. Заказ оплачен на 100%. Подробнее: {link}'],
    payment_receipt: ['Фискальный чек по заказу {ref}', 'Фискальный чек по оплате {amount} по заказу {ref} готов. Подробнее: {link}'],
    service_issued: ['Документ по заказу {ref} готов', 'По заказу {ref} оформлено: {service}. Документ в личном кабинете: {link}'],
    esim_ready: ['Ваша eSIM готова', 'eSIM ESIM-{number} готова. QR-код и инструкция: {link}'],
    new_message: ['Новое сообщение от TripMe', 'Менеджер ответил вам в личном кабинете: {link}'],
  },
  uz: {
    email_code: ['TripMe tasdiqlash kodi', 'Kodingiz: {code}. U 15 daqiqa amal qiladi.'],
    phone_code: ['TripMe kodi', 'TripMe hisobida telefon raqamini tasdiqlash kodi: {code}'],
    login_code: ['TripMe kodi', 'TripMe ilovasiga kirish kodi: {code}. Uni hech kimga bermang.'],
    delete_code: ['TripMe kodi', 'TripMe ilovasida hisobni o\'chirish kodi: {code}'],
    sign_code: ['{ref} buyurtmasini imzolash kodi', 'Kod: {code}. {ref} shartnomasini {amount} so\'m summaga va bekor qilish shartlarini tasdiqlayman. TripMe'],
    reset_code: ['TripMe parolini tiklash', 'Yangi parol uchun kod: {code}. Agar parolni o\'zgartirishni so\'ramagan bo\'lsangiz, hech narsa qilish shart emas.'],
    order_confirmed: ['{ref} buyurtma tasdiqlandi', '{ref} buyurtma bo\'yicha bron tasdiqlandi. Batafsil: {link}'],
    sign_request: ['{ref} buyurtmasi imzoni kutmoqda', '{ref} buyurtmasi imzolashga tayyor. Tafsilotlarni tekshiring va shartnomani SMS-kod bilan imzolang: {link}'],
    order_issued: ['{ref} buyurtma hujjatlari tayyor', '{ref} buyurtma bo\'yicha sayohat hujjatlari tayyor: {link}'],
    order_cancelled: ['{ref} buyurtma bekor qilindi', '{ref} buyurtma bekor qilindi. Savollaringiz bo\'lsa, menejer bilan bog\'laning.'],
    payment_advance: ['{ref} buyurtma bo\'yicha avans qabul qilindi', '{ref} buyurtma bo\'yicha {amount} to\'lov qabul qilindi ({when}), to\'lov usuli: {method}. Avans qabul qilindi, to\'lanishi kerak bo\'lgan qoldiq: {left}. Batafsil: {link}'],
    payment_full: ['{ref} buyurtma to\'liq to\'landi', '{ref} buyurtma bo\'yicha {amount} to\'lov qabul qilindi ({when}), to\'lov usuli: {method}. Buyurtma 100% to\'landi. Batafsil: {link}'],
    payment_receipt: ['{ref} buyurtma bo\'yicha fiskal chek', '{ref} buyurtma bo\'yicha {amount} to\'lovning fiskal cheki tayyor. Batafsil: {link}'],
    service_issued: ['{ref} buyurtma hujjati tayyor', '{ref} buyurtma bo\'yicha rasmiylashtirildi: {service}. Hujjat shaxsiy kabinetda: {link}'],
    esim_ready: ['eSIM tayyor', 'ESIM-{number} tayyor. QR-kod va yo\'riqnoma: {link}'],
    new_message: ['TripMe dan yangi xabar', 'Menejer shaxsiy kabinetda javob berdi: {link}'],
  },
  en: {
    email_code: ['TripMe verification code', 'Your code: {code}. It is valid for 15 minutes.'],
    phone_code: ['TripMe code', 'Your code to confirm your phone number in your TripMe account: {code}'],
    login_code: ['TripMe code', 'Your code to sign in to the TripMe app: {code}. Do not share it with anyone.'],
    delete_code: ['TripMe code', 'Your code to delete your account in the TripMe app: {code}'],
    sign_code: ['Code to sign order {ref}', 'Code: {code}. I accept contract {ref} for {amount} sum and its cancellation terms. TripMe'],
    reset_code: ['TripMe password reset', 'Your code for a new password: {code}. If this was not you, ignore this message.'],
    order_confirmed: ['Order {ref} confirmed', 'Your booking for order {ref} is confirmed. Details: {link}'],
    sign_request: ['Order {ref} is waiting for your signature', 'Order {ref} is ready to sign. Check the details and sign the contract with an SMS code: {link}'],
    order_issued: ['Documents for order {ref} are ready', 'Your travel documents for order {ref} are ready: {link}'],
    order_cancelled: ['Order {ref} cancelled', 'Order {ref} was cancelled. If you have any questions, contact your manager.'],
    payment_advance: ['Deposit for order {ref} received', 'Payment of {amount} for order {ref} was received on {when}, method: {method}. Deposit received, balance due: {left}. Details: {link}'],
    payment_full: ['Order {ref} is paid in full', 'Payment of {amount} for order {ref} was received on {when}, method: {method}. The order is paid in full. Details: {link}'],
    payment_receipt: ['Fiscal receipt for order {ref}', 'The fiscal receipt for your payment of {amount} for order {ref} is ready. Details: {link}'],
    service_issued: ['A document for order {ref} is ready', 'Issued for order {ref}: {service}. The document is in your account: {link}'],
    esim_ready: ['Your eSIM is ready', 'eSIM ESIM-{number} is ready. QR code and setup: {link}'],
    new_message: ['New message from TripMe', 'Your manager replied in your account: {link}'],
  },
}

const SMS_TEXTS: Record<Locale, Partial<Record<MessageKind, string>>> = {
  ru: {
    reset_code: 'Код для смены пароля TripMe: {code}. Никому его не сообщайте.',
    sign_code: 'Kod: {code}. Podtverzhdayu dogovor {ref} na summu {amount} sum i usloviya otmeny (FPR). TripMe',
  },
  uz: {
    reset_code: 'TripMe parolini o\'zgartirish kodi: {code}. Uni hech kimga bermang.',
    sign_code: 'Kod: {code}. {ref} shartnomasini {amount} so\'m summaga va bekor qilish shartlarini (FPR) tasdiqlayman. TripMe',
  },
  en: {
    reset_code: 'Your TripMe password reset code: {code}. Do not share it with anyone.',
    sign_code: 'Code: {code}. I accept contract {ref} for {amount} sum and its cancellation terms (FPR). TripMe',
  },
}

const fill = (template: string, params: Params): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => params[key] ?? '')

const localeOf = (locale: string): Locale => (['ru', 'uz', 'en'].includes(locale) ? locale : 'ru') as Locale

/** Uzbek texts keep ASCII ' in the source because SMS must match the Eskiz templates; emails and the chat get oʻ / gʻ. */
const written = (text: string, locale: string): string => (localeOf(locale) === 'uz' ? uzLetters(text) : text)

const RECEIPT_LINES: Record<Locale, string> = {
  ru: 'Фискальный чек: {url}',
  uz: 'Fiskal chek: {url}',
  en: 'Fiscal receipt: {url}',
}

export const withReceipt = (text: string, locale: string, url: string | null): string =>
  url ? `${text}\n${written(fill(RECEIPT_LINES[localeOf(locale)], { url: '' }), locale)}${url}` : text

export function messageText(kind: MessageKind, locale: string, params: Params = {}): { subject: string, text: string } {
  const [subject, text] = TEXTS[localeOf(locale)][kind]

  return { subject: written(fill(subject, params), locale), text: written(fill(text, params), locale) }
}

export function smsText(kind: MessageKind, locale: string, params: Params = {}): string {
  return fill(SMS_TEXTS[localeOf(locale)][kind] ?? TEXTS[localeOf(locale)][kind][1], params)
}

export function threadText(kind: MessageKind, locale: string, params: Params = {}): string {
  const texts = TEXTS[(['ru', 'uz', 'en'].includes(locale) ? locale : 'ru') as Locale]
  const withoutLink = texts[kind][1].replace(/\s*[^.!?]*\{link\}[^.!?]*[.!?]?/, '').trim()

  return written(fill(withoutLink || `${texts[kind][0]}.`, params), locale)
}
