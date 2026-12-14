import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

async function loadModule(input) {
  const bundle = await rolldown({ input, platform: 'node', logLevel: 'silent' })
  const { output } = await bundle.generate({ format: 'esm' })
  await bundle.close()
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`)
}
const { materialFamily, materialLabel, catalogColors, colorsForMaterial } = await loadModule('src/shared/materialCatalog.ts')
const { initializeAssignments, assignedColors } = await loadModule('src/shared/threeMf/colorGroups.ts')

test('brand-specific material keeps its configured family and full stock identity', () => {
  const materials = [{ code: 'ESUN-SILK', name: 'eSUN PLA Silk', familyCode: 'PLA', isOrderable: true }]
  assert.equal(materialFamily('ESUN-SILK', materials), 'PLA')
  assert.equal(materialLabel('ESUN-SILK', materials), 'eSUN PLA Silk')
  assert.equal(materialFamily(' petg_hf '), 'PETG')
  assert.equal(materialFamily('PLA-MATTE'), 'PLA')
  assert.equal(materialLabel('MY-NEW-MATERIAL'), 'MY-NEW-MATERIAL')
})

test('catalog adds custom colors and overrides a canonical color without duplicating aliases', () => {
  const colors = catalogColors([
    { code: 'GREY', label: 'Xám đá', hex: '#888899' },
    { code: 'PEARL', label: 'Ngọc trai', hex: '#FAF0E6' },
  ])
  assert.equal(colors.filter(c => c.code === 'GRAY').length, 1)
  assert.equal(colors.find(c => c.code === 'GRAY').label, 'Xám đá')
  assert.equal(colors.find(c => c.code === 'PEARL').hex, '#FAF0E6')
  assert.ok(colors.some(c => c.code === 'BLACK'))
})

test('material palette only includes its selected colors while legacy materials retain all colors', () => {
  const palette = catalogColors([{ code: 'PEARL', label: 'Ngọc trai', hex: '#FAF0E6' }])
  assert.deepEqual(colorsForMaterial({ code: 'PLA-SILK', availableColorCodes: ['PEARL', 'BLACK'] }, palette).map(x => x.code), ['BLACK', 'PEARL'])
  assert.deepEqual(colorsForMaterial({ code: 'PLA-MATTE', availableColorCodes: ['PEARL', 'SPECIAL'] }, palette).map(x => x.code), ['PEARL', 'SPECIAL'])
  assert.equal(colorsForMaterial({ code: 'PLA' }, palette).length, palette.length)
})

test('reopening 3MF preserves custom catalog colors on their original groups', () => {
  const groups = [{ id: 'filament:00000001', slot: 1, originalColorHex: '#FF0000' }]
  const saved = [{ groupId: groups[0].id, colorCode: 'PEARL' }]
  const palette = catalogColors([{ code: 'PEARL', label: 'Ngọc trai', hex: '#FAF0E6' }])
  const assignments = initializeAssignments(groups, saved, palette)
  assert.deepEqual(assignedColors(assignments), ['PEARL'])
  assert.equal(assignments[0].originalColorHex, '#FF0000')
  assert.deepEqual(assignedColors(initializeAssignments(groups, [{ groupId: groups[0].id, colorCode: 'GREY' }], palette)), ['GRAY'])
})
