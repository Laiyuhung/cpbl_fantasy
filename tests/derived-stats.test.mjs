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
