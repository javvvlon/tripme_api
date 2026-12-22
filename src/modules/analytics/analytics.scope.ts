import { can } from '~/modules/auth/rules/access.rules'
import type { UserRole } from '~/modules/auth/contracts/auth'
import type { AnalyticsReport } from './analytics.compute'

type Mix = Partial<AnalyticsReport['mix']>

type Kpis = Partial<AnalyticsReport['kpis']['current']>

export interface IScopedReport extends Partial<Omit<AnalyticsReport, 'mix' | 'kpis' | 'trend'>> {
  period: AnalyticsReport['period']
  kpis?: { current: Kpis, previous: Kpis }
  trend?: Array<Partial<AnalyticsReport['trend'][number]>>
  mix: Mix
}

const reachOf = (kpis: AnalyticsReport['kpis']['current']): Kpis => ({
  leads: kpis.leads,
  paidOrders: kpis.paidOrders,
  conversion: kpis.conversion,
})

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export function reportFor(report: AnalyticsReport, role: UserRole): IScopedReport {
  const sales = can(role, 'analytics.sales')
  const channels = can(role, 'analytics.channels')
  const { destinations, stars, hotels, operators } = report.mix

  return {
    period: report.period,
    ...(sales
      ? {
          usdRate: report.usdRate,
          kpis: report.kpis,
          trend: report.trend,
          attention: report.attention,
          managers: report.managers,
        }
      : channels
        ? {
            kpis: { current: reachOf(report.kpis.current), previous: reachOf(report.kpis.previous) },
            trend: report.trend.map(({ date, leads, paid }) => ({ date, leads, paid })),
          }
        : {}),
    ...(channels ? { funnel: report.funnel } : {}),
    ...(can(role, 'analytics.rejections') ? { rejections: report.rejections } : {}),
    mix: {
      ...(sales ? { destinations, stars, hotels } : {}),
      ...(can(role, 'analytics.operators') ? { operators } : {}),
      ...(channels ? { channels: report.mix.channels } : {}),
    },
  }
}
