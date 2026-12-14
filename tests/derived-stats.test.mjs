import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanPlayerName, formatIpFromOuts, outsFromIp } from '../src/lib/shared/derivedStats.js'

test('cleanPlayerName：拿掉官網標記與空白', () => {
  assert.equal(cleanPlayerName(' ◎王柏融 '), '王柏融')
  assert.equal(cleanPlayerName('＊陳傑*'), '陳傑')
  assert.equal(cleanPlayerName(null), '')
  assert.equal(cleanPlayerName(undefined), '')
})

test('formatIpFromOuts：出局數轉局數字串', () => {
  assert.equal(formatIpFromOuts(0), '0.0')
  assert.equal(formatIpFromOuts(1), '0.1')
  assert.equal(formatIpFromOuts(4), '1.1')
  assert.equal(formatIpFromOuts(9), '3.0')
  assert.equal(formatIpFromOuts(20), '6.2')
  assert.equal(formatIpFromOuts(null), '0.0')
})

test('outsFromIp：局數換出局數，與 formatIpFromOuts 互逆', () => {
  assert.equal(outsFromIp(6.1), 19)
  assert.equal(outsFromIp(6.2), 20)
  assert.equal(outsFromIp(0), 0)
  for (let o = 0; o < 60; o++) assert.equal(outsFromIp(Number(formatIpFromOuts(o))), o)
})

import { ratio, era, whip, inningsFromOuts } from '../src/lib/shared/derivedStats.js'

test('inningsFromOuts：出局數 / 3', () => {
  assert.equal(inningsFromOuts(27), 9)
  assert.equal(inningsFromOuts(null), 0)
})

test('ratio：有局數時四捨五入；text 回字串', () => {
  assert.equal(ratio(9 * 2, 6), 3)
  assert.equal(ratio(9 * 1, 7 / 3), 3.86)
  assert.equal(ratio(9 * 1, 7 / 3, { text: true }), '3.86')
  assert.equal(ratio(0, 5, { text: true }), '0.00')
  assert.equal(ratio(2, 3, { decimals: 3 }), 0.667)
})

test('ratio：沒有局數時 inf 模式（分子>0 → INF，否則 0）；zero 模式一律 0', () => {
  assert.equal(ratio(5, 0), 'INF')
  assert.equal(ratio(0, 0), 0)
  assert.equal(ratio(0, 0, { text: true }), '0.00')
  assert.equal(ratio(5, 0, { noDenominator: 'zero' }), 0)
  assert.equal(ratio(5, 0, { noDenominator: 'zero', text: true }), '0.00')
})

test('era／whip：由出局數算', () => {
  assert.equal(era(3, 27), 3) // 9 局 3 自責分
  assert.equal(era(1, 21), 1.29) // 7 局 1 自責分
  assert.equal(whip(2, 4, 18), 1) // 6 局 6 上壘
  assert.equal(era(2, 0), 'INF')
  assert.equal(whip(0, 0, 0), 0)
})
