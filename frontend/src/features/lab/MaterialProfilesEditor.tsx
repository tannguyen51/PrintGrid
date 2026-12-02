import { Alert, Button, Stack, TextField, Typography } from '@mui/material'
import { useState } from 'react'
import { parseResolvedProfileJson } from './resolvedProfileJson'

export interface MaterialProfileDraft {
  settingsJson: string
  sourceFileName?: string
}

export function materialCodes(value: string) {
  return [...new Set(value.split(',').map((material) => material.trim().toUpperCase()).filter(Boolean))]
}

export default function MaterialProfilesEditor({ materials, value, onChange, createSample }: {
  materials: string[]
  value: Record<string, MaterialProfileDraft>
  onChange: (value: Record<string, MaterialProfileDraft>) => void
  createSample: (material: string) => string
}) {
  const [error, setError] = useState('')
  return <Stack spacing={2}>
    {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
    <Alert severity="info">
      Gửi một lần cho {materials.length} vật liệu của máy. Mỗi vật liệu có cấu hình in riêng để Admin kiểm tra và duyệt.
      Khung JSON mẫu cần được kiểm tra, điều chỉnh theo cấu hình in thực tế trước khi gửi.
    </Alert>
    <Button variant="outlined" onClick={() => onChange({
      ...value,
      ...Object.fromEntries(materials.filter((material) => !value[material]?.settingsJson.trim())
        .map((material) => [material, { settingsJson: createSample(material) }])),
    })}>Tạo khung JSON cho tất cả vật liệu chưa nhập</Button>
    {materials.map((material) => <Stack key={material} spacing={1} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2 }}>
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
