/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const PAGES = ['home', 'blog'] as const

export type ContentPage = typeof PAGES[number]

export const LIST_KINDS = ['cards', 'features', 'faq', 'reviews'] as const

export type ListKind = typeof LIST_KINDS[number]

export const SECTION_KINDS = ['hero', 'featured', 'cards', 'features', 'faq', 'feed', 'banner', 'media', 'cta', 'quote', 'text', 'spotlight', 'search', 'contact', 'carousel', 'reviews'] as const

export type SectionKind = typeof SECTION_KINDS[number]

export const SECTION_SOURCES = ['list', 'posts', 'none'] as const

export type SectionSource = typeof SECTION_SOURCES[number]

export const BADGE_TYPES = ['primary', 'secondary', 'sale'] as const

export type BadgeType = typeof BADGE_TYPES[number]

export const FEATURE_ICONS = ['trophy', 'support', 'shield', 'doc', 'medal', 'plane', 'star', 'clock', 'users', 'globe', 'tag', 'check', 'calendar', 'pin', 'wave', 'kids'] as const

export type FeatureIcon = typeof FEATURE_ICONS[number]

export const FEED_PAGE_SIZES = [6, 9, 12, 18, 24] as const

export const SPOTLIGHT_SIZES = [3, 4, 5, 6] as const

export const BANNER_STYLES = ['card', 'wide'] as const

export const BLOCK_TONES = ['light', 'brand', 'dark'] as const

export const IMAGE_SIDES = ['left', 'right'] as const

export const HERO_ACCENTS = ['pill', 'none', 'color', 'underline', 'marker', 'shadow', 'frame', 'gold'] as const

export interface IItemFields {
  image: boolean
  link: boolean
  badge: boolean
  icon: boolean
  rating?: boolean
  subtitle?: boolean
}

export interface IBlockRule {
  pages: readonly ContentPage[]
  sources: readonly SectionSource[]
  layout: boolean
  link: boolean
  titleRequired: boolean
  bodyRequired: boolean
  item: IItemFields
}

const NO_ITEMS: IItemFields = { image: false, link: false, badge: false, icon: false }

const BOTH: readonly ContentPage[] = ['home', 'blog']

const STANDALONE = { sources: ['none'] as const, layout: false, item: NO_ITEMS }

export const BLOCK_RULES: Record<SectionKind, IBlockRule> = {
  hero: {
    bodyRequired: false,
    pages: ['blog'],
    sources: ['none'],
    layout: false,
    link: false,
    titleRequired: true,
    item: NO_ITEMS,
  },
  featured: {
    bodyRequired: false,
    pages: ['blog'],
    sources: ['posts'],
    layout: false,
    link: false,
    titleRequired: false,
    item: NO_ITEMS,
  },
  cards: {
    bodyRequired: false,
    pages: ['home', 'blog'],
    sources: ['list', 'posts'],
    layout: true,
    link: true,
    titleRequired: true,
    item: { image: true, link: true, badge: true, icon: false },
  },
  features: {
    bodyRequired: false,
    pages: ['home', 'blog'],
    sources: ['list'],
    layout: false,
    link: false,
    titleRequired: true,
    item: { image: true, link: false, badge: false, icon: true },
  },
  faq: {
    bodyRequired: false,
    pages: ['home', 'blog'],
    sources: ['list'],
    layout: false,
    link: false,
    titleRequired: true,
    item: NO_ITEMS,
  },
  feed: {
    bodyRequired: false,
    pages: ['blog'],
    sources: ['posts'],
    layout: false,
    link: false,
    titleRequired: false,
    item: NO_ITEMS,
  },
  banner: { ...STANDALONE, pages: BOTH, link: true, titleRequired: true, bodyRequired: false },
  media: { ...STANDALONE, pages: BOTH, link: true, titleRequired: true, bodyRequired: false },
  cta: { ...STANDALONE, pages: BOTH, link: true, titleRequired: true, bodyRequired: false },
  quote: { ...STANDALONE, pages: BOTH, link: false, titleRequired: false, bodyRequired: true },
  text: { ...STANDALONE, pages: BOTH, link: false, titleRequired: false, bodyRequired: true },
  spotlight: {
    pages: BOTH,
    sources: ['posts'],
    layout: false,
    link: true,
    titleRequired: false,
    bodyRequired: false,
    item: NO_ITEMS,
  },
  search: { ...STANDALONE, pages: ['home'], link: false, titleRequired: false, bodyRequired: false },
  contact: { ...STANDALONE, pages: BOTH, link: false, titleRequired: false, bodyRequired: false },
  carousel: {
    bodyRequired: false,
    pages: BOTH,
    sources: ['list', 'posts'],
    layout: false,
    link: false,
    titleRequired: false,
    item: { image: true, link: true, badge: true, icon: false },
  },
  reviews: {
    bodyRequired: false,
    pages: BOTH,
    sources: ['list'],
    layout: false,
    link: false,
    titleRequired: false,
    item: { image: true, link: false, badge: false, icon: false, rating: true, subtitle: true },
  },
}

