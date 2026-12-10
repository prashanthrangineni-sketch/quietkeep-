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
  // Ramesh Kumar is in the file twice with different balances: not guessed,
  // shown to the owner to add by hand.
  assert.deepEqual(r.rows.map((x) => [x.name, x.phone, x.owes]), [
    ['Sita & Sons', '9000011111', -300],
    ['Anil', '', 75],
  ])
  assert.deepEqual(r.unsure, ['Ramesh Kumar'])
  assert.equal(r.rows[0].email, 'sita@x.in')
  assert.equal(r.skipped, 1) // the Total row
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

// Independent check, 10 Dec: each money/sign case it found.
test('the shop owes: Type column, curly apostrophe, Credit, Dena, trailing minus, U+2212', () => {
  const owes = (csv) => understand(readCsv(csv)).rows.map((x) => x.owes)
  assert.deepEqual(owes("Name,Mobile Number,Net Balance,Type\nSita,9912345679,200,You'll Give\nRavi,9912345670,300,You'll Get"), [-200, 300])
  assert.deepEqual(owes('Name,Balance\nA,200 You\u2019ll Give\nB,200 Credit\nC,200 Dena\nD,500-\nE,\u2212500\nF,200 Dr'), [-200, -200, -200, -500, -500, 200])
  assert.deepEqual(owes('Name,You\u2019ll Get,You\u2019ll Give\nA,500,0\nB,0,200'), [500, -200])
  assert.deepEqual(owes('Name,To Receive,To Pay\nA,800,0\nB,0,90'), [800, -90])
  assert.deepEqual(owes('Name,Amount,Type\nA,400,Dr\nB,400,Cr'), [400, -400])
  for (const h of ['Balance (₹)', 'Opening Balance', 'Balance Amount']) assert.deepEqual(owes(`Name,${h}\nA,650`), [650], h)
})

test('Excel numbers: float leftovers and E-notation are read as numbers', () => {
  assert.equal(money('1.1368683772161603E-13') < 0.001, true)
  assert.equal(money('-5.0000000000000001E-3'), -0.005)
  assert.equal(money('1e-05'), 0.00001)
  assert.ok(Number.isNaN(money('1.5e20')))
  assert.deepEqual(understand(readCsv('Name,Balance\nA,1.1368683772161603E-13')).rows[0].owes, 0)
})

test('repeats: same row twice is one; same phone, two names are two people', () => {
  const r = understand(readCsv('Name,Mobile,Balance\nRavi,9848000001,100\nRavi,9848000001,100\nMom,9848000003,10\nDad,9848000003,20'))
  assert.deepEqual(r.rows.map((x) => x.name), ['Ravi', 'Mom', 'Dad'])
  assert.equal(r.skipped, 1)
})

test('stock is the quantity, not the stock value; phones written as decimals', () => {
  const r = understand(readCsv('Item Name,Sale Price,Purchase Price,Stock Value,Stock Qty\nOil,150,130,6500,50'))
  assert.equal(r.rows[0].stock, 50)
  assert.equal(mobile('9848012345.0'), '9848012345')
  assert.equal(mobile('9.848012345E9'), '9848012345')
  assert.equal(mobile('98480123451'), '')
})

test('semicolon CSV, header far down, and the 2,000-row limit is reported', () => {
  assert.equal(understand(readCsv('Name;Mobile;Balance\nA;9848000001;5')).rows[0].owes, 5)
  const far = Array.from({ length: 19 }, () => 'title').join('\n') + '\nName,Balance\nA,5'
  assert.equal(understand(readCsv(far)).rows.length, 1)
  const big = 'Name,Balance\n' + Array.from({ length: 2005 }, (_, i) => `P${i},1`).join('\n')
  const r = understand(readCsv(big))
  assert.equal(r.rows.length, 2000)
  assert.equal(r.cut, 5)
})

