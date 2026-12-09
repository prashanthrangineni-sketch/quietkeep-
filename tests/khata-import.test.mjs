// Customers and items from Khatabook / Vyapar files (RV-QK-3).
// The fixtures are made to look like those apps' exports; a real export from
// the founder's phone is still to be tried (see the PR).
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { readSheetFile, readCsv, understand, money, mobile } from '../src/lib/khata-import.js'

const fx = (n) => readFileSync(new URL('./fixtures/khata/' + n, import.meta.url))

test('Vyapar party report (.xlsx, title rows above the header)', async () => {
  const rows = await readSheetFile('parties.xlsx', fx('vyapar-parties.xlsx'))
  const r = understand(rows)
  assert.equal(r.kind, 'customers')
  assert.deepEqual(r.rows.map((x) => [x.name, x.phone, x.owes]), [
    ['Ramesh Kumar', '9848012345', 1250.5],
    ['Sita & Sons', '9000011111', -300],
    ['Anil', '', 75],
  ])
  assert.equal(r.rows[1].email, 'sita@x.in')
  assert.equal(r.skipped, 2) // the repeated Ramesh (same phone) and the Total row
})

test('Vyapar item list (.xlsx)', async () => {
  const r = understand(await readSheetFile('items.xlsx', fx('vyapar-items.xlsx')))
  assert.equal(r.kind, 'items')
  assert.deepEqual(r.rows[0], { name: 'Toor Dal 1kg', sale: 165, buy: 140, stock: 40, unit: 'pcs', code: 'TD1', barcode: '', hsn: '0713' })
  assert.equal(r.rows[1].stock, 12.5)
  assert.equal(r.rows.length, 2) // "Toor dal 1kg" again is skipped
})

test('Khatabook customer list (.csv, Dr / Cr, comma inside quotes)', async () => {
  const r = understand(await readSheetFile('c.csv', fx('khatabook-customers.csv')))
  assert.equal(r.kind, 'customers')
  assert.deepEqual(r.rows.map((x) => [x.name, x.phone, x.owes]), [
    ['Venkat, Rao', '9848011122', 2400],
    ['Priya', '9848033344', -500],
  ])
})

test('old .xls and PDF are refused with a reason', async () => {
  await assert.rejects(readSheetFile('a.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), /old_xls/)
  await assert.rejects(readSheetFile('a.pdf', new TextEncoder().encode('%PDF-1.4')), /pdf/)
})

test('a sheet with no name column is not guessed at', () => {
  assert.equal(understand(readCsv('a,b\n1,2\n')).kind, null)
})

test('money and phone numbers', () => {
  assert.equal(money('₹1,250.50'), 1250.5)
  assert.equal(money('(300)'), -300)
  assert.equal(money('-300'), -300)
  assert.equal(money('Rs. 40'), 40)
  assert.ok(Number.isNaN(money('')))
  assert.equal(mobile('+91 98480 12345'), '9848012345')
  assert.equal(mobile('040 2345 6789'), '')
  assert.equal(mobile('12345'), '')
})

test('the import screen and the save route use it', () => {
  const page = readFileSync(new URL('../src/app/b/customers/import/page.jsx', import.meta.url), 'utf8')
  assert.ok(page.includes("from '@/lib/khata-import'"))
  const route = readFileSync(new URL('../src/app/api/business/import/route.js', import.meta.url), 'utf8')
  assert.ok(route.includes("requireBizPermission(req, kind === 'items' ? 'inventory' : 'ledger', 'edit')"))
  assert.ok(route.includes('is_public: false'))       // imported items stay out of the online shop
  assert.ok(!/\.upsert\(|\.update\(/.test(route))     // only adds, never changes what is there
  const list = readFileSync(new URL('../src/app/b/customers/page.jsx', import.meta.url), 'utf8')
  assert.ok(list.includes("'/b/customers/import'"))
})
