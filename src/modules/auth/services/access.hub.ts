import { Injectable } from '@nestjs/common'
import { Subject, filter, take } from 'rxjs'
import type { Observable } from 'rxjs'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class AccessHub {
  private readonly changes = new Subject<string>()

  changed(userId: string): void {
    this.changes.next(userId)
  }

  of(userId: string): Observable<string> {
    return this.changes.pipe(filter(id => id === userId), take(1))
  }
}
