import { ConflictException } from '@nestjs/common'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const POINTS_DISABLED = 'points_disabled'

/** TripMe Points stay off until the launch order (MAR-STD-002 §1.4). POINTS_ENABLED=1 turns accrual and adjustments on. */
export const pointsEnabled = (): boolean =>
  ['1', 'true', 'on', 'yes'].includes((process.env.POINTS_ENABLED ?? '').trim().toLowerCase())

export function assertPointsEnabled(): void {
  if (!pointsEnabled()) throw new ConflictException({ statusCode: 409, code: POINTS_DISABLED, message: 'TripMe Points are switched off' })
}
