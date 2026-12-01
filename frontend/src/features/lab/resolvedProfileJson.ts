import type { PrinterConfiguration } from '../ops/labTypes'

type JsonRecord = Record<string, unknown>

export interface ResolvedProfileValues {
  machineName?: string
  manufacturer?: string
  machineModel?: string
  materialCode?: string
  buildWidthMm: number
  buildDepthMm: number
  buildHeightMm: number
  minLayerHeightMm: number
  extruderCount: number
  maximumColorSlots: number
  nozzleDiameterMm: number
  filamentDiameterMm: number
  heatedBed: boolean
  maxNozzleTemperatureC: number
  maxBedTemperatureC: number
}

function object(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Profile thiếu ${label}.`)
  return value as JsonRecord
}

function numberValue(source: JsonRecord, key: string): number {
  const value = Number(source[key])
  if (!Number.isFinite(value)) throw new Error(`Profile thiếu hoặc sai thông số ${key}.`)
  return value
}

function optionalText(source: JsonRecord, ...keys: string[]) {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

/** Reads every machine field that a resolved Cura profile can authoritatively provide. */
export function parseResolvedProfileJson(jsonText: string): ResolvedProfileValues {
  const root = object(JSON.parse(jsonText), 'đối tượng gốc')
  const global = object(root.global, 'global')
  const maximumColorSlots = numberValue(global, 'machine_extruder_count')
  if (!Number.isInteger(maximumColorSlots) || maximumColorSlots < 1 || maximumColorSlots > 8) {
    throw new Error('Số tool màu trong profile phải từ 1 đến 8.')
  }

  const tools = Array.from({ length: maximumColorSlots }, (_, index) =>
    object(root[`extruder.${index}`], `extruder.${index}`),
  )
  const nozzleTemperatures = tools.flatMap((tool) => [
    numberValue(tool, 'material_print_temperature'),
    numberValue(tool, 'material_print_temperature_layer_0'),
  ])
  const bedTemperatures = tools.flatMap((tool) => [
    numberValue(tool, 'material_bed_temperature'),
    numberValue(tool, 'material_bed_temperature_layer_0'),
  ])
  const rawHeatedBed = global.machine_heated_bed
  if (typeof rawHeatedBed !== 'boolean' && rawHeatedBed !== 'true' && rawHeatedBed !== 'false') {
    throw new Error('Profile thiếu hoặc sai thông số machine_heated_bed.')
  }

  return {
    machineName: optionalText(global, 'machine_name'),
    manufacturer: optionalText(global, 'machine_manufacturer', 'manufacturer'),
    machineModel: optionalText(global, 'machine_model', 'machine_name'),
    materialCode: optionalText(global, 'material_code', 'material_type') ?? optionalText(tools[0], 'material_code', 'material_type'),
    buildWidthMm: numberValue(global, 'machine_width'),
    buildDepthMm: numberValue(global, 'machine_depth'),
    buildHeightMm: numberValue(global, 'machine_height'),
    minLayerHeightMm: numberValue(global, 'layer_height'),
    extruderCount: maximumColorSlots,
    maximumColorSlots,
    nozzleDiameterMm: numberValue(global, 'machine_nozzle_size'),
    filamentDiameterMm: numberValue(global, 'material_diameter'),
    heatedBed: rawHeatedBed === true || rawHeatedBed === 'true',
    maxNozzleTemperatureC: Math.max(...nozzleTemperatures),
    maxBedTemperatureC: Math.max(...bedTemperatures),
  }
}

export function applyResolvedProfileToPrinter(
  current: PrinterConfiguration,
  values: ResolvedProfileValues,
): PrinterConfiguration {
  return {
    ...current,
    manufacturer: values.manufacturer ?? current.manufacturer,
    extruderCount: values.extruderCount,
    maximumColorSlots: values.maximumColorSlots,
    nozzleDiameterMm: values.nozzleDiameterMm,
    filamentDiameterMm: values.filamentDiameterMm,
    heatedBed: values.heatedBed,
    maxNozzleTemperatureC: values.maxNozzleTemperatureC,
    maxBedTemperatureC: values.heatedBed ? values.maxBedTemperatureC : 0,
    curaDefinitionId: '',
    curaExtruderDefinitionId: '',
    curaVariantId: '',
    curaQualityId: '',
  }
}
