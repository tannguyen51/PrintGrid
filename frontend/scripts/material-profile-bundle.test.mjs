import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

async function loadModule(input) {
  const bundle = await rolldown({ input, platform: 'node', logLevel: 'silent' })
  const { output } = await bundle.generate({ format: 'esm' })
  await bundle.close()
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`)
}
const { DEFAULT_PROFILE_MATERIALS, parseMaterialProfileBundle, serializeMaterialProfileBundle } =
  await loadModule('src/features/lab/materialProfileBundle.ts')
const { buildSampleResolvedCuraProfileJson } = await loadModule('src/features/lab/curaProfileTemplate.ts')
const sample = (materialCode) => buildSampleResolvedCuraProfileJson({
  machineName: 'New printer', widthMm: 256, depthMm: 256, heightMm: 256,
  nozzleDiameterMm: 0.4, filamentDiameterMm: 1.75, heatedBed: true,
  extruderCount: 1, maximumColorSlots: 1, materialCode,
})

test('variant templates keep separate profile identities while starting from their family settings', () => {
  const standard = JSON.parse(sample('PETG'))
  const variant = JSON.parse(sample('PETG-HF'))
  assert.equal(variant['extruder.0'].material_print_temperature, standard['extruder.0'].material_print_temperature)
  variant['extruder.0'].material_print_temperature = 245
  const drafts = { PETG: { settingsJson: JSON.stringify(standard) }, 'PETG-HF': { settingsJson: JSON.stringify(variant) } }
  const imported = parseMaterialProfileBundle(serializeMaterialProfileBundle(drafts))
  assert.deepEqual(Object.keys(imported), ['PETG', 'PETG-HF'])
  assert.equal(JSON.parse(imported.PETG.settingsJson)['extruder.0'].material_print_temperature, 235)
  assert.equal(JSON.parse(imported['PETG-HF'].settingsJson)['extruder.0'].material_print_temperature, 245)
})

test('one file round-trips all seven material configurations and their distinct settings', () => {
  const drafts = Object.fromEntries(DEFAULT_PROFILE_MATERIALS.map((material) => [material, { settingsJson: sample(material) }]))
  const text = serializeMaterialProfileBundle(drafts)
  const imported = parseMaterialProfileBundle(text, 'printer.json')
  assert.deepEqual(Object.keys(imported), DEFAULT_PROFILE_MATERIALS)
  for (const material of DEFAULT_PROFILE_MATERIALS) {
    assert.deepEqual(JSON.parse(imported[material].settingsJson), JSON.parse(drafts[material].settingsJson))
    assert.equal(imported[material].sourceFileName, 'printer.json')
  }
  assert.notEqual(JSON.parse(imported.PLA.settingsJson)['extruder.0'].material_print_temperature,
    JSON.parse(imported.PETG.settingsJson)['extruder.0'].material_print_temperature)
})

test('normalizes material codes in imported files', () => {
  const imported = parseMaterialProfileBundle(JSON.stringify({ materials: { ' pla ': JSON.parse(sample('PLA')) } }))
  assert.deepEqual(Object.keys(imported), ['PLA'])
})

test('rejects duplicate normalized materials instead of silently replacing settings', () => {
  const settings = JSON.parse(sample('PLA'))
  assert.throws(() => parseMaterialProfileBundle(JSON.stringify({ materials: { PLA: settings, ' pla ': settings } })), /trùng/)
})

test('rejects an invalid material configuration even if all other materials are valid', () => {
  assert.throws(() => parseMaterialProfileBundle(JSON.stringify({ materials: {
    PLA: JSON.parse(sample('PLA')), PETG: { global: {} },
  } })), /PETG.*không hợp lệ/)
})

test('rejects misleading embedded material metadata', () => {
  const settings = JSON.parse(sample('PLA'))
  settings.global.material_code = 'PLA'
  assert.throws(() => parseMaterialProfileBundle(JSON.stringify({ materials: { PETG: settings } })), /PETG.*PLA/)
})

test('rejects empty bundles and ordinary single-material JSON', () => {
  assert.throws(() => parseMaterialProfileBundle('{"materials":{}}'), /1 đến 20/)
  assert.throws(() => parseMaterialProfileBundle(sample('PLA')), /materials/)
})
