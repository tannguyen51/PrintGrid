export interface QuoteItem {
  id: string
  modelId: string
  quantity: number
  materialCode: string
  colorCode: string
  layerHeightMm: number
  infillPercent: number
  unitPrice: number
  materialCostAmount: number
  machineTimeCostAmount: number
  estimatedPrintMinutes: number
  estimatedMaterialGrams: number
  calculation?: QuoteCalculation | null
}

export interface QuoteCalculation {
  widthMm: number; depthMm: number; heightMm: number
  colors: { colorCode: string; grams: number; pricePerKg?: number; amount?: number }[]
  printMinutes: number; pricePerHour?: number; materialAmount: number; machineAmount: number
  failureRate?: number; failureAllowance: number; polishingPerUnit?: number; serviceAmount: number; totalAmount: number
}

export type QuoteStatus = 'Pending' | 'Draft' | 'Ready' | 'Expired' | 'Converted' | 'Failed'

export interface Quote {
  id: string
  customerId: string
  status: QuoteStatus
  totalPrice: number
  currency: string
  /** Internal date retained for staff review; customer quotes have no delivery promise. */
  promisedDeliveryDate: string | null
  /** Production, transit to hub and hub processing, excluding delivery to the recipient. */
  estimatedHubReadyDate?: string | null
  createdAt: string
  expiresAt?: string | null
  failureReason?: string | null
  /** Pricing parameter-set version frozen onto this quote (FR-SCHED-010). */
  pricingVersion: string
  /** Why this delivery date — real machine timeline + buffers (FR-SCHED-005). Staff only. */
  placementBasis?: string | null
  /** Customer-safe placement summary: district/city only, never lab or machine identity. */
  customerPlacementSummary?: string | null
  approvedAt?: string | null
  reviewedBy?: string | null
  autoApproved: boolean
  engineTotalAmount?: number | null
  enginePromisedDeliveryDate?: string | null
  adjustmentReason?: string | null
  items: QuoteItem[]
}

export interface QuoteConfigInput {
  modelId: string
  materialCode: string
  colorCode: string
  layerHeightMm: number
  infillPercent: number
  quantity: number
  toleranceMm: number
  sizeCode?: string
  colorCodes?: string[]
  polishing?: boolean
  // Section 3: Tech constraints (hard filters, no surcharge) — BR-03
  maxColors?: number
  enclosedChamber?: boolean
  nozzleDiameterMm?: number
  maxToleranceMm?: string
  minLayerHeightMm?: string
  // Section 4/5: Machine binding type — BR-04, BR-05, BR-09
  bindingType?: number   // 0=None, 1=ByModel, 2=LikeOldOrder
  pinnedModelId?: string
  referenceLineId?: string
}

/** Eligible machine model for pin dropdown per BR-04 thresholds. */
export interface ModelSummary {
  id: string
  name: string
  approvedMachineCount: number
  labCount: number
}

// Selector labels only — actual rates live server-side in the versioned pricing
// parameter set and arrive frozen on each quote (FR-SCHED-010, BR-QUOTE-004).
export const MATERIALS = [
  { code: 'PLA', label: 'PLA', desc: 'Rẻ, dễ in, tốt cho trang trí' },
  { code: 'PETG', label: 'PETG', desc: 'Bền, chịu nhiệt tốt hơn' },
  { code: 'ABS', label: 'ABS', desc: 'Cứng, chịu mài mòn' },
  { code: 'TPU', label: 'TPU', desc: 'Dẻo, cao su' },
  { code: 'RESIN', label: 'Resin', desc: 'Chi tiết mịn, chất lượng cao' },
]

export interface ModelColorRegion {
  index: number
  key: string
  rawName?: string | null
  hexColor?: string | null
  triangleCount: number
  suggestedColorCode: string
}

export interface ModelColorsResponse {
  modelId: string
  fileFormat: string
  supportsMultiColor: boolean
  colorCount: number
  regions: ModelColorRegion[]
  parseWarning?: string | null
}

export interface DeliveryPreviewResponse {
  earliestDeliveryDate: string
  requestedDeliveryDate: string
  promisedDeliveryDate: string
  canMeetRequestedDate: boolean
  lastMileDays: number
  estimatedHubReadyDate?: string | null
  expectedDeliveryDate?: string | null
  productionCompleteDate?: string | null
  estimatedPrintMinutes?: number | null
  labTransitDays?: number | null
  hubProcessingDays?: number | null
  feasibilityMessage?: string | null
}

export const COLORS: { code: string; label: string; hex: string; lightBorder?: boolean }[] = [
  { code: 'BLACK', label: 'Đen', hex: '#1F2430' },
  { code: 'WHITE', label: 'Trắng', hex: '#FFFFFF', lightBorder: true },
  { code: 'SIGNALRED', label: 'Đỏ', hex: '#DC2626' },
  { code: 'BLUE', label: 'Xanh dương', hex: '#2563EB' },
  { code: 'GREEN', label: 'Xanh lá', hex: '#16A34A' },
  { code: 'YELLOW', label: 'Vàng', hex: '#EAB308', lightBorder: true },
  { code: 'ORANGE', label: 'Cam', hex: '#EA580C' },
  { code: 'GREY', label: 'Xám', hex: '#6B7280' },
  { code: 'TRANSPARENT', label: 'Trong suốt', hex: '#E5E7EB', lightBorder: true },
]

export function getColorOption(code: string) {
  return COLORS.find(c => c.code === code)
}

export function getColorLabel(code: string): string {
  return getColorOption(code)?.label ?? code
}

export const QUALITY_GRADES = [
  { layerMm: 0.3, label: 'Draft', note: 'In nhanh, kinh tế' },
  { layerMm: 0.2, label: 'Standard', note: 'Cân bằng chất lượng & tốc độ' },
  { layerMm: 0.1, label: 'High', note: 'Chi tiết tốt' },
  { layerMm: 0.05, label: 'Ultra', note: 'Chi tiết tối đa, lâu nhất' },
]

export const INFILL_OPTIONS = [10, 30, 50, 100]
