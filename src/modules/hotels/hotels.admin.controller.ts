import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { Can, CurrentUser } from '~/modules/auth/decorators'
import { can } from '~/modules/auth/rules/access.rules'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { MAX_IMAGE_BYTES } from '~/shared/storage/storage.service'
import type { IUploadedFile } from '~/shared/storage/storage.service'
import { AMENITIES, BEACH_LINES, BEACH_TYPES, HOTEL_KINDS, MAX_PHOTOS, MAX_TOP_AMENITIES, MIN_PHOTOS_TO_PUBLISH, PHOTO_CATEGORIES, SUITS_FOR } from './hotel.contracts'
import { COMPLETENESS_CHECKS, PUBLISH_CHECKS } from './hotel.rules'
import { COUNTRY_LABELS } from '~/modules/suppliers/dictionary/dictionary.seed'
import { HotelsService } from './hotels.service'
import type { IHotelListQuery } from './hotels.service'
import { HotelMatchingService } from './hotel-matching.service'
import type { IMatchingQuery } from './hotel-matching.service'
import { HotelImportService } from './hotel-import.service'
import type { IImportCommitBody } from './hotel-import.service'
import { MAX_IMPORT_BYTES } from './hotel-import'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('cms/hotels')
@UseGuards(AuthGuard, RolesGuard)
@Can('site')
export class HotelsAdminController {
  constructor(
    private readonly hotels: HotelsService,
    private readonly matching: HotelMatchingService,
    private readonly imports: HotelImportService,
  ) {}

  @Get()
  list(@Query() query: IHotelListQuery) {
    return this.hotels.list(query)
  }

  @Get('stats')
  stats() {
    return this.hotels.stats()
  }

  @Get('options')
  options() {
    return {
      kinds: HOTEL_KINDS,
      photo_categories: PHOTO_CATEGORIES,
      suits_for: SUITS_FOR,
      beach_lines: BEACH_LINES,
      beach_types: BEACH_TYPES,
      amenities: AMENITIES,
      checks: COMPLETENESS_CHECKS,
      publish_checks: PUBLISH_CHECKS,
      min_photos: MIN_PHOTOS_TO_PUBLISH,
      max_photos: MAX_PHOTOS,
      max_top_amenities: MAX_TOP_AMENITIES,
      countries: Object.entries(COUNTRY_LABELS)
        .map(([slug, labels]) => ({ slug, label: labels[0] ?? slug }))
        .sort((a, b) => a.label.localeCompare(b.label, 'ru')),
    }
  }

  @Get('matching')
  queue(@Query() query: IMatchingQuery) {
    return this.matching.queue(query)
  }

  @Get('matching/:id')
  match(@Param('id', ParseUUIDPipe) id: string) {
    return this.matching.detail(id)
  }

  @Post('matching/:id/link')
  @HttpCode(200)
  link(@Param('id', ParseUUIDPipe) id: string, @Body() body: { hotel_id?: string }, @CurrentUser() user: IAccessTokenClaims) {
    return this.matching.link(id, body.hotel_id, user.sub)
  }

  @Post('matching/:id/create')
  @HttpCode(200)
  createFromSupplier(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.matching.create(id, user.sub)
  }

  @Post('matching/:id/confirm')
  @HttpCode(200)
  confirm(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.matching.confirm(id, user.sub)
  }

  @Post('matching/:id/reject')
  @HttpCode(200)
  reject(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.matching.reject(id, user.sub)
  }

  @Post('matching/:id/not-hotel')
  @HttpCode(200)
  notHotel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.matching.notHotel(id, user.sub)
  }

  @Post('matching/:id/restore')
  @HttpCode(200)
  restoreRow(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.matching.restore(id, user.sub)
  }

  @Post('matching/:id/skip')
  @HttpCode(200)
  skip(@Param('id', ParseUUIDPipe) id: string) {
    return this.matching.skip(id)
  }

  @Post('import/preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES } }))
  importPreview(@UploadedFile() file: IUploadedFile | undefined, @CurrentUser() user: IAccessTokenClaims) {
    return this.imports.preview(file?.buffer, user.sub)
  }

  @Post('import')
  @Can('site.publish')
  @HttpCode(200)
  importCommit(@Body() body: IImportCommitBody, @CurrentUser() user: IAccessTokenClaims) {
    return this.imports.commit(body ?? {}, user.sub)
  }

  @Post()
  async create(@Body() body: Record<string, unknown>, @CurrentUser() user: IAccessTokenClaims) {
    const hotel = await this.hotels.create(body ?? {}, user.sub)

    return this.hotels.detail(hotel.id)
  }

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.hotels.detail(id)
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: IAccessTokenClaims) {
    return this.hotels.update(id, body ?? {}, user.sub, can(user.role, 'site.publish'))
  }

  @Post(':id/publish')
  @Can('site.publish')
  @HttpCode(200)
  publish(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.hotels.publish(id, user.sub)
  }

  @Post(':id/unpublish')
  @Can('site.publish')
  @HttpCode(200)
  unpublish(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.hotels.unpublish(id, user.sub)
  }

  @Post(':id/archive')
  @Can('site.publish')
  @HttpCode(200)
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.hotels.archive(id, user.sub)
  }

  @Post(':id/restore')
  @Can('site.publish')
  @HttpCode(200)
  restore(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: IAccessTokenClaims) {
    return this.hotels.restore(id, user.sub)
  }

  @Delete(':id')
  @Can('site.publish')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.hotels.remove(id)
  }

  @Get(':id/history')
  history(@Param('id', ParseUUIDPipe) id: string) {
    return this.hotels.events(id)
  }

  @Post(':id/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES } }))
  upload(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: IUploadedFile) {
    return this.hotels.upload(id, file)
  }

  @Post(':id/suppliers/:supplierHotelId/unlink')
  @HttpCode(200)
  unlink(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('supplierHotelId', ParseUUIDPipe) supplierHotelId: string,
    @CurrentUser() user: IAccessTokenClaims,
  ) {
    return this.hotels.unlink(id, supplierHotelId, user.sub)
  }
}
