import 'reflect-metadata'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import dataSource from '~/shared/database/data-source'
import { StorageService } from '~/shared/storage/storage.service'
import type { IStoredObject } from '~/shared/storage/storage.service'
import { OrderDocumentEntity } from '~/modules/orders/order-document.entity'
import { confirmedRewrites, inFolder, planCopy, planRemoval } from '../privatize.plan'
import type { IDocumentRow } from '../privatize.plan'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const FOLDER = 'documents'

const USAGE = `usage: node dist/modules/orders/documents/cli/privatize-documents.js [--apply | --delete-public] [--out=<file>]

  (no flag)        dry run: reads the rows and both buckets, changes nothing
  --apply          copies public ${FOLDER}/* objects into the private bucket and points order_documents at them,
                   then writes the public copies that are safe to delete to --out
  --delete-public  deletes public ${FOLDER}/* objects that have an equal private copy and no row still using them
  --out=<file>     where --apply writes the list (default ./public-documents-to-remove.txt)`

function arg(name: string): string | undefined {
  const found = process.argv.find(a => a.startsWith(`--${name}=`))

  return found?.slice(name.length + 3)
}

async function bucketObjects(storage: StorageService): Promise<{ publicObjects: IStoredObject[], privateObjects: IStoredObject[] }> {
  const privateObjects = await storage.objects(`${FOLDER}/`, 'private').catch((error: unknown) => {
    throw new Error(`cannot read the private bucket "${storage.bucketName('private')}" — create it first (${String(error)})`)
  })
  const publicObjects = inFolder(await storage.objects(`${FOLDER}/`, 'public'), FOLDER)

  return { publicObjects, privateObjects }
}

async function readRows(): Promise<IDocumentRow[]> {
  const rows = await dataSource.getRepository(OrderDocumentEntity).find({ select: { id: true, path: true, url: true } })

  return rows.map(row => ({ id: row.id, path: row.path, url: row.url ?? '' }))
}

async function assertPrivate(storage: StorageService, sample: string | undefined): Promise<void> {
  const url = sample ? storage.publicUrlOf(sample, 'private') : null

  if (!url) return

  const response = await fetch(url, { headers: { Range: 'bytes=0-0' } })

  await response.body?.cancel()

  if (response.ok) {
    throw new Error(`the bucket "${storage.bucketName('private')}" serves files publicly — switch "Public bucket" off, then run --apply again`)
  }
}

async function dryRun(storage: StorageService): Promise<void> {
  const rows = await readRows()
  const { publicObjects, privateObjects } = await bucketObjects(storage)
  const plan = planCopy(rows, publicObjects, privateObjects)

  console.log(`rows: ${rows.length} (${plan.alreadyPrivate} already private)`)
  console.log(`public ${FOLDER}/* objects: ${publicObjects.length}, private: ${privateObjects.length}`)
  console.log(`--apply would copy ${plan.copy.length} object(s) and point ${plan.rewrite.length} row(s) at the private bucket`)

  for (const row of plan.missing) console.log(`  missing in both buckets: row ${row.id} → ${row.path}`)
}

async function apply(storage: StorageService, out: string): Promise<void> {
  const rows = await readRows()
  const before = await bucketObjects(storage)
  const plan = planCopy(rows, before.publicObjects, before.privateObjects)

  let copied = 0

  for (const object of plan.copy) {
    const { body, contentType } = await storage.read(object.path, 'public')

    await storage.put(object.path, body, contentType, 'private')
    copied += 1

    if (copied === 1) await assertPrivate(storage, object.path)
    if (copied % 25 === 0) console.log(`  copied ${copied}/${plan.copy.length}`)
  }

  const after = await bucketObjects(storage)

  await assertPrivate(storage, after.privateObjects[0]?.path)

  const rewrites = confirmedRewrites(rows, after.publicObjects, after.privateObjects)
  const repository = dataSource.getRepository(OrderDocumentEntity)
  let rewritten = 0

  for (const row of rewrites) {
    const result = await repository.update({ id: row.id, url: row.url }, { url: '' })

    rewritten += result.affected ?? 0
  }

  const removal = planRemoval(await readRows(), after.publicObjects, after.privateObjects)

  writeFileSync(out, removal.remove.map(object => object.path).join('\n') + (removal.remove.length ? '\n' : ''))

  console.log(`copied ${copied} object(s), pointed ${rewritten} row(s) at the private bucket`)
  console.log(`${removal.remove.length} public copies are safe to delete — listed in ${out}`)

  for (const row of plan.missing) console.log(`  missing in both buckets, row left as is: ${row.id} → ${row.path}`)
  for (const object of removal.keep) console.log(`  keeping public ${object.path}: ${object.reason}`)
}

async function deletePublic(storage: StorageService): Promise<void> {
  const rows = await readRows()
  const { publicObjects, privateObjects } = await bucketObjects(storage)
  const removal = planRemoval(rows, publicObjects, privateObjects)

  for (const object of removal.remove) await storage.removeObject(object.path, 'public')

  const left = inFolder(await storage.objects(`${FOLDER}/`, 'public'), FOLDER)

  console.log(`deleted ${removal.remove.length} public copies; ${left.length} public ${FOLDER}/* object(s) left`)

  for (const object of removal.keep) console.log(`  kept ${object.path}: ${object.reason}`)
}

async function main(): Promise<void> {
  const applying = process.argv.includes('--apply')
  const deleting = process.argv.includes('--delete-public')

  if (process.argv.includes('--help') || (applying && deleting)) {
    console.log(USAGE)
    process.exit(applying && deleting ? 1 : 0)
  }

  const storage = new StorageService()

  if (!storage.privateConfigured) throw new Error('SUPABASE_S3_* is not set — see .env.example')

  await dataSource.initialize()

  try {
    if (applying) await apply(storage, resolve(arg('out') ?? 'public-documents-to-remove.txt'))
    else if (deleting) await deletePublic(storage)
    else await dryRun(storage)
  }
  finally {
    await dataSource.destroy()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
