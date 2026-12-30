import assert from 'node:assert/strict'
import test from 'node:test'
import { checkArithmetic } from '../phantom/arithmetic.mjs'

test('checks amounts, measurements and requests for a specific rounding precision', () => {
  for (const [prompt, correct, wrong] of [
    [
      'A flask contains 1.2 liters. I poured out 350 mL. How much is left?',
      '850 milliliters remain.',
      '900 mL remain.',
    ],
    [
      'I had £27.40 and received £6.85. What is the balance?',
      'Your balance is £34.25.',
      'The balance is £33.25.',
    ],
    ['What is the price after a 17.5% discount on £48?', 'It would be £39.60.', 'It would be £40.60.'],
    ['What is the amount of the tip on £46 at 15%?', 'You would tip £6.90.', 'You would tip £9.60.'],
    [
      'A hose delivers 350 mL every second for 2 minutes. What volume was delivered in liters?',
      '42 liters.',
      '0.7 liters.',
    ],
    [
      'What is the price per centimeter for 2 m of tape that costs $18?',
      '$0.09 per centimeter.',
      '$0.90 per centimeter.',
    ],
    [
      'Divide 12.5 metres equally among 4 teams. How much does each team get, rounded to two decimal places?',
      'Each team gets about 3.13 m.',
      'Each team gets about 3.12 m.',
    ],
    [
      'Convert 0.25 pounds to grams, rounded to the nearest tenth.',
      'Approximately 113.4 g.',
      'Approximately 113.5 g.',
    ],
    ['Convert 0.72 kilometers to meters.', '0.72 km equals 720 meters.', '0.72 km equals 7,200 meters.'],
    [
      'I need seventy-two tiles and have four packs of seventeen. How many more tiles are needed?',
      'You’ll need four more tiles.',
      'You’ll need five more tiles.',
    ],
    [
      'A cart has 31 sample tubes and racks that hold six. How many containers are needed?',
      'Six containers will hold all 31 tubes.',
      'Five containers will hold all 31 tubes.',
    ],
    [
      'A recording starts at 21:57 and lasts 28 minutes. What time does it end?',
      'It ends at 22:25.',
      'It ends at 22:35.',
    ],
    [
      'How much time passes from 11:53 pm to 12:11 am the next day?',
      'The gap is 18 minutes.',
      'The gap is 24 minutes.',
    ],
    ['Find eighty-one divided by nine.', 'Nine.', 'Eleven.'],
    ['What is the whole-number quotient and remainder of 41 / 6?', '6 remainder 5.', '7 remainder 5.'],
    ['I had $25 (actually $35) and received $17. What is the balance?', '$52.', '$42.'],
    ['I had £28, actually £38, and received £19. What is the balance?', '£57.', '£47.'],
    ['What is 60 minus 13?', '57 (correction: 47).', '47 (correction: 57).'],
  ]) {
    assert.equal(checkArithmetic(correct, prompt)?.ok, true, prompt + ' ' + correct)
    assert.equal(checkArithmetic(wrong, prompt)?.ok, false, prompt + ' ' + wrong)
  }
})

test('abstains when the rate, quantity, chronology or claim is ambiguous', () => {
  for (const [prompt, answer] of [
    ['What is 63 minus 17?', 'It might be 47.'],
    ['What is 63 minus 17?', 'It is about 47.'],
    ['What is 63 minus 17?', '47 or 46.'],
    ['What is 63 minus 17?', '47 (actually not sure).'],
    ['What is 5 kg in meters?', '30 meters.'],
    ['A rope is 5 m long, and 300 g was removed. How much is left?', '4.7 m.'],
    ['There are 26 beads and bags that hold at least 5. How many bags are needed?', 'Five bags.'],
    ['A supplier charges $9 per kit plus a setup fee. How much for 6 kits?', '$60.'],
    [
      'A water pump supplies 5 L every minute for 20 minutes, except during breaks. What volume was delivered?',
      '95 liters.',
    ],
    ['How much time passes from 9:11 to 8:30?', 'The gap is 23 hours and 19 minutes.'],
    ['How much time passes from 11:00 eastern to 12:00 central?', 'The gap is two hours.'],
    ['What is the whole-number quotient and remainder of 41 / 6?', '41 / 6 = 6.'],
    ['What is 3 + 3?', 'There are 8 bins.'],
    ['A jacket was $40 before a 15% discount. How much do I pay?', 'The original price was $40.'],
    ['How many seats in total for 9 rows of 12?', 'The rows have 12 seats each.'],
    ['I had $25 (actually €35) and received $17. What is the balance?', '$52.'],
    ['I had 5 kilos (actually 7 meters) and removed 2 kilos. How much is left?', '5 kilos.'],
  ]) {
    assert.equal(checkArithmetic(answer, prompt), undefined, prompt + ' ' + answer)
  }
})

test('recalculate derived values independently of source wording', () => {
  for (const [prompt, correct, wrong] of [
    ['A square plot has an area of 225 square meters. How long is each side?', '15 m.', '25 m.'],
    [
      'A 4 by 20 meter field needs a border all the way around. How many meters are needed?',
      '48 meters.',
      '80 meters.',
    ],
    ['I need 62 prints sold in packs of 5. What is the minimum number of packs?', '13 packs.', '12 packs.'],
    ['How much is left if I used 200 mL from a 2 L jug?', '1.8 L.', '1.9 L.'],
    ['A $90 bill is split equally among five diners. How much is each share?', '$18.', '$15.'],
    [
      'My 9-hour shift includes an unpaid 25-minute break. How many paid hours?',
      '8.5833 hours.',
      '8.75 hours.',
    ],
    ['The show is 70 minutes after 14:40. What time is that?', '15:50.', '15:10.'],
    ['The temperature was -4°C and fell 6 degrees. What is the temperature now?', '-10°C.', '2°C.'],
    ['A $60 jacket is 30% off. How much is it before tax?', '$42.', '$48.'],
    [
      'Coffee costs $12 before tip. How much is the tip at 15%?',
      'A 15% tip is $1.80.',
      'A 15% tip is $2.20.',
    ],
    ['I have a 150-page manual that is 2/5 complete. How many pages are left?', '90 pages.', '60 pages.'],
    ['Five pears cost $4.50. What is the cost of one pear?', 'One pear is $0.90.', 'One pear is $1.10.'],
    ['A tube contains 3 yellow counters, 4 green and 13 blue. What percent are green?', '20%.', '25%.'],
  ]) {
    assert.notEqual(checkArithmetic(correct, prompt)?.ok, false, correct)
    assert.equal(checkArithmetic(wrong, prompt)?.ok, false, prompt)
  }
})
