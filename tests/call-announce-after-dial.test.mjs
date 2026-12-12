// tests/call-announce-after-dial.test.mjs
// N20 (Open Ultron audit): Aaria may say "Calling X…" only after the phone
// has actually started the dial. The server only decides a call may go
// ahead, so nothing it says may claim the call started; the phone speaks
// the claim after executeClientAction reports executed === true, and asks
// "Shall I call X?" otherwise. te / hi / en.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { answerConfirmation, callLines, execAnnouncement } from '../src/lib/follow-up-answer.js'

const keep = (voice_text) => ({ contact_name: 'Surya', contact_phone: '+919000000001', voice_text })
const LANGS = {
  en: { k: keep('call Surya'), started: 'Calling Surya…', ask: 'Shall I call Surya?' },
  te: { k: keep('సూర్యకి కాల్ చేయి'), started: 'Suryaకి కాల్ చేస్తున్నాను…', ask: 'Suryaకి కాల్ చేయమంటారా?' },
  hi: { k: keep('सूर्या को कॉल करो'), started: 'Surya को कॉल कर रही हूँ…', ask: 'क्या Surya को कॉल करूँ?' },
}

for (const [lang, c] of Object.entries(LANGS)) {
  test(`${lang}: the server's own reply for "now" is a question, never a claim`, () => {
    const said = answerConfirmation({ kind: 'now' }, c.k)
    assert.equal(said, c.ask)
    assert.doesNotMatch(said, /Calling|now\.|చేస్తున్నాను|कर रही हूँ/)
  })
  test(`${lang}: "Calling Surya…" only when the phone reports the dial started`, () => {
    const lines = callLines(c.k)
    assert.equal(lines.lang, `${lang}-IN`, 'spoken in the voice of the language it is written in')
    assert.equal(execAnnouncement(lines, { executed: true, action_taken: 'Calling Surya' }), c.started)
  })
  test(`${lang}: no dial (failed, threw, or no number) → the question, not the claim`, () => {
    const lines = callLines(c.k)
    for (const done of [{ executed: false }, null, undefined, { action_taken: 'Calling Surya' }]) {
      assert.equal(execAnnouncement(lines, done), c.ask)
    }
  })
}

test('nothing to announce when the reply carries no call lines', () => {
  assert.equal(execAnnouncement(null, { executed: true }), null)
})

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('server: when it decides to dial it says nothing yet and sends the lines for the phone', () => {
  const src = read('src/app/api/voice/capture/route.js')
  assert.match(src, /nowExecTts = callLines\(openQuestion\)\s*\n\s*nowTts = ''/)
  assert.match(src, /exec_tts:\s+nowExecTts,/)
  assert.doesNotMatch(src, /Calling \$\{who\} now/)
})

test('Aaria dock: speaks nothing up front for a call, announces after executeClientAction', () => {
  const src = read('src/lib/context/aaria.jsx')
  assert.match(src, /let spoken = json\.exec_tts \? '' :/)
  assert.match(src, /if \(spoken\) say\(spoken/)
  const i = src.indexOf('const done = executeClientAction(')
  const j = src.indexOf('execAnnouncement(json.exec_tts, done)')
  assert.ok(i > 0 && j > i, 'the announcement comes after the dial attempt')
  assert.match(src, /say\(after, \{ lang: json\.exec_tts\?\.lang/)
})

test('dashboard: no "saved" fallback for a call, announces after executeClientAction', () => {
  const src = read('src/app/dashboard/page.jsx')
  assert.match(src, /else if \(!data\.exec_tts\) VoiceResponses\.keepSaved/)
  const i = src.indexOf('done = executeClientAction(syntheticIntent)')
  const j = src.indexOf('execAnnouncement(autoExecPayload.exec_tts, done)')
  assert.ok(i > 0 && j > i, 'the announcement comes after the dial attempt')
})
