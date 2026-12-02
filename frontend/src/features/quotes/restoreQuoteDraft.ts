import { assignedColors } from '../../shared/threeMf/colorGroups'
import { normalizeMaterialColor } from '../../shared/materialColors'
import { QUALITY_GRADES, type Quote, type TechRequirements } from './quoteTypes'

export function restoreQuoteDraft(quote: Quote) {
  if (quote.items.length !== 1) return null
  const item = quote.items[0]
  const calculation = item.calculation
  const assignments = calculation?.colorAssignments?.map(assignment => ({
    ...assignment, colorCode: normalizeMaterialColor(assignment.colorCode),
  })) ?? []
  const colors = assignments.length ? assignedColors(assignments)
    : calculation?.colors.map(color => normalizeMaterialColor(color.colorCode)) ?? [normalizeMaterialColor(item.colorCode)]
  const requirements = calculation?.requirements
  const constraints: TechRequirements = {}
  if (requirements) {
    for (const key of ['maxColors', 'enclosedChamber', 'nozzleDiameterMm', 'maxToleranceMm', 'minLayerHeightMm'] as const) {
      if (requirements[key] != null) Object.assign(constraints, { [key]: requirements[key] })
    }
  }
  const largestDimension = calculation ? Math.max(calculation.widthMm, calculation.depthMm, calculation.heightMm) : 0
  const inferredSize = calculation?.modelScale != null && Math.abs(calculation.modelScale - 1) > .00001
    ? ([['S', 100], ['M', 200], ['L', 300]] as const).find(([, edge]) => Math.abs(largestDimension - edge) < .01)?.[0] : undefined
  const sizeCode = calculation?.sizeCode ?? inferredSize ?? 'ORIGINAL'
  const polishing = (calculation?.serviceAmount ?? 0) > 0
  const layerIndex = Math.max(0, QUALITY_GRADES.findIndex(grade => grade.layerMm === item.layerHeightMm))
  const pinnedModelId = quote.isPinnedModelQuote ? requirements?.pinnedModelId ?? null : null
  const availablePinnedModelId = calculation?.configurationBasis?.pinned?.requirements?.pinnedModelId ?? pinnedModelId
  const pinningEnabled = calculation?.configurationBasis?.pinningEnabled ?? !!availablePinnedModelId
  const automaticQuantity = quote.isPinnedModelQuote
    ? calculation?.configurationBasis?.automaticQuantity ?? item.quantity : item.quantity
  const pinnedQuantity = !availablePinnedModelId ? 1 : quote.isPinnedModelQuote
    ? item.quantity : calculation?.configurationBasis?.pinnedQuantity ?? item.quantity
  const configuration = [item.modelId, item.materialCode, colors, assignments, sizeCode, polishing, layerIndex, item.infillPercent, constraints]
  return { item, assignments, colors, constraints, sizeCode, polishing, layerIndex, pinnedModelId,
    availablePinnedModelId, pinningEnabled, automaticQuantity, pinnedQuantity,
    configKey: JSON.stringify([...configuration, pinnedModelId]),
    pinnedConfigKey: availablePinnedModelId ? JSON.stringify([...configuration, availablePinnedModelId]) : null,
    automaticConfigKey: JSON.stringify([...configuration, null]) }
}