export const RATING_MIN = 1

export const RATING_MAX = 5

export const ratingOf = (value: unknown): number | null => {
  const rating = Number(value)

  return Number.isInteger(rating) && rating >= RATING_MIN && rating <= RATING_MAX ? rating : null
}

const LIST_FOR: Partial<Record<SectionKind, ListKind>> = { carousel: 'cards' }

export const listKindFor = (kind: SectionKind): string => LIST_FOR[kind] ?? kind

export const SINGLE_KINDS: SectionKind[] = ['search', 'contact']

export interface ISectionSettings {
  image_url?: string | null
  image_url_dark?: string | null
  overlay?: number | null
  overlay_dark?: number | null
  page_size?: number
  exclude_featured?: boolean
  style?: typeof BANNER_STYLES[number]
  tone?: typeof BLOCK_TONES[number]
  image_side?: typeof IMAGE_SIDES[number]
  list_size?: number
  accent?: typeof HERO_ACCENTS[number]
}

const oneOf = <T extends string>(options: readonly T[], value: unknown): T =>
  options.includes(value as T) ? value as T : options[0]!

const imageOf = (input: Record<string, unknown>, key: 'image_url' | 'image_url_dark' = 'image_url'): string | null =>
  (typeof input[key] === 'string' ? (input[key] as string).trim() : '') || null

export const THEME_IMAGE_KINDS: SectionKind[] = ['search', 'hero', 'banner', 'media']

const overlayOf = (value: unknown): number | null => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN

  return Number.isFinite(number) ? Math.min(100, Math.max(0, Math.round(number))) : null
}

const imagesOf = (kind: SectionKind, input: Record<string, unknown>): Pick<ISectionSettings, 'image_url' | 'image_url_dark'> =>
  THEME_IMAGE_KINDS.includes(kind)
    ? { image_url: imageOf(input), image_url_dark: imageOf(input, 'image_url_dark') }
    : { image_url: imageOf(input) }

export function sectionSettings(kind: SectionKind, raw: unknown): ISectionSettings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>

  if (kind === 'search') {
    return {
      ...imagesOf(kind, input),
      accent: oneOf(HERO_ACCENTS, input.accent),
      overlay: overlayOf(input.overlay),
      overlay_dark: overlayOf(input.overlay_dark),
    }
  }

  if (kind === 'hero' || kind === 'quote') return imagesOf(kind, input)

  if (kind === 'banner') {
    return { ...imagesOf(kind, input), style: oneOf(BANNER_STYLES, input.style), tone: oneOf(BLOCK_TONES, input.tone) }
  }

  if (kind === 'media') return { ...imagesOf(kind, input), image_side: oneOf(IMAGE_SIDES, input.image_side) }

  if (kind === 'cta') return { tone: oneOf(BLOCK_TONES, input.tone === undefined ? 'brand' : input.tone) }

  if (kind === 'spotlight') {
    const size = Number(input.list_size)

    return { list_size: SPOTLIGHT_SIZES.includes(size as never) ? size : 4 }
  }

  if (kind === 'feed') {
    const size = Number(input.page_size)

    return {
      page_size: FEED_PAGE_SIZES.includes(size as never) ? size : 9,
      exclude_featured: input.exclude_featured !== false,
    }
  }

  return {}
}