test('the import route only adds rows, reads every page, and checks permission', () => {
  const src = readFileSync(new URL('../src/app/api/business/import/route.js', import.meta.url), 'utf8')
  assert.ok(!/\.upsert\(|\.update\(|\.delete\(/.test(src), 'never changes or removes existing rows')
  assert.match(src, /requireBizPermission\(req, kind === 'items' \? 'inventory' : 'ledger', 'edit'\)/)
  assert.match(src, /\.range\(/, 'reads past the 1,000-row page')
  assert.equal((src.match(/await insertAll\(db,/g) || []).length, 2, 'both kinds insert in batches')
  assert.match(src, /typeof v === 'string' \|\| typeof v === 'number'/, 'odd values are not turned into text')
  assert.match(src, /Number\.isFinite\(v\)/)
})

test('the import screen explains sign-in, permission, unsure rows and the cut', () => {
  const src = readFileSync(new URL('../src/app/b/customers/import/page.jsx', import.meta.url), 'utf8')
  for (const k of ['eSignIn', 'eNoRight', 'unsure', 'cut', 'advanceNote']) assert.ok(src.includes(`'${k}'`), k)
  assert.match(src, /disabled=\{busy \|\| n === 0\}/)
})

test('second check: Hindi/Telugu "shop owes" words, Give, totals, current vs opening balance', () => {
  const owes = (csv) => understand(readCsv(csv)).rows.map((r) => r.owes)
  assert.deepEqual(owes('Name,Phone,Amount,Type\nB,9811111108,300,देना है'), [-300])
  assert.deepEqual(owes('Name,Phone,Amount,Type\nB,9811111108,300,आपको देने हैं'), [-300])
  assert.deepEqual(owes('Name,Phone,Amount,Type\nB,9811111108,300,మీరు ఇవ్వాలి'), [-300])
  assert.deepEqual(owes('Name,Phone,Amount,Type\nB,9811111108,300,Give\nC,9811111109,300,Get'), [-300, 300])
  assert.deepEqual(owes('Name,Phone,Balance\nB,9811111108,₹300 देना है'), [-300])
  const t = understand(readCsv('Name,Balance\nA,100\nTotals,100\nSub Total,100\nSubtotal,100\nकुल,100\nమొత్తం,100\nTOTAL:,100'))
  assert.deepEqual(t.rows.map((r) => r.name), ['A'])
  assert.deepEqual(owes('Party Name,Phone No.,Opening Balance,Current Balance\nA,9811111119,100,700'), [700])
  assert.deepEqual(owes('Name,Contact No,Email,Address,Opening Balance Date,Opening Balance\nA,9811111121,,Hyd,01/04/2026,900'), [900])
  assert.deepEqual(owes('Name,Phone,Balance Type,Balance\nA,9811111101,Dr,500\nB,9811111102,Cr,300'), [500, -300])
  const huge = understand(readCsv('Name,Balance\nA,10000000000\nB,5'))
  assert.deepEqual(huge.rows.map((r) => r.name), ['B'])
  assert.deepEqual(huge.unsure, ['A'])
})

test('second check: Indic headers, far header, title-line CSV, phones, min stock, honest cut', () => {
  assert.equal(understand(readCsv('नाम,मोबाइल नंबर,बकाया\nराम,9848012345,50')).rows[0].owes, 50)
  assert.equal(understand(readCsv('పేరు,ఫోన్,బాకీ\nరాము,9848012345,50')).rows[0].phone, '9848012345')
  assert.equal(understand(readCsv('Name of Party,Contact,Balance\nA,9848012345,5')).rows[0].phone, '9848012345')
  assert.equal(understand(readCsv('Ledger Name,Balance\nA,5')).rows.length, 1)
  const far = Array.from({ length: 34 }, () => 'title').join('\n') + '\nName,Balance\nA,5'
  assert.equal(understand(readCsv(far)).rows.length, 1)
  assert.equal(understand(readCsv('Customer List, ABC Stores\nName\tPhone\tBalance\nA\t9848012345\t5')).rows[0].owes, 5)
  assert.equal(mobile('9.85E+09'), '')
  assert.equal(mobile('9.84801E+09'), '')
  assert.equal(mobile('0091 98480 12345'), '9848012345')
  assert.equal(mobile('९८४८०१२३४५'), '9848012345')
  assert.equal(understand(readCsv('Item Name,Sale Price,Minimum Stock Qty,Stock Qty\nSoap,40,5,120')).rows[0].stock, 120)
  assert.equal(understand(readCsv('Item Name,Stock\nSalt,0.125')).rows[0].stock, 0.125)
  const big = 'Name,Balance\n' + Array.from({ length: 5000 }, (_, i) => `P${i},1`).join('\n')
  const r = understand(readCsv(big))
  assert.equal(r.rows.length, 2000)
  assert.equal(r.cut, 3000)
})

test('second check: the route keeps two names on one mobile, and a null body is a 400', () => {
  const src = readFileSync(new URL('../src/app/api/business/import/route.js', import.meta.url), 'utf8')
  assert.match(src, /phoneNames\.get\(phone\)\?\.has\(n\)/)
  assert.match(src, /\(await req\.json\(\)\.catch\(\(\) => null\)\) \|\| \{\}/)
  assert.match(src, /num\(r\?\.stock, 3\)/)
})

test('third check: who gives decides the sign; crore is not guessed; names that start with Total are kept', () => {
  const owes = (csv) => understand(readCsv(csv)).rows.map((r) => r.owes)
  assert.deepEqual(owes('Name,Phone,Amount,Type\nA,9822222219,500,మీకు ఇవ్వాలి\nB,9822222220,300,మీరు ఇవ్వాలి'), [500, -300])
  // Words we do not know next to an amount are not guessed: check by hand.
  assert.deepEqual(understand(readCsv('Name,Phone,Balance\nA,9822222211,500 (will give on Friday)')).unsure, ['A'])
  assert.deepEqual(owes('Name,Phone,Amount,Type\nA,9822222212,500,Customer will give\nB,9822222213,500,Credit Given\nC,9822222214,500,Give\nD,9822222215,500,You\'ll Give'), [500, 500, -500, -500])
  assert.deepEqual(owes('Name,Phone,Receivable/(Payable)\nA,9822222216,500\nB,9822222217,(300)'), [500, -300])
  const crore = understand(readCsv('Name,Phone,Balance\nA,9822222218,₹1.2 Cr\nB,9822222221,500.00 Cr'))
  assert.deepEqual(crore.unsure, ['A'])
  assert.deepEqual(crore.rows.map((r) => r.owes), [-500])
  const acct = understand(readCsv('Bank Account Name,Party Name,Phone No.,Receivable Balance\nSBI Current,Anil,9822222201,500'))
  assert.equal(acct.rows[0].name, 'Anil')
  const t = understand(readCsv('Name,Phone,Balance\nTotal Stores,9822222231,900\nकुल दीप,9822222235,70\nTotal (2 parties),,970\nGRAND TOTAL,,970\nSub-Total:,,970'))
  assert.deepEqual(t.rows.map((r) => r.name), ['Total Stores', 'कुल दीप'])
  assert.deepEqual(owes('Name,Balance (as of date)\nA,450'), [450])
  assert.deepEqual(understand(readCsv('Name,Balance\nA,"99,99,99,999"')).unsure, ['A'])
})

test('third check: items keep "Total" names and prefer current stock; the cut counts past 100,000 rows', () => {
  const it = understand(readCsv('Item Name,Sale Price,Opening Stock,Current Stock\nDal,120,50,35\nTotal Wash Detergent,99,12,12'))
  assert.deepEqual(it.rows.map((r) => [r.name, r.stock]), [['Dal', 35], ['Total Wash Detergent', 12]])
  assert.equal(understand(readCsv('Item Name,Opening Stock\nDal,50')).rows[0].stock, 50)
  const big = 'Name,Balance\n' + Array.from({ length: 120000 }, (_, i) => `P${i},1`).join('\n')
  assert.equal(understand(readCsv(big)).cut, 118000)
})

test('third check: a new name on a mobile the shop already has is listed, not added; the Hindi "owes" says "you will get"', () => {
  const src = readFileSync(new URL('../src/app/api/business/import/route.js', import.meta.url), 'utf8')
  assert.match(src, /phoneNames\.has\(phone\) && !fromFile\.has\(phone\)\) \{ phoneTaken\.push\(name\); continue; \}/)
  const page = readFileSync(new URL('../src/app/b/customers/import/page.jsx', import.meta.url), 'utf8')
  assert.ok(page.includes("t('phoneTaken'"))
  const hi = readFileSync(new URL('../src/lib/biz-words/hi.js', import.meta.url), 'utf8')
  assert.ok(hi.includes('owes: "आपको {amount} मिलने हैं"'))
})

test('fourth check: the sign comes only from known words; anything else is checked by hand', () => {
  const read = (csv) => { const r = understand(readCsv(csv)); return { owes: r.rows.map((x) => x.owes), unsure: r.unsure } }
  const typ = (t, n = 500) => read(`Name,Phone,Amount,Type\nA,9822222201,${n},${t}`)
  for (const t of ['Shop will give', 'We will give', 'You will pay', 'आपको लौटाने हैं', 'ग्राहक को लौटाना है', 'మీరు చెల్లించాలి', "You'll Give", 'Cr', 'Dena'])
    assert.deepEqual(typ(t).owes, [-500], t)
  for (const t of ['Customer to pay', 'Party to pay', 'వారు ఇవ్వాలి', 'కస్టమర్ ఇవ్వాలి', 'మీకు ఇవ్వాలి', "You'll Get", 'Dr', 'Lena', 'Customer'])
    assert.deepEqual(typ(t).owes, [500], t)
  for (const t of ['Settled maybe', 'You Got', 'check later'])
    assert.deepEqual(typ(t), { owes: [], unsure: ['A'] }, t)
  const cellOf = (c) => read(`Name,Phone,Balance\nA,9822222201,"${c}"`)
  assert.deepEqual(cellOf('₹500 - shop will give').owes, [-500])
  assert.deepEqual(cellOf('మీకు ₹500 ఇవ్వాలి').owes, [500])
  assert.deepEqual(cellOf('आपको ₹300 लौटाने हैं').owes, [-300])
  assert.deepEqual(cellOf('you owe ₹300').owes, [-300])
  assert.deepEqual(cellOf('owes you ₹300').owes, [300])
  assert.deepEqual(read('Name,Phone,Balance,Type\nA,9822222201,300 Dr,Cr').unsure, ['A'])   // cell and Type disagree
})

test('fourth check: Total rows with words after Total, Bal. headers, honest cut count', () => {
  const t = understand(readCsv('Name,Phone,Balance\nA,9822222201,30\nTotal Amount,,30\nTotal Customers: 2,,30\nTotal Balance,,30\nTOTAL -,,30\nTotal=,,30\nकुल योग,,10\nकुल राशि,,10\nమొత్తం బాకీ,,10\nTotal Stores,9822222231,900'))
  assert.deepEqual(t.rows.map((r) => r.name), ['A', 'Total Stores'])
  assert.deepEqual(understand(readCsv('Name,Bal. as on 31/03/2026\nA,120')).rows[0].owes, 120)
  assert.deepEqual(understand(readCsv('Name,Closing Bal.\nA,130')).rows[0].owes, 130)
  const lines = ['Name,Address,Balance']
  for (let i = 0; i < 150000; i++) lines.push(i % 2 ? `P${i},"line one\nline two",1` : `P${i},x,1`)
  lines.push('Total,,150000')
  assert.equal(understand(readCsv(lines.join('\n'))).cut, 148000)
})

test('fifth check: the number sign, the header and the words must agree, or it is checked by hand', () => {
  const read = (csv) => { const r = understand(readCsv(csv)); return { owes: r.rows.map((x) => x.owes), unsure: r.unsure } }
  const hand = { owes: [], unsure: ['A'] }
  assert.deepEqual(read("Name,Phone,Balance,Type\nA,9822222201,-500,You'll Get"), hand)
  assert.deepEqual(read('Name,Phone,Balance,Type\nA,9822222201,(500),Dr'), hand)
  assert.deepEqual(read('Name,Phone,Balance\nA,9822222201,-500 Dr'), hand)
  assert.deepEqual(read("Name,Phone,Receivable Balance,Type\nA,9822222201,500,You'll Give"), hand)
  assert.deepEqual(read("Name,Phone,You'll Get\nA,9822222201,500 Cr"), hand)
  assert.deepEqual(read("Name,Phone,You'll Give\nA,9822222201,500 Dr"), hand)
  assert.deepEqual(read("Name,Phone,Payable Balance,Type\nA,9822222201,500,You'll Get"), hand)
  // agreeing hints still work
  assert.deepEqual(read('Name,Phone,Balance\nA,9822222201,-500').owes, [-500])
  assert.deepEqual(read('Name,Phone,Balance\nA,9822222201,-500 Cr').owes, [-500])
  assert.deepEqual(read("Name,Phone,Receivable Balance,Type\nA,9822222201,500,You'll Get").owes, [500])
  assert.deepEqual(read("Name,Phone,You'll Give\nA,9822222201,500 Cr").owes, [-500])
  assert.deepEqual(read("Name,Phone,You'll Give,Type\nA,9822222201,500,You'll Give").owes, [-500])
})

test('fifth check: Op. Bal. and O/B are opening; Bal. Type is the Type column', () => {
  assert.deepEqual(understand(readCsv('Name,Op. Bal.,Cl. Bal.\nA,10,130')).rows[0].owes, 130)
  assert.deepEqual(understand(readCsv('Name,O/B,Closing Balance\nA,10,140')).rows[0].owes, 140)
  assert.deepEqual(understand(readCsv('Name,Op. Bal.\nA,10')).rows[0].owes, 10) // only the opening: used
  assert.deepEqual(understand(readCsv('Name,Balance,Bal. Type\nA,500,Cr')).rows[0].owes, -500)
})

test('fifth check: footers are skipped; real names starting with Total are checked by hand, never dropped', () => {
  const t = understand(readCsv('Name,Phone,Balance\nA,9822222201,30\nNet Balance,,30\nClosing Balance,,30\nBalance,,30\nTotal Receivable,,30\nTotal Traders,,40\nGrand Total Bazaar,,40\nकुल दीप,,40\nयोग साधना केंद्र,,40\nమొత్తం మార్ట్,,40\nTotal Amount,,30\nकुल योग,,30\nమొత్తం బాకీ,,30'))
  assert.deepEqual(t.rows.map((r) => r.name), ['A'])
  assert.deepEqual(t.unsure.sort(), ['Grand Total Bazaar', 'Total Traders', 'कुल दीप', 'योग साधना केंद्र', 'మొత్తం మార్ట్'].sort())
  const it = understand(readCsv('Item Name,Sale Price,Stock\nSoap,30,5\nTotal Wash 1L,,4\nTotal,,9'))
  assert.deepEqual(it.rows.map((r) => r.name), ['Soap'])
  assert.deepEqual(it.unsure, ['Total Wash 1L'])
})

test('fifth check: an inch mark inside a CSV field does not swallow the file', () => {
  const r = understand(readCsv('Item Name,Sale Price,Stock\nPVC Pipe 4",120,10\nTap,80,3\n"Bolt, 2""",5,100'))
  assert.deepEqual(r.rows.map((x) => [x.name, x.sale, x.stock]), [['PVC Pipe 4"', 120, 10], ['Tap', 80, 3], ['Bolt, 2"', 5, 100]])
})

test('fifth check: common real wordings are read, not sent to check by hand', () => {
  const typ = (t) => { const r = understand(readCsv(`Name,Phone,Amount,Type\nA,9822222201,500,${t}`)); return r.rows.map((x) => x.owes) }
  for (const t of ['Dr Due', 'Baki', 'बाकी', 'बाकी है', 'बाक़ी', 'To be received', 'You will receive', 'Pending', 'Balance Due', 'బాకీ ఉంది', 'రావాల్సింది', 'వసూలు చేయాలి', 'D'])
    assert.deepEqual(typ(t), [500], t)
  for (const t of ['Adv', 'Jama', 'जमा', 'ఇవ్వాల్సింది', 'Due to customer', 'C'])
    assert.deepEqual(typ(t), [-500], t)
})

test('sixth check: footers in other words, item totals with a price, unclosed quotes', () => {
  const names = (csv) => { const r = understand(readCsv(csv)); return { rows: r.rows.map((x) => x.name), unsure: r.unsure } }
  const foot = ['Closing Balance (₹)', 'Balance as on 31-03-2026', 'Net Amount', 'Overall Balance', 'Balance Due', 'Amount Due', 'Net Balance Dr', 'Grand Balance', 'बकाया राशि', 'నికర బాకీ', 'कुल बकाया', 'మొత్తం బాకీ:', 'Balance till date', 'Net Outstanding Amount']
  assert.deepEqual(names('Name,Phone,Balance\nA,9822222201,30\n' + foot.map((f) => `"${f}",,100`).join('\n')), { rows: ['A'], unsure: [] })
  // only weaker words: could be a person (राशि = Rashi, Bal): checked by hand, never dropped
  assert.deepEqual(names('Name,Phone,Balance\nराशि,,100\nBal,,120\nబాకీ,,220\nशेष राशि,,100\nDues,,5').unsure.sort(), ['Bal', 'Dues', 'राशि', 'शेष राशि', 'బాకీ'].sort())
  // "शेष" alone could be a person (Shesh): checked by hand, not dropped; names with a phone are kept
  assert.deepEqual(names('Name,Phone,Balance\nशेष,,100\nBalance Fitness,,50\nNet Amount,9822222202,10\nBalance Fitness Studio,9822222203,60'), { rows: ['Net Amount', 'Balance Fitness Studio'], unsure: ['शेष', 'Balance Fitness'] })
  assert.deepEqual(names('Item Name,Sale Price,Stock\nSoap,30,5\nTotal Value,600,10\nTotal Stock Value,600,\nTotal Items: 1,60,10\nSum,60,10\nTotal Wash Plus,90,2').rows, ['Soap', 'Total Wash Plus'])
  // items named only with balance words are real things (a weighing scale, a net): checked by hand
  assert.deepEqual(names('Item Name,Sale Price,Stock\nBalance,450,3\nNet,30,10\nGrand,20,4\nDigital Balance,900,1'), { rows: ['Digital Balance'], unsure: ['Balance', 'Net', 'Grand'] })
  const r = understand(readCsv('Name,Phone,Balance\n"Unclosed,9899911117,100\nA,9899911118,200\nB,9899911119,300'))
  assert.deepEqual(r.rows.map((x) => [x.name, x.owes]), [['"Unclosed', 100], ['A', 200], ['B', 300]])
  const late = understand(readCsv('Name,Phone,Balance\n"Open,9899911117,100\nA,9899911118,200\nB "x",9899911119,300'))
  assert.deepEqual(late.rows.map((x) => x.name), ['"Open', 'A', 'B "x"'])
  // quoted addresses over several lines stay whole, even with many commas
  const multi = understand(readCsv('Name,Phone,Address,Balance\nRavi,9811100010,"Flat 2,\nRoad 5, Banjara Hills, Hyd",500\nSita,9811100011,"H.No 7\nMG Road, Secunderabad, TS, 500003",700\nRam,9811100013,"Line 1, A\nLine 2, B, C\nLine 3, D, E, F",800\nNext,9811100012,plain,900'))
  assert.deepEqual(multi.rows.map((x) => [x.name, x.owes]), [['Ravi', 500], ['Sita', 700], ['Ram', 800], ['Next', 900]])
  // an amount split over two lines is not guessed
  assert.deepEqual(understand(readCsv('Name,Phone,Balance\nRavi,9811100015,"1,\n500"')).unsure, ['Ravi'])
  // a real quoted address over two lines is still one field
  const addr = understand(readCsv('Name,Address,Balance\nA,"12 MG Road\nHyderabad",40\nB,x,50'))
  assert.deepEqual(addr.rows.map((x) => [x.name, x.owes]), [['A', 40], ['B', 50]])
})

test('sixth check: a 0 balance does not vote; a C / S party-type column is not read as Cr / Dr', () => {
  const r = understand(readCsv('Party Name,Phone No.,Receivable Balance,Payable Balance,Type\nb0,9822222201,0,500,Cr'))
  assert.deepEqual(r.rows.map((x) => x.owes), [-500])
  const cs = understand(readCsv('Name,Phone,Balance,Type\nA,9822222201,500,C\nB,9822222202,500,S\nC1,9822222203,500,Cr'))
  assert.deepEqual(cs.rows.map((x) => [x.name, x.owes]), [['C1', -500]])
  assert.deepEqual(cs.unsure.sort(), ['A', 'B'])
})

test('eighth check: shifted columns, more footers, repeated headers and section headings', () => {
  const r = understand(readCsv('Name,Phone,Address,Balance\nRavi,9822200001,"Shop 5, Main Rd" (near temple),300\nNext,9822200002,x,900'))
  assert.deepEqual(r.rows.map((x) => [x.name, x.owes]), [['Next', 900]])
  assert.equal(r.unsure.length, 1)
  assert.match(r.unsure[0], /Ravi/)
  // text in an amount cell is never read as 0
  assert.deepEqual(understand(readCsv('Name,Phone,Balance\nA,9822200003,see notes')).unsure, ['A'])
  const f = understand(readCsv('Name,Phone,Balance\nA,9822222201,30\nBalance Carried Forward,,100\nBalance c/f,,100\nBy Balance b/d,,100\nPrevious Balance,,100\nRemaining Balance,,100\nपिछला बकाया,,100\nమిగిలిన బాకీ,,100\nOpening Balance as per books,,100\nB,9822222202,40'))
  assert.deepEqual(f.rows.map((x) => x.name), ['A', 'B'])
  assert.deepEqual(f.unsure.sort(), ['Opening Balance as per books', 'మిగిలిన బాకీ'].sort()) // బాకీ alone is a weaker word: checked by hand
  const h = understand(readCsv('Name,Phone,Balance\nA,9822222201,30\nName,Phone,Balance\nParty Name,Phone No.,Balance\nSuppliers,,\nSundry Debtors,,\nB,9822222202,40'))
  assert.deepEqual(h.rows.map((x) => x.name), ['A', 'B'])
  assert.deepEqual(h.unsure, ['Suppliers', 'Sundry Debtors'])
  const it = understand(readCsv('Item Name,Sale Price,Stock\nSoap,30,5\nStock Summary,,\nItem Name,Sale Price,Stock\nTap,80,3'))
  assert.deepEqual(it.rows.map((x) => x.name), ['Soap', 'Tap'])
  assert.deepEqual(it.unsure, ['Stock Summary'])
})

test('ninth check: a real party called "Customer" or "Name" is not taken for a repeated header', () => {
  const r = (csv) => understand(readCsv(csv)).rows.map((x) => [x.name, x.owes])
  assert.deepEqual(r('Customer,Phone,Balance\nA,9833300000,10\nCustomer,9833300001,500\nCustomer,Phone,Balance'), [['A', 10], ['Customer', 500]])
  assert.deepEqual(r("Name,Mobile,Balance\nName,9833300003,300\nNAME,9833300004,You'll Give 20\nName,,Balance"), [['Name', 300], ['NAME', -20]])
  assert.deepEqual(r('Party,Phone,Balance\nParty,9833300005,250\nParty,Phone,Balance'), [['Party', 250]])
  // an item literally called "Item" is checked by hand (never dropped); the repeated header is skipped
  const it = understand(readCsv('Item,Price,Stock\nSoap,30,2\nItem,50,5\nItem,Price,Stock'))
  assert.deepEqual([it.rows.map((x) => x.name), it.unsure, it.skipped], [['Soap'], ['Item'], 1])
})

test('tenth check: a row with a number or an email is never a repeated header', () => {
  const r = understand(readCsv('Customer,Phone,Email,Balance\nCustomer,Mobile: 9844400040,,500\nCustomer,9844400041,,Balance: 600\nParty,9844400043,party.email@gmail.com,700\nCustomer,Phone 9844400045,,900\nCustomer,Phone,Email,Balance\nCustomer,,,Balance'))
  assert.deepEqual(r.rows.map((x) => [x.phone, x.owes]), [['9844400040', 500], ['9844400041', 600], ['9844400043', 700], ['9844400045', 900]])
  assert.equal(r.skipped, 2)
  // "Customer,Mobile,400": not a header (it has an amount); no mobile, so checked by hand
  assert.deepEqual(understand(readCsv('Customer,Phone,Balance\nCustomer,Mobile,400')).unsure, ['Customer'])
})

test('eleventh check: a repeated header with numbers in it; a word with no amount', () => {
  const it = understand(readCsv('Item Name,Sale Price (GST 18%),Stock as on 01-04-2026\nRice,60,10\nItem Name,Sale Price (GST 18%),Stock as on 01-04-2026\nItem Name,,Stock as on 01-04-2026\nDal,120,5'))
  assert.deepEqual([it.rows.map((x) => x.name), it.unsure, it.skipped], [['Rice', 'Dal'], [], 2])
  const w = understand(readCsv("Name,Phone,Balance\nRavi,9855500007,Due\nSita,9855500008,You'll Get\nGopi,9855500009,Cr\nHari,9855500010,Advance\nRam,9855500011,-\nLal,9855500012,nil\nVed,9855500013,"))
  assert.deepEqual(w.rows.map((x) => [x.name, x.owes]), [['Ram', 0], ['Lal', 0], ['Ved', 0]])
  assert.deepEqual(w.unsure, ['Ravi', 'Sita', 'Gopi', 'Hari'])
})

test('twelfth check: item price and stock must be one clear number', () => {
  const r = understand(readCsv('Item Name,Sale Price,Stock\nOil,MRP 150,01-04-2026\nSoap,₹45 + GST,12 pcs\nDal,45/50,5\nTea,60,5 (2 damaged)\nRice,"1,200.50",10 kg\nSalt,20,-'))
  assert.deepEqual(r.rows.map((x) => [x.name, x.sale, x.stock]), [['Soap', 45, 12], ['Rice', 1200.5, 10], ['Salt', 20, null]])
  assert.deepEqual(r.unsure, ['Oil', 'Dal', 'Tea'])
  const h = understand(readCsv('Item Name,Sale Price (GST 18%),Stock as on 01-04-2026\nRice,60,10\nItem Name,,Stock as on 02-04-2026'))
  assert.deepEqual([h.rows.map((x) => x.name), h.unsure.length], [['Rice'], 1])
})

test('thirteenth check: the unit in a stock cell is kept or checked; prices like Rs.150/-; no negative price', () => {
  const r = understand(readCsv('Item Name,Sale Price,Stock,Unit\nMilk,30,500 ml,LTR\nAtta,45,2 dozen,PCS\nOil,150,5 ltr,KG\nRice,60,10 kg,KG\nSoap,Rs.150/-,(3),PCS\nTea,-45,3,PCS'))
  assert.deepEqual(r.rows.map((x) => [x.name, x.sale, x.stock, x.unit]), [['Rice', 60, 10, 'KG'], ['Soap', 150, -3, 'PCS']])
  assert.deepEqual(r.unsure, ['Milk', 'Atta', 'Oil', 'Tea'])
  const n = understand(readCsv('Item Name,Sale Price,Stock\nSugar,20/-,500 g\nJuice,Rs. 150/-,500 ML\nNails,5,3 box\nGum,₹ 50/kg,5\nAmla,5,₹ 5'))
  assert.deepEqual(n.rows.map((x) => [x.name, x.sale, x.stock, x.unit]), [['Sugar', 20, 500, 'g'], ['Juice', 150, 500, 'ml'], ['Nails', 5, 3, 'box']])
  assert.deepEqual(n.unsure, ['Gum', 'Amla'])
})
