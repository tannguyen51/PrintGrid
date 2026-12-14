import { Alert, Box, Button, Chip, Stack, TextField, Typography, ToggleButton, ToggleButtonGroup } from '@mui/material'
import { AutoFixHighRounded, CodeRounded, DownloadRounded, UploadFileRounded } from '@mui/icons-material'
import { useState } from 'react'
import { parseResolvedProfileJson } from './resolvedProfileJson'

import { parseMaterialProfileBundle, serializeMaterialProfileBundle, type MaterialProfileDraft } from './materialProfileBundle'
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
  const codeFieldSx = {
    '& .MuiOutlinedInput-root': { bgcolor: '#F8FAFD', borderRadius: 0, p: { xs: 1.5, sm: 2 }, alignItems: 'flex-start' },
    '& .MuiOutlinedInput-notchedOutline': { border: 0 },
    '& .MuiInputBase-input': { fontFamily: 'Consolas, "SFMono-Regular", monospace', fontSize: '0.8125rem', lineHeight: 1.8, tabSize: 2 },
  }
  return <Stack spacing={2} sx={{ minWidth: 0 }}>
    {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2.5, overflow: 'hidden', bgcolor: 'background.paper' }}>
    <Stack spacing={2} sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box sx={{ display: 'grid', placeItems: 'center', width: 40, height: 40, flexShrink: 0, borderRadius: 2, bgcolor: '#F1EEFF', color: 'primary.main' }}><CodeRounded /></Box>
          <Box>
            <Typography fontWeight={750}>Cấu hình vật liệu</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>Tất cả cấu hình của máy trong một file JSON. Mỗi dòng nhựa dùng mã riêng, ví dụ PLA, PLA-SILK, PETG-HF.</Typography>
          </Box>
        </Stack>
        <Button variant="contained" disableElevation startIcon={<AutoFixHighRounded />} sx={{ alignSelf: { xs: 'stretch', sm: 'center' }, flexShrink: 0, borderRadius: 2, py: 1 }}
          onClick={() => generate(materials)}>Tạo khung cho vật liệu đã khai báo</Button>
      </Stack>
      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>{materials.length} vật liệu đã khai báo</Typography>
        {materials.map((material) => <Chip key={material} size="small" label={material} sx={{ bgcolor: '#F1EEFF', color: '#5940CB', fontWeight: 650, borderRadius: 1.25 }} />)}
      </Stack>
    </Stack>
    <Stack spacing={2} sx={{ px: { xs: 2, sm: 2.5 }, py: 2, bgcolor: '#FAFBFE', borderTop: '1px solid', borderColor: 'divider' }}>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
    <ToggleButtonGroup exclusive value={mode} size="small" onChange={(_, next) => {
      if (!next) return
      setMode(next)
      setBundleText(null)
    }} sx={{ bgcolor: '#EDF0F6', p: 0.5, borderRadius: 2, alignSelf: 'flex-start', '& .MuiToggleButtonGroup-grouped': { border: 0, borderRadius: '6px !important', px: { xs: 1.25, sm: 1.75 }, py: 0.75, textTransform: 'none', fontSize: '0.8125rem', fontWeight: 650, color: 'text.secondary', '&.Mui-selected': { bgcolor: 'background.paper', color: 'primary.main', boxShadow: '0 1px 4px rgba(25, 35, 60, 0.10)', '&:hover': { bgcolor: 'background.paper' } } } }}>
      <ToggleButton value="bundle" aria-label="Chỉnh một file JSON chung">Một file JSON chung</ToggleButton>
      <ToggleButton value="individual" aria-label="Chỉnh cấu hình từng vật liệu">Chỉnh từng vật liệu</ToggleButton>
    </ToggleButtonGroup>
    {mode === 'bundle' && <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button size="small" component="label" variant="outlined" startIcon={<UploadFileRounded />} sx={{ bgcolor: 'background.paper', borderRadius: 1.5 }}>Tải file JSON
          <input hidden type="file" accept=".json,application/json" onChange={async (event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            if (file.size > 16 * 1024 * 1024) { setError('File chung tối đa 16 MB.'); return }
            try { importBundle(await file.text(), file.name) }
            catch { setError('Không đọc được file JSON chung.') }
          }} />
        </Button>
        <Button size="small" startIcon={<DownloadRounded />} sx={{ borderRadius: 1.5 }} onClick={() => {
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
        }}>Xuất file</Button>
      </Stack>}
    </Stack>
    {mode === 'bundle' ? <Stack spacing={1}>
      <Box sx={{ border: '1px solid', borderColor: error ? 'error.main' : 'divider', borderRadius: 2, overflow: 'hidden', '&:focus-within': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 } }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 2, py: 1.25, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
          <CodeRounded sx={{ fontSize: 18, color: 'text.secondary' }} />
          <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600, flex: 1 }}>machine-materials.profiles.json</Typography>
          <Chip size="small" label="JSON" variant="outlined" sx={{ height: 22, fontSize: '0.65rem', borderRadius: 1 }} />
        </Stack>
        <TextField fullWidth multiline minRows={10} maxRows={20} required
          slotProps={{ htmlInput: { 'aria-label': 'Cấu hình JSON cho tất cả vật liệu', spellCheck: false } }}
          sx={codeFieldSx} value={bundleText ?? currentBundle()} onChange={(event) => importBundle(event.target.value)} />
      </Box>
      <Typography variant="caption" color="text.secondary">Tải file chung sẽ cập nhật danh sách vật liệu của máy theo nội dung file.</Typography>
    </Stack> : materials.map((material) => <Stack key={material} spacing={1.5} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2, bgcolor: 'background.paper' }}>
      <Typography fontWeight={700}>{material}</Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button size="small" component="label" variant="outlined" startIcon={<UploadFileRounded />}>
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
        <Button size="small" startIcon={<AutoFixHighRounded />} onClick={() => onChange({ ...value, [material]: { settingsJson: createSample(material) } })}>
          Tạo khung JSON mẫu
        </Button>
      </Stack>
      <TextField multiline minRows={4} maxRows={10} required label={`Cấu hình JSON cho ${material}`}
        sx={{ ...codeFieldSx, '& .MuiOutlinedInput-root': { ...codeFieldSx['& .MuiOutlinedInput-root'], borderRadius: 1.5 }, '& .MuiOutlinedInput-notchedOutline': { border: '1px solid #E2E6F0' } }}
        value={value[material]?.settingsJson ?? ''}
        onChange={(event) => onChange({ ...value, [material]: { ...value[material], settingsJson: event.target.value } })} />
    </Stack>)}
    <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.65 }}>Khung mẫu là cấu hình tham khảo theo nhóm nhựa. Kiểm tra và điều chỉnh thông số thực tế cho từng dòng nhựa và hãng trước khi gửi Admin duyệt.</Typography>
    </Stack>
    </Box>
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
