import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common'
import { HotelsService } from './hotels.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('hotels')
export class HotelsController {
  constructor(private readonly hotels: HotelsService) {}

  @Get(':id')
  one(@Param('id', ParseUUIDPipe) id: string) {
    return this.hotels.published(id)
  }
}
