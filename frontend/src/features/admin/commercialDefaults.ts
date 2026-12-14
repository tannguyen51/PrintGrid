import type { CommercialParameters } from './useAdminConfiguration'

export const DEFAULT_COMMERCIAL_PARAMETERS: CommercialParameters = {
  materialRates: { PLA: 470, PETG: 575, ABS: 520, TPU: 680, RESIN: 1550 },
  materialDensities: { PLA: 1.24, PETG: 1.27, ABS: 1.04, TPU: 1.21, RESIN: 1.1 },
  pricePerPrintHour: 94500, hubHandlingFee: 25000, platformMarginPercent: 12,
  prioritySurchargePercent: 20, autoLaneThreshold: 300000, quoteValidityHours: 48,
  assignmentWeights: { time: 0.3, load: 0.2, quality: 0.2, cost: 0.15, logistics: 0.15 },
  maxBatchSize: 100, schedulingTimeBudgetSeconds: 30, slaRiskThresholdHours: 24,
  labProvisionalBaseScore: 0.5, labProvisionalWeightK: 5, labProvisionalThreshold: 10,
}
