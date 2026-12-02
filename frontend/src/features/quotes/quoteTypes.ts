import type { ColorGroupAssignment } from '../../shared/threeMf/colorGroups'
export { PRINT_COLORS as COLORS } from '../../shared/threeMf/colorGroups'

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
  quantity?: number
  unpinnedCalculation?: QuoteCalculation | null
  configurationBasis?: { automatic?: QuoteCalculation | null; pinned?: QuoteCalculation | null; automaticQuantity?: number; pinnedQuantity?: number; pinningEnabled?: boolean | null } | null
  sizeCode?: string | null
  modelScale?: number
  colorAssignments?: ColorGroupAssignment[] | null
  widthMm: number; depthMm: number; heightMm: number
  colors: { colorCode: string; grams: number; pricePerKg?: number; amount?: number }[]
  printMinutes: number; pricePerHour?: number; materialAmount: number; machineAmount: number
  failureRate?: number; failureAllowance: number; polishingPerUnit?: number; serviceAmount: number; totalAmount: number
  setupAmount?: number; hubAmount?: number; pinSurchargeAmount?: number; pinSurchargeCoefficient?: number
  calibrationFactor?: number; slicerPrintMinutes?: number; plateCount?: number
  sourcePlateCount?: number; toolChangeCount?: number | null
  requirements?: TechRequirements & { pinnedModelId?: string | null; pinnedModelName?: string | null } | null
}

export interface TechRequirements {
  maxColors?: number
  enclosedChamber?: boolean
  nozzleDiameterMm?: number
  maxToleranceMm?: number
  minLayerHeightMm?: number
}

export type QuoteStatus = 'Pending' | 'Draft' | 'PendingReview' | 'Ready' | 'Expired' | 'Converted' | 'Failed'

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  Pending: 'Đang tính giá', Draft: 'Bản nháp', PendingReview: 'Chờ Ops duyệt', Ready: 'Đã duyệt',
  Expired: 'Hết hiệu lực', Converted: 'Đã đặt hàng', Failed: 'Không thể báo giá',
}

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
  unpinnedPriceVnd?: number | null
  unpinnedDeliveryDay?: string | null
  pinSurchargeCoefficient?: number | null
  isPinnedModelQuote?: boolean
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
  colorAssignments?: ColorGroupAssignment[]
  polishing?: boolean
  // Section 3: Tech constraints (hard filters, no surcharge) — BR-03
  maxColors?: number
  enclosedChamber?: boolean
  nozzleDiameterMm?: number
  maxToleranceMm?: number
  minLayerHeightMm?: number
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
}

export interface MachineModelOptions {
  models: ModelSummary[]
  matchingMachineCount: number
  pinSurchargeCoefficient: number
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

export const QUALITY_GRADES = [
  { layerMm: 0.3, label: 'Draft', note: 'In nhanh, kinh tế' },
  { layerMm: 0.2, label: 'Standard', note: 'Cân bằng chất lượng & tốc độ' },
  { layerMm: 0.1, label: 'High', note: 'Chi tiết tốt' },
  { layerMm: 0.05, label: 'Ultra', note: 'Chi tiết tối đa, lâu nhất' },
]

export const INFILL_OPTIONS = [10, 30, 50, 100]
