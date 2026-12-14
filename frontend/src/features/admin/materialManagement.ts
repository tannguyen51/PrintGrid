import { materialFamily } from '../../shared/materialCatalog'
import { normalizeMaterialColor } from '../../shared/materialColors'
import type { CatalogItem } from './useAdminConfiguration'

export interface MaterialForm {
  code: string
  name: string
  familyCode: string
  variant: string
  brand: string
  description: string
  unitRate: string
  density: string
  availableColorCodes: string[] | null
  isPremium: boolean
  isDeprecated: boolean
}

export const EMPTY_MATERIAL_FORM: MaterialForm = {
  code: '', name: '', familyCode: '', variant: '', brand: '', description: '',
  unitRate: '', density: '', availableColorCodes: [], isPremium: false, isDeprecated: false,
}

/** Parse a decimal entered with either Vietnamese comma or dot notation. */
export function parseMaterialDecimal(input: string): number | null {
  const value = input.trim()
  if (!/^\d+(?:[.,]\d+)?$/.test(value)) return null
  const parsed = Number(value.replace(',', '.'))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

export function materialForm(item: CatalogItem): MaterialForm {
  const text = (key: string) => item.properties[key] == null ? '' : String(item.properties[key])
  return {
    code: item.code, name: item.name, familyCode: text('familyCode') || materialFamily(item.code),
    variant: text('variant'), brand: text('brand'), description: item.description ?? '',
    unitRate: item.unitRate?.toString() ?? '', density: text('density'),
    availableColorCodes: Array.isArray(item.properties.availableColorCodes)
      ? item.properties.availableColorCodes.filter((code): code is string => typeof code === 'string').map(normalizeMaterialColor) : null,
    isPremium: item.isPremium, isDeprecated: item.isDeprecated,
  }
}

export function materialPayload(form: MaterialForm, previous?: CatalogItem | null) {
  const code = form.code.trim().toUpperCase()
  const familyCode = form.familyCode.trim().toUpperCase()
  if (!/^[A-Z0-9_-]{1,32}$/.test(code)) throw new Error('Mã vật liệu gồm tối đa 32 chữ, số, gạch ngang hoặc gạch dưới.')
  if (!form.name.trim() || form.name.trim().length > 120) throw new Error('Tên vật liệu cần từ 1 đến 120 ký tự.')
  if (!/^[A-Z0-9_-]{1,32}$/.test(familyCode)) throw new Error('Vui lòng chọn hoặc nhập nhóm nhựa hợp lệ.')
  const unitRate = parseMaterialDecimal(form.unitRate)
  const density = parseMaterialDecimal(form.density)
  if (unitRate === null) throw new Error('Đơn giá mỗi gram phải lớn hơn 0.')
  if (density === null) throw new Error('Khối lượng riêng phải lớn hơn 0.')
  const properties: Record<string, unknown> = { ...previous?.properties, familyCode, density }
  if (form.availableColorCodes !== null) {
    const colors = form.availableColorCodes.map(code => normalizeMaterialColor(code))
    if (!colors.length || colors.some(code => !/^[A-Z0-9_-]{1,32}$/.test(code)) || new Set(colors).size !== colors.length)
      throw new Error('Vui lòng chọn ít nhất một màu hợp lệ, không trùng nhau cho vật liệu.')
    properties.availableColorCodes = colors
  }
  for (const key of ['variant', 'brand'] as const) {
    if (form[key].trim()) properties[key] = form[key].trim()
    else delete properties[key]
  }
  return {
    type: 'Material', code, name: form.name.trim(), description: form.description.trim() || undefined,
    unitRate, isPremium: form.isPremium, isDeprecated: form.isDeprecated, properties,
  }
}

export function materialColorRates(item: CatalogItem, active: Record<string, number> = {}): Record<string, number> {
  const stored = item.properties.colorPricePerKg
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) return stored as Record<string, number>
  return Object.fromEntries(Object.entries(active).filter(([key]) => key.startsWith(`${item.code}:`))
    .map(([key, rate]) => [normalizeMaterialColor(key.slice(item.code.length + 1)), rate]))
}

export function materialColorPayload(item: CatalogItem, rates: Record<string, number>) {
  const colors: Record<string, number> = {}
  for (const [rawCode, rate] of Object.entries(rates)) {
    const code = normalizeMaterialColor(rawCode)
    if (!/^[A-Z0-9_-]{1,32}$/.test(code) || !Number.isFinite(rate) || rate <= 0)
      throw new Error(`Giá màu ${rawCode} không hợp lệ.`)
    if (code in colors) throw new Error(`Màu ${code} bị khai báo trùng.`)
    colors[code] = rate
  }
  return { type: 'Material', code: item.code, name: item.name, description: item.description,
    unitRate: item.unitRate, isPremium: item.isPremium, isDeprecated: item.isDeprecated,
    properties: { ...item.properties, colorPricePerKg: colors } }
}
