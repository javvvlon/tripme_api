import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'
import type { Amenities, HotelChanges, HotelEventKind, HotelKind, HotelStatus, HotelTexts, IHotelEventSupplier, IHotelPhoto, MatchState } from './hotel.contracts'

const numeric = {
  to: (value: number | null | undefined) => value ?? null,
  from: (value: string | null) => (value === null ? null : Number(value)),
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('hotels')
export class HotelEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'text', default: '' })
  name!: string

  @Column({ name: 'alt_names', type: 'text', array: true, default: () => `'{}'` })
  altNames!: string[]

  @Column({ type: 'text', default: 'hotel' })
  kind!: HotelKind

  @Column({ type: 'int', nullable: true })
  stars!: number | null

  @Index()
  @Column({ type: 'text', default: '' })
  country!: string

  @Column({ name: 'country_label', type: 'text', default: '' })
  countryLabel!: string

  @Column({ type: 'text', default: '' })
  resort!: string

  @Column({ type: 'text', default: '' })
  address!: string

  @Column({ type: 'double precision', nullable: true })
  lat!: number | null

  @Column({ type: 'double precision', nullable: true })
  lng!: number | null

  @Column({ type: 'text', default: '' })
  airport!: string

  @Column({ name: 'airport_km', type: 'int', nullable: true })
  airportKm!: number | null

  @Column({ name: 'transfer_min', type: 'int', nullable: true })
  transferMin!: number | null

  @Column({ name: 'check_in', type: 'text', default: '' })
  checkIn!: string

  @Column({ name: 'check_out', type: 'text', default: '' })
  checkOut!: string

  @Column({ name: 'opened_year', type: 'int', nullable: true })
  openedYear!: number | null

  @Column({ name: 'renovated_year', type: 'int', nullable: true })
  renovatedYear!: number | null

  @Column({ name: 'suits_for', type: 'text', array: true, default: () => `'{}'` })
  suitsFor!: string[]

  @Column({ type: 'jsonb', default: () => `'{}'` })
  amenities!: Amenities

  @Column({ name: 'top_amenities', type: 'text', array: true, default: () => `'{}'` })
  topAmenities!: string[]

  @Column({ name: 'beach_line', type: 'text', default: '' })
  beachLine!: string

  @Column({ name: 'beach_type', type: 'text', default: '' })
  beachType!: string

  @Column({ name: 'beach_m', type: 'int', nullable: true })
  beachM!: number | null

  @Column({ name: 'territory_ha', type: 'numeric', nullable: true, transformer: numeric })
  territoryHa!: number | null

  @Column({ type: 'jsonb', default: () => `'[]'` })
  photos!: IHotelPhoto[]

  @Column({ type: 'jsonb', default: () => `'{}'` })
  texts!: HotelTexts

  @Index()
  @Column({ type: 'text', default: 'draft' })
  status!: HotelStatus

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt!: Date | null

  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt!: Date | null

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy!: string | null

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy!: string | null

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date
}

@Entity('supplier_hotels')
@Index(['operator', 'code'], { unique: true })
export class SupplierHotelEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'text' })
  operator!: string

  @Column({ type: 'text' })
  code!: string

  @Column({ type: 'text', default: '' })
  name!: string

  @Column({ type: 'int', nullable: true })
  stars!: number | null

  @Column({ type: 'text', nullable: true })
  kind!: string | null

  @Index()
  @Column({ type: 'text', default: '' })
  country!: string

  @Column({ type: 'text', default: '' })
  resort!: string

  @Column({ name: 'raw_resort', type: 'text', default: '' })
  rawResort!: string

  @Column({ type: 'double precision', nullable: true })
  lat!: number | null

  @Column({ type: 'double precision', nullable: true })
  lng!: number | null

  @Column({ type: 'jsonb', default: () => `'{}'` })
  sample!: { rooms?: string[], meals?: string[], price?: number | null, directory?: boolean }

  @Column({ name: 'seen_days', type: 'jsonb', default: () => `'{}'` })
  seenDays!: Record<string, number>

  @Column({ name: 'first_seen_at', type: 'timestamptz', default: () => 'now()' })
  firstSeenAt!: Date

  @Column({ name: 'last_seen_at', type: 'timestamptz', default: () => 'now()' })
  lastSeenAt!: Date

  @Index()
  @Column({ name: 'hotel_id', type: 'uuid', nullable: true })
  hotelId!: string | null

  @Index()
  @Column({ type: 'text', default: 'pending' })
  state!: MatchState

  @Column({ type: 'real', nullable: true })
  score!: number | null

  @Column({ name: 'matched_by', type: 'uuid', nullable: true })
  matchedBy!: string | null

  @Column({ name: 'matched_at', type: 'timestamptz', nullable: true })
  matchedAt!: Date | null

  @Column({ name: 'skipped_until', type: 'timestamptz', nullable: true })
  skippedUntil!: Date | null

  @Column({ name: 'rejected_hotel_ids', type: 'uuid', array: true, default: () => `'{}'` })
  rejectedHotelIds!: string[]
}

@Entity('hotel_events')
export class HotelEventEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ name: 'hotel_id', type: 'uuid' })
  hotelId!: string

  @Column({ type: 'text' })
  kind!: HotelEventKind

  @Column({ type: 'jsonb', default: () => `'{}'` })
  changes!: HotelChanges

  @Column({ type: 'jsonb', nullable: true })
  supplier!: IHotelEventSupplier | null

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId!: string | null

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date
}
