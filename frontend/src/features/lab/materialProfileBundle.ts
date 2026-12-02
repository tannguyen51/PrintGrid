import { parseResolvedProfileJson } from './resolvedProfileJson'

export interface MaterialProfileDraft {
  settingsJson: string
  sourceFileName?: string
}

export const DEFAULT_PROFILE_MATERIALS = ['PLA', 'PETG', 'TPU', 'ABS', 'ASA', 'PVA', 'PET']

export function parseMaterialProfileBundle(text: string, sourceFileName?: string): Record<string, MaterialProfileDraft> {
  const root = JSON.parse(text)
  if (!root || typeof root !== 'object' || !root.materials || typeof root.materials !== 'object' || Array.isArray(root.materials))
    throw new Error('File chung cần có materials chứa cấu hình theo từng mã vật liệu.')
  const entries = Object.entries(root.materials)
  if (!entries.length || entries.length > 20) throw new Error('File chung cần từ 1 đến 20 vật liệu.')
  const drafts: Record<string, MaterialProfileDraft> = {}
  for (const [rawCode, settings] of entries) {
    const material = rawCode.trim().toUpperCase()
    if (!material || Object.hasOwn(drafts, material)) throw new Error(`Mã vật liệu trống hoặc trùng: ${rawCode}.`)
    const settingsJson = JSON.stringify(settings, null, 2)
    try {
      const parsed = parseResolvedProfileJson(settingsJson)
      if (parsed.materialCode && parsed.materialCode.toUpperCase() !== material)
        throw new Error(`JSON khai báo vật liệu ${parsed.materialCode}.`)
    } catch (error) {
      throw new Error(`Cấu hình ${material} không hợp lệ: ${error instanceof Error ? error.message : 'JSON không hợp lệ'}`)
    }
    drafts[material] = { settingsJson, sourceFileName }
  }
  return drafts
}

export function serializeMaterialProfileBundle(drafts: Record<string, MaterialProfileDraft>) {
  return JSON.stringify({ materials: Object.fromEntries(Object.entries(drafts).map(([code, draft]) =>
    [code, draft.settingsJson.trim() ? JSON.parse(draft.settingsJson) : {}])) }, null, 2)
}
