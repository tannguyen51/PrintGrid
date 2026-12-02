import { Alert, Button, Stack, TextField, Typography, ToggleButton, ToggleButtonGroup } from '@mui/material'
import { useState } from 'react'
import { parseResolvedProfileJson } from './resolvedProfileJson'

import { DEFAULT_PROFILE_MATERIALS, parseMaterialProfileBundle, serializeMaterialProfileBundle, type MaterialProfileDraft } from './materialProfileBundle'
export type { MaterialProfileDraft } from './materialProfileBundle'

export function materialCodes(value: string) {
  return [...new Set(value.split(',').map((material) => material.trim().toUpperCase()).filter(Boolean))]
}

export default function MaterialProfilesEditor({ materials, value, onChange, onMaterialsChange, createSample }: {
  materials: string[]
  value: Record<string, MaterialProfileDraft>
  onChange: (value: Record<string, MaterialProfileDraft>) => void
  onMaterialsChange: (materials: string[]) => void
  createSample: (material: string) => string
}) {
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'bundle' | 'individual'>('bundle')
  const [bundleText, setBundleText] = useState<string | null>(null)
  function importBundle(text: string, fileName?: string) {
    setBundleText(text)
    try {
      const drafts = parseMaterialProfileBundle(text, fileName)
      onMaterialsChange(Object.keys(drafts))
      onChange(drafts)
      setError('')
    } catch (err) {
      onChange(Object.fromEntries(materials.map((material) => [material, { settingsJson: '' }])))
      setError(err instanceof Error ? err.message : 'File JSON không hợp lệ.')
    }
  }
  function generate(materialList: string[]) {
    const drafts = Object.fromEntries(materialList.map((material) =>
      [material, value[material]?.settingsJson.trim() ? value[material] : { settingsJson: createSample(material) }]))
    onMaterialsChange(materialList)
    onChange(drafts)
    setBundleText(null)
    setError('')
  }
  function currentBundle() {
    try { return serializeMaterialProfileBundle(Object.fromEntries(materials.map((code) => [code, value[code] ?? { settingsJson: '' }]))) }
    catch { return '' }
  }
  return <Stack spacing={2}>
    {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
    <Alert severity="info">
      Đang khai báo {materials.length} vật liệu: {materials.join(', ')}. Một file JSON chung có thể chứa tất cả cấu hình vật liệu của máy.
      Khung JSON mẫu cần được kiểm tra, điều chỉnh theo cấu hình in thực tế trước khi gửi.
    </Alert>
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
      <Button variant="outlined" onClick={() => generate(materials)}>Tạo khung cho vật liệu đã khai báo</Button>
      <Button variant="outlined" onClick={() => generate([...new Set([...materials, ...DEFAULT_PROFILE_MATERIALS])])}>
        Thêm đủ 7 vật liệu PLA, PETG, TPU, ABS, ASA, PVA, PET
      </Button>
    </Stack>
    <ToggleButtonGroup exclusive value={mode} size="small" onChange={(_, next) => {
      if (!next) return
      setMode(next)
      setBundleText(null)
    }}>
      <ToggleButton value="bundle">Một file JSON chung</ToggleButton>
      <ToggleButton value="individual">Chỉnh từng vật liệu</ToggleButton>
    </ToggleButtonGroup>
    {mode === 'bundle' ? <Stack spacing={1}>
      <Stack direction="row" spacing={1}>
        <Button component="label" variant="outlined">Tải file JSON chung
          <input hidden type="file" accept=".json,application/json" onChange={async (event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            if (file.size > 16 * 1024 * 1024) { setError('File chung tối đa 16 MB.'); return }
            try { importBundle(await file.text(), file.name) }
            catch { setError('Không đọc được file JSON chung.') }
          }} />
        </Button>
        <Button onClick={() => {
          try {
            const text = bundleText ?? currentBundle()
            parseMaterialProfileBundle(text)
            const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
            const link = document.createElement('a')
            link.href = url
            link.download = 'machine-materials.profiles.json'
            link.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
          } catch (err) { setError(err instanceof Error ? err.message : 'JSON không hợp lệ.') }
        }}>Xuất file JSON chung</Button>
      </Stack>
      <TextField multiline minRows={10} maxRows={22} required label="Profile máy — tất cả vật liệu trong một JSON"
        helperText="File có dạng materials: { PLA: { global, extruder.0 }, PETG: { global, extruder.0 }, ... }. Nhập file sẽ cập nhật danh sách vật liệu của máy."
        value={bundleText ?? currentBundle()} onChange={(event) => importBundle(event.target.value)} />
    </Stack> : materials.map((material) => <Stack key={material} spacing={1} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2 }}>
      <Typography fontWeight={700}>{material}</Typography>
      <Stack direction="row" spacing={1}>
        <Button component="label" variant="outlined">
          {value[material]?.sourceFileName || 'Tải resolved JSON'}
          <input hidden type="file" accept=".json,application/json" onChange={async (event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            // The server validates the full contents; keep invalid drafts editable here.
            if (file.size > 2 * 1024 * 1024) { setError(`File ${material} tối đa 2 MB.`); return }
            try {
              const settingsJson = await file.text()
              onChange({ ...value, [material]: { settingsJson, sourceFileName: file.name } })
              setError('')
            } catch { setError(`Không đọc được file ${material}.`) }
          }} />
        </Button>
        <Button onClick={() => onChange({ ...value, [material]: { settingsJson: createSample(material) } })}>
          Tạo khung JSON mẫu
        </Button>
      </Stack>
      <TextField multiline minRows={4} maxRows={10} required label={`Cấu hình resolved JSON cho ${material}`}
        value={value[material]?.settingsJson ?? ''}
        onChange={(event) => onChange({ ...value, [material]: { ...value[material], settingsJson: event.target.value } })} />
    </Stack>)}
  </Stack>
}

export function prepareMaterialProfiles(materials: string[], drafts: Record<string, MaterialProfileDraft>) {
  if (!materials.length) throw new Error('Vui lòng chọn ít nhất một vật liệu.')
  return materials.map((materialCode) => {
    const draft = drafts[materialCode]
    if (!draft?.settingsJson.trim()) throw new Error(`Vui lòng nhập cấu hình JSON cho ${materialCode}.`)
    try {
      const parsed = parseResolvedProfileJson(draft.settingsJson)
      if (parsed.materialCode && parsed.materialCode.toUpperCase() !== materialCode)
        throw new Error(`JSON khai báo vật liệu ${parsed.materialCode}.`)
    } catch (error) {
      throw new Error(`Cấu hình ${materialCode} không hợp lệ: ${error instanceof Error ? error.message : 'JSON không hợp lệ'}`)
    }
    return { materialCode, ...draft }
  })
}