export const isPage = (value: unknown): value is ContentPage => PAGES.includes(value as ContentPage)

export const isListKind = (value: unknown): value is ListKind => LIST_KINDS.includes(value as ListKind)

export const isSectionKind = (value: unknown): value is SectionKind =>
  SECTION_KINDS.includes(value as SectionKind)

export const isSectionSource = (value: unknown): value is SectionSource =>
  SECTION_SOURCES.includes(value as SectionSource)

export const isBadgeType = (value: unknown): value is BadgeType =>
  BADGE_TYPES.includes(value as BadgeType)

export const isFeatureIcon = (value: unknown): value is FeatureIcon =>
  FEATURE_ICONS.includes(value as FeatureIcon)

export const normaliseAnchor = (value: string | null | undefined): string | null =>
  value
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || null

export const CONTACT_ANCHOR = 'contact'

export const HOT_ANCHOR = 'hot'

export const HOT_KINDS: SectionKind[] = ['cards', 'featured', 'carousel']

export const anchorFor = (kind: SectionKind, value: string | null | undefined): string | null =>
  kind === 'contact' ? CONTACT_ANCHOR : normaliseAnchor(value)

export interface ISectionShape {
  kind: SectionKind
  source: SectionSource
  list_id?: string | null
  layout_id?: string | null
  anchor?: string | null
  translations?: Array<{ title: string, body?: string | null }>
  settings?: unknown
}

export const PICTURE_KINDS: SectionKind[] = ['hero', 'banner', 'media']

const hasPicture = (section: ISectionShape): boolean =>
  PICTURE_KINDS.includes(section.kind) && Boolean(sectionSettings(section.kind, section.settings).image_url)

export function sectionProblem(
  sections: ISectionShape[],
  listKinds: Map<string, string>,
  page: ContentPage = 'home',
): string | null {
  const anchors = new Set<string>()
  const singles = new Set<SectionKind>()

  for (const [index, section] of sections.entries()) {
    const rule = BLOCK_RULES[section.kind]
    const at = `Section ${index + 1}`

    if (!rule.pages.includes(page)) return `${at}: "${section.kind}" does not belong on the ${page} page`

    if (SINGLE_KINDS.includes(section.kind)) {
      if (singles.has(section.kind)) return `${at}: a page can hold only one "${section.kind}" block`

      singles.add(section.kind)
    }

    if (!rule.sources.includes(section.source)) return `${at}: "${section.kind}" cannot show "${section.source}"`

    if (rule.titleRequired && !hasPicture(section) && section.translations && !section.translations.some(t => t.title?.trim())) {
      return `${at}: needs a heading in at least one language`
    }

    if (rule.bodyRequired && section.translations && !section.translations.some(t => t.body?.trim())) {
      return `${at}: needs text in at least one language`
    }

    if (rule.layout && !section.layout_id) return `${at}: pick a layout`

    if (section.source === 'list') {
      const kind = listKinds.get(section.list_id ?? '')

      if (!kind) return `${at}: pick a list`

      if (kind !== listKindFor(section.kind)) return `${at}: a "${kind}" list cannot fill a "${section.kind}" section`
    }

    const anchor = anchorFor(section.kind, section.anchor)

    if (anchor === CONTACT_ANCHOR && section.kind !== 'contact') return `${at}: anchor "${CONTACT_ANCHOR}" belongs to the contacts block`

    if (anchor === HOT_ANCHOR && !HOT_KINDS.includes(section.kind)) return `${at}: anchor "${HOT_ANCHOR}" belongs to the hot destinations block`

    if (anchor && anchors.has(anchor)) return `${at}: anchor "${anchor}" is already used`

    if (anchor) anchors.add(anchor)
  }

  return null
}
