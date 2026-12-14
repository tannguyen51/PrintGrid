import { MATERIAL_COLORS, normalizeMaterialColor } from './materialColors'

export interface PrintingMaterial {
  code: string
  name: string
  familyCode: string
  variant?: string | null
  brand?: string | null
  description?: string | null
  isOrderable: boolean
  availableColorCodes?: string[] | null
}
export interface PrintingColor { code: string; label: string; hex: string }
export interface PrintingCatalog { materials: PrintingMaterial[]; colors: PrintingColor[] }

export const MATERIAL_FAMILIES = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'NYLON', 'PC', 'PP', 'HIPS', 'PVA', 'PET', 'RESIN']
export const MATERIAL_PRESETS = [
  { code: 'PLA', name: 'PLA tiêu chuẩn', familyCode: 'PLA', variant: 'Tiêu chuẩn' },
  { code: 'PLA-PLUS', name: 'PLA+', familyCode: 'PLA', variant: 'Plus' },
  { code: 'PLA-SILK', name: 'PLA Silk', familyCode: 'PLA', variant: 'Silk' },
  { code: 'PLA-MATTE', name: 'PLA Matte', familyCode: 'PLA', variant: 'Matte' },
  { code: 'PLA-CF', name: 'PLA Carbon Fiber', familyCode: 'PLA', variant: 'Carbon Fiber' },
  { code: 'PLA-WOOD', name: 'PLA Wood', familyCode: 'PLA', variant: 'Wood' },
  { code: 'PETG', name: 'PETG tiêu chuẩn', familyCode: 'PETG', variant: 'Tiêu chuẩn' },
  { code: 'PETG-HF', name: 'PETG High Flow', familyCode: 'PETG', variant: 'High Flow' },
  { code: 'PETG-CF', name: 'PETG Carbon Fiber', familyCode: 'PETG', variant: 'Carbon Fiber' },
  { code: 'ABS-PLUS', name: 'ABS+', familyCode: 'ABS', variant: 'Plus' },
  { code: 'ASA-CF', name: 'ASA Carbon Fiber', familyCode: 'ASA', variant: 'Carbon Fiber' },
  { code: 'TPU-95A', name: 'TPU 95A', familyCode: 'TPU', variant: '95A' },
  { code: 'RESIN-TOUGH', name: 'Resin Tough', familyCode: 'RESIN', variant: 'Tough' },
]

// Infer legacy/custom codes without changing their identities or merging their stock.
export function materialFamily(code: string, materials: PrintingMaterial[] = []): string {
  const normalized = code.trim().toUpperCase()
  return materials.find(m => m.code === normalized)?.familyCode ?? normalized.split(/[-_]/)[0]
}
export function materialLabel(code: string, materials: PrintingMaterial[] = []): string {
  return materials.find(m => m.code === code)?.name ?? MATERIAL_PRESETS.find(m => m.code === code)?.name ?? code
}
export function catalogColors(colors: PrintingColor[] = []): PrintingColor[] {
  const merged = new Map<string, PrintingColor>(MATERIAL_COLORS.map(color => [color.code, color]))
  for (const color of colors) {
    const code = normalizeMaterialColor(color.code)
    merged.set(code, { ...color, code, hex: /^#[0-9a-f]{6}$/i.test(color.hex) ? color.hex : '#808080' })
  }
  return [...merged.values()]
}

export function colorsForMaterial(material: PrintingMaterial | undefined, colors: PrintingColor[]): PrintingColor[] {
  if (!material?.availableColorCodes) return colors
  const available = new Set(material.availableColorCodes.map(normalizeMaterialColor))
  const known = colors.filter(color => available.has(color.code))
  const knownCodes = new Set(known.map(color => color.code))
  return [...known, ...[...available].filter(code => !knownCodes.has(code))
    .map(code => ({ code, label: code, hex: '#808080' }))]
}
