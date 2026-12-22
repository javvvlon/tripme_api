import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { aiForbidden } from '~/modules/auth/rules/access.errors'
import { can } from '~/modules/auth/rules/access.rules'
import type { IViewer } from '~/modules/leads/lead.access'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { GeminiClient } from '~/shared/ai/gemini.client'
import type { IGeminiImage } from '~/shared/ai/gemini.client'
import { historyOf, replyOf } from '~/shared/ai/chat'
import { MarketingService } from '~/modules/marketing/marketing.service'
import type { IAssistantAnswer } from '~/modules/marketing/marketing.service'
import { MarketingSettingsEntity } from '~/modules/marketing/selection.entity'
import { DEFAULT_VOICE } from '~/modules/marketing/ai/copywriter'
import { BlogAssistantService } from '~/modules/posts/assistant/blog.assistant.service'
import type { IBlogAssistantAnswer } from '~/modules/posts/assistant/blog.assistant.service'
import { canAskAbout, contextOf, deskSystem, handoffOf, onlyTalks, routeOf, tripmePrompt, tripmeSystem } from './router'
import { ImageStudioService } from './image.service'
import type { IImageAnswer } from './image.service'
import type { AiDomain } from './router'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IAiInput {
  text?: unknown
  history?: unknown
  context?: unknown
  image: IGeminiImage | null
}

export type IAiAnswer =
  | { domain: 'marketing', text: string, marketing: IAssistantAnswer }
  | { domain: 'blog', blog: IBlogAssistantAnswer }
  | { domain: 'image', image: IImageAnswer }
  | { domain: 'general', reply: string, suggestions: string[] }

const MAX_TEXT = 4000

@Injectable()
export class AiService {
  constructor(
    private readonly marketing: MarketingService,
    private readonly blog: BlogAssistantService,
    private readonly gemini: GeminiClient,
    private readonly images: ImageStudioService,
    @InjectRepository(MarketingSettingsEntity) private readonly settings: Repository<MarketingSettingsEntity>,
  ) {}

  async ask(input: IAiInput, viewer: IViewer): Promise<IAiAnswer> {
    const text = typeof input.text === 'string' ? input.text.trim().slice(0, MAX_TEXT) : ''

    if (!text && !input.image) throw new BadRequestException('Write what you need')

    const context = contextOf(typeof input.context === 'string' ? safeJson(input.context) : input.context)
    const history = historyOf(input.history)
    const talk = onlyTalks(viewer.role)
    const routed = talk && !input.image ? null : routeOf(text, Boolean(input.image), context)
    const general = routed ? null : await this.general(text, history, talk)
    const domain: AiDomain = routed ?? general!.domain

    if (!canAskAbout(viewer.role, domain)) throw aiForbidden()

    if (domain === 'marketing') {
      const said = context.pending && !input.image ? `${context.pending}\n\n${text}` : text

      return { domain, text: said, marketing: await this.marketing.assist({ text: said, image: input.image, history }, viewer.id) }
    }

    if (domain === 'blog') return { domain, blog: await this.blog.assist({ text, history, post_id: context.post_id }, viewer.id, can(viewer.role, 'site.publish')) }

    if (domain === 'image') return { domain, image: await this.images.create({ text, history, reference: input.image }) }

    return { domain: 'general', reply: general?.reply ?? '', suggestions: general?.suggestions ?? [] }
  }

  private async general(text: string, history: ReturnType<typeof historyOf>, talk: boolean): Promise<{ domain: AiDomain, reply: string, suggestions: string[] }> {
    if (!this.gemini.configured) throw new ServiceUnavailableException('GEMINI_API_KEY is not set')

    const stored = await this.settings.findOne({ where: { id: 1 } })
    const voice = stored?.voice.trim() || DEFAULT_VOICE
    const raw = await this.gemini.json<unknown>(talk ? deskSystem(voice) : tripmeSystem(voice), tripmePrompt(text, history), { temperature: 0.5 })

    return { domain: talk ? 'general' : handoffOf(raw), ...replyOf(raw) }
  }
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value)
  }
  catch {
    return null
  }
}
