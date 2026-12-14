import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

async function loadModule(input) {
  const bundle = await rolldown({ input, platform: 'node', logLevel: 'silent' })
  const { output } = await bundle.generate({ format: 'esm' })
  await bundle.close()
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`)
}
const { materialForm, materialPayload, materialColorRates, materialColorPayload, parseMaterialDecimal } = await loadModule('src/features/admin/materialManagement.ts')
const item = (code, unitRate, properties = {}, extra = {}) => ({
  id: code, catalogType: 'Material', code, name: code, unitRate,
  properties: { density: 1.24, ...properties }, isDeprecated: false, isPremium: false, revision: 1, ...extra,
})

test('quick price edit preserves brand, variant and unknown material properties', () => {
  const previous = item('ESUN-SILK', 600, { familyCode: 'PLA', variant: 'Silk', brand: 'eSUN', heatResistanceC: 55, customProperty: true, availableColorCodes: ['GOLD', 'BLACK'] })
  const form = materialForm(previous)
  const payload = materialPayload({ ...form, unitRate: '750.5' }, previous)
  assert.equal(payload.unitRate, 750.5)
  assert.equal(payload.properties.brand, 'eSUN')
  assert.equal(payload.properties.familyCode, 'PLA')
  assert.equal(payload.properties.heatResistanceC, 55)
  assert.equal(payload.properties.customProperty, true)
  assert.deepEqual(payload.properties.availableColorCodes, ['GOLD', 'BLACK'])
  assert.equal(previous.unitRate, 600)
})

test('one material save stores all selected colors and rejects an empty or duplicate selection', () => {
  const form = { ...materialForm(item('PLA-SILK', 600, { familyCode: 'PLA' })),
    availableColorCodes: ['black', 'gold', 'pearl'] }
  assert.deepEqual(materialPayload(form).properties.availableColorCodes, ['BLACK', 'GOLD', 'PEARL'])
  assert.throws(() => materialPayload({ ...form, availableColorCodes: [] }), /ít nhất một màu/)
  assert.throws(() => materialPayload({ ...form, availableColorCodes: ['GREY', 'GRAY'] }), /không trùng/)
  const legacy = item('PLA', 470)
  assert.equal(materialPayload(materialForm(legacy), legacy).properties.availableColorCodes, undefined)
})

test('adding material normalizes its code and validates price, density and identity', () => {
  const form = materialForm(item('pla-silk', 600, { familyCode: 'pla' }))
  assert.equal(materialPayload(form).code, 'PLA-SILK')
  assert.equal(materialPayload(form).properties.familyCode, 'PLA')
  for (const unitRate of ['', '0', '-1', 'NaN', 'Infinity']) assert.throws(() => materialPayload({ ...form, unitRate }), /Đơn giá/)
  for (const density of ['', '0', '-1', 'NaN']) assert.throws(() => materialPayload({ ...form, density }), /Khối lượng riêng/)
  assert.throws(() => materialPayload({ ...form, code: 'PLA SILK' }), /Mã vật liệu/)
})

test('Vietnamese decimal comma keeps the fractional density and price', () => {
  assert.equal(parseMaterialDecimal('1,33'), 1.33)
  assert.equal(parseMaterialDecimal('1.33'), 1.33)
  const form = materialForm(item('PLA-SILK', 600))
  const saved = materialPayload({ ...form, density: '1,33', unitRate: '600,5' })
  assert.equal(saved.properties.density, 1.33)
  assert.equal(saved.unitRate, 600.5)
  for (const density of ['133,', '1,3,3', '1 33']) assert.equal(parseMaterialDecimal(density), null)
})

test('older color prices remain editable without losing other material properties', () => {
  const silk = item('PLA-SILK', 600, { familyCode: 'PLA', brand: 'eSUN', heatResistanceC: 55 })
  assert.deepEqual(materialColorRates(silk, { 'PLA-SILK:GOLD': 650000 }), { GOLD: 650000 })
  const payload = materialColorPayload(silk, { GOLD: 700000, BLACK: 610000 })
  assert.deepEqual(payload.properties.colorPricePerKg, { GOLD: 700000, BLACK: 610000 })
  assert.equal(payload.properties.brand, 'eSUN')
  assert.equal(payload.properties.heatResistanceC, 55)
  assert.throws(() => materialColorPayload(silk, { GOLD: 0 }), /GOLD/)
})
