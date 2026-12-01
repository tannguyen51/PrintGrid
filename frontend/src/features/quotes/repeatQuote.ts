import type { Quote, QuoteCalculation } from './quoteTypes'

function repeatCalculation(unit: QuoteCalculation, quantity: number): QuoteCalculation {
  const scale = (amount: number) => amount / (unit.quantity ?? 1) * quantity
  return {
    ...unit, quantity,
    colors: unit.colors.map(color => ({ ...color, grams: scale(color.grams), amount: color.amount == null ? undefined : scale(color.amount) })),
    printMinutes: scale(unit.printMinutes),
    slicerPrintMinutes: scale(unit.slicerPrintMinutes ?? 0),
    materialAmount: scale(unit.materialAmount), machineAmount: scale(unit.machineAmount),
    serviceAmount: scale(unit.serviceAmount), failureAllowance: scale(unit.failureAllowance),
    totalAmount: scale(unit.totalAmount), setupAmount: scale(unit.setupAmount ?? 0),
    hubAmount: scale(unit.hubAmount ?? 0), pinSurchargeAmount: scale(unit.pinSurchargeAmount ?? 0),
    plateCount: Math.ceil(scale(unit.plateCount ?? 1)),
    toolChangeCount: unit.toolChangeCount == null ? unit.toolChangeCount : Math.ceil(scale(unit.toolChangeCount)),
    unpinnedCalculation: unit.unpinnedCalculation ? repeatCalculation(unit.unpinnedCalculation, quantity) : undefined,
  }
}

/** Immediate price preview while the server verifies capacity for this quantity and option. */
export function repeatQuote(source: Quote, quantity: number, usePinnedModel: boolean): Quote {
  const item = source.items[0]
  const basis = item.calculation?.configurationBasis
  const automatic = basis?.automatic ?? (source.isPinnedModelQuote ? item.calculation?.unpinnedCalculation : item.calculation)
  const unit = usePinnedModel ? basis?.pinned ?? item.calculation : automatic
  const repeated = unit ? repeatCalculation(unit, quantity) : undefined
  const calculation = repeated ? { ...repeated, configurationBasis: basis,
    unpinnedCalculation: usePinnedModel && automatic ? repeatCalculation(automatic, quantity) : undefined } : undefined
  return {
    ...source, totalPrice: calculation?.totalAmount ?? item.unitPrice * quantity,
    isPinnedModelQuote: usePinnedModel,
    estimatedHubReadyDate: null, promisedDeliveryDate: null,
    unpinnedPriceVnd: usePinnedModel && automatic ? automatic.totalAmount / (automatic.quantity ?? 1) * quantity : null,
    unpinnedDeliveryDay: null,
    items: [{ ...item, quantity, unitPrice: unit ? unit.totalAmount / (unit.quantity ?? 1) : item.unitPrice,
      materialCostAmount: unit ? unit.materialAmount / (unit.quantity ?? 1) : item.materialCostAmount,
      machineTimeCostAmount: unit ? unit.machineAmount / (unit.quantity ?? 1) : item.machineTimeCostAmount,
      estimatedPrintMinutes: unit ? Math.ceil(unit.printMinutes / (unit.quantity ?? 1)) : item.estimatedPrintMinutes,
      estimatedMaterialGrams: unit ? unit.colors.reduce((sum, color) => sum + color.grams, 0) / (unit.quantity ?? 1) : item.estimatedMaterialGrams,
      calculation }],
  }
}

export function toUnitQuote(quote: Quote): Quote {
  const hasPinned = !!quote.isPinnedModelQuote || !!quote.items[0].calculation?.configurationBasis?.pinned
  return { ...repeatQuote(quote, 1, hasPinned),
    estimatedHubReadyDate: quote.items[0].quantity === 1 && hasPinned === !!quote.isPinnedModelQuote ? quote.estimatedHubReadyDate : null,
    unpinnedDeliveryDay: quote.items[0].quantity === 1 ? quote.isPinnedModelQuote ? quote.unpinnedDeliveryDay : quote.estimatedHubReadyDate : null }
}
