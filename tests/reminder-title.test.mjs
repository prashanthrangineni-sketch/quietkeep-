// tests/reminder-title.test.mjs
// RV-QK-1: a reminder shows the task, not the whole sentence that was spoken.

import assert from 'node:assert/strict'
import test from 'node:test'
import { reminderTitle } from '../src/lib/reminder-title.js'

const cases = {
  en: [
    ['Aaria remind me to call mom tomorrow at 5 pm', 'Call mom'],
    ['remind me to call mom at 5pm', 'Call mom'],
    ['Remind me tomorrow at 9 to pay the electricity bill', 'Pay the electricity bill'],
    ['set a reminder to take medicine every day at 8 am', 'Take medicine'],
    ['reminder: buy milk in 10 minutes', 'Buy milk'],
    ['remind me in 2 hours that the meeting starts', 'The meeting starts'],
    ['call Ravi tomorrow at 6 pm', 'Call Ravi'],
    ['hey aaria, remind me to water the plants in the evening', 'Water the plants'],
    ['remind me to pay rent on 5th December', 'Pay rent'],
    ['remind me next Monday to renew the insurance', 'Renew the insurance'],
    ['Pay this bill tonight', 'Pay this bill'],
    ['study for 2 hours tomorrow', 'Study for 2 hours'],
    ['take medicine at 9:30 pm, remind me', 'Take medicine'],
    // Found by the independent check on 10 Dec:
    ['remind me on 25th to pay rent', 'Pay rent'],
    ['Remind me after lunch to call the plumber', 'Call the plumber'],
    ["Don't let me forget to renew the car insurance next week", 'Renew the car insurance'],
    ['At 9 tonight remind me to lock the main gate', 'Lock the main gate'],
    ['Aaria, on Saturday morning remind me to get the car serviced', 'Get the car serviced'],
    ['remind me on the 1st of every month to pay the maid', 'Pay the maid'],
    ['Tomorrow evening at 6 remind me to pick up the cake', 'Pick up the cake'],
    ['remind me to call the night shift supervisor at 11 pm', 'Call the night shift supervisor'],
    ['Pay this bill before Friday, remind me', 'Pay this bill'],
  ],
  te: [
    ['రేపు ఉదయం 9 గంటలకు మందులు వేసుకోమని గుర్తు చేయి', 'మందులు వేసుకోమని'],
    ['సాయంత్రం 5 గంటలకు అమ్మకి కాల్ చేయమని గుర్తు చేయండి', 'అమ్మకి కాల్ చేయమని'],
    ['ఆరియా 10 నిమిషాల్లో పాలు కొనమని నాకు గుర్తు చెయ్యి', 'పాలు కొనమని'],
    ['ప్రతి రోజు రాత్రి 10 కి నీళ్ళు తాగమని గుర్తు చేయి', 'నీళ్ళు తాగమని'],
    ['రాత్రి భోజనం తర్వాత నడవమని గుర్తు చేయి', 'రాత్రి భోజనం తర్వాత నడవమని'],
    ['ఎల్లుండి కరెంట్ బిల్లు కట్టాలని గుర్తు చేయి', 'కరెంట్ బిల్లు కట్టాలని'],
    ['మధ్యాహ్నం 2 గంటలకు అమ్మకి కాల్ చేయి అని గుర్తు చేయి', 'అమ్మకి కాల్ చేయి'],
    ['Aaria, ప్రతి నెల 5వ తేదీన ఇంటి అద్దె కట్టాలని గుర్తు చేయి', 'ఇంటి అద్దె కట్టాలని'],
    ['ఈ రోజు రాత్రి చదువుకోవాలని గుర్తు చేయి', 'చదువుకోవాలని'],
    ['డిసెంబర్ 25న ప్రియ పుట్టినరోజు అని గుర్తు చేయి', 'ప్రియ పుట్టినరోజు'],
    ['నెలకు ఒకసారి 5వ తేదీన అద్దె కట్టాలని గుర్తు చేయి', 'అద్దె కట్టాలని'],
    ['మే నెల అద్దె కట్టాలని గుర్తు చేయి', 'మే నెల అద్దె కట్టాలని'],
  ],
  hi: [
    ['मुझे कल सुबह 9 बजे दवाई लेने की याद दिलाना', 'दवाई लेना'],
    ['शाम 5 बजे मम्मी को फोन करना याद दिला देना', 'मम्मी को फोन करना'],
    ['आरिया 10 मिनट में दूध लाने की याद दिलाओ', 'दूध लाना'],
    ['हर रोज़ रात 10 बजे पानी पीने की याद दिलाना', 'पानी पीना'],
    ['रात का खाना बनाने की याद दिलाना', 'रात का खाना बनाना'],
    ['परसों बिजली का बिल भरने का रिमाइंडर लगा दो', 'बिजली का बिल भरना'],
    ['मुझे याद दिलाना कि कल बैंक जाना है', 'बैंक जाना है'],
    ['मुझे याद दिला देना कि शाम को सब्ज़ी लानी है', 'सब्ज़ी लानी है'],
    ['हर सोमवार को अम्मा को कॉल करना याद दिलाना', 'अम्मा को कॉल करना'],
    ['आरिया, हर महीने की 5 तारीख को किराया देना याद दिलाना', 'किराया देना'],
    ['यह फाइल मैनेजर को भेजनी है शाम तक, याद दिलाना', 'यह फाइल मैनेजर को भेजनी है'],
    ['अगले मंगलवार को बिजली वाले को बुलाना है याद दिलाना', 'बिजली वाले को बुलाना है'],
    ['25 दिसंबर को प्रिया का जन्मदिन है याद दिलाना', 'प्रिया का जन्मदिन है'],
    ['मुझे भूलने मत देना कि आज रात दूध लाना है', 'दूध लाना है'],
    ['मई का बिल भरना याद दिलाना', 'मई का बिल भरना'],
  ],
}

for (const [lang, rows] of Object.entries(cases)) {
  test(`reminder titles: ${lang}`, () => {
    for (const [said, want] of rows) {
      assert.equal(reminderTitle(said), want, `"${said}"`)
    }
  })
}

test('a sentence that is only a time keeps its words (never an empty title)', () => {
  assert.equal(reminderTitle('remind me at 5 pm'), 'remind me at 5 pm')
  assert.equal(reminderTitle('రేపు గుర్తు చేయి'), 'రేపు గుర్తు చేయి')
  assert.equal(reminderTitle(''), '')
  assert.equal(reminderTitle(null), '')
})

test('a title that is already clean is left alone', () => {
  for (const t of ['Call mom', 'Pay rent', 'మందులు వేసుకో', 'दवाई लेना', 'Gym']) {
    assert.equal(reminderTitle(t), t)
  }
})

test('same answer every time', () => {
  const s = 'remind me to call mom tomorrow at 5 pm'
  assert.equal(reminderTitle(s), reminderTitle(s))
})
