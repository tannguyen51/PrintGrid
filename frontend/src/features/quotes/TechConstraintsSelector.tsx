import { useState } from 'react'
import { Checkbox, FormControlLabel, Grid, MenuItem, TextField, Typography } from '@mui/material'
import type { TechRequirements } from './quoteTypes'

export type TechConstraintsValue = TechRequirements

function DecimalRequirementField({ label, value, max, helperText, onChange }: {
  label: string; value: number | undefined; max: number; helperText: string
  onChange: (next: number | undefined) => void
}) {
  const [draft, setDraft] = useState({ value, text: value?.toString() ?? '' })
  // Retain the decimal separator while typing, and accept externally restored values.
  const text = Object.is(draft.value, value) ? draft.text : value?.toString() ?? ''
  const invalid = value != null && (!Number.isFinite(value) || value <= 0 || value > max)
  return <TextField fullWidth label={label} value={text} error={invalid}
    slotProps={{ htmlInput: { inputMode: 'decimal' } }}
    helperText={invalid ? `Nhập số lớn hơn 0 và không quá ${max} mm, hoặc để trống.` : helperText}
    onChange={event => {
      const raw = event.target.value
      const normalized = raw.trim().replace(',', '.')
      const next = normalized === '' ? undefined
        : /^\d*(?:\.\d*)?$/.test(normalized) ? Number(normalized) : Number.NaN
      setDraft({ value: next, text: raw })
      onChange(next)
    }} />
}

export default function TechConstraintsSelector({ value, onValueChange, colorCount = 1 }: {
  value: TechRequirements; onValueChange: (next: TechRequirements) => void; colorCount?: number
}) {
  function number(key: keyof TechRequirements, text: string) {
    onValueChange({ ...value, [key]: text === '' ? undefined : Number(text) })
  }
  return <>
    <Typography variant="body2" color="text.secondary">
      Yêu cầu kỹ thuật không có phụ phí riêng. Ít máy phù hợp hơn có thể làm thời gian chờ dài hơn.
    </Typography>
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, sm: 6 }}><TextField select fullWidth label="Số màu máy cần hỗ trợ"
        value={value.maxColors ?? ''} onChange={e => number('maxColors', e.target.value)}
        helperText={`Sản phẩm có ${colorCount} màu; máy cần hỗ trợ ít nhất ${Math.max(colorCount, value.maxColors ?? 0)} màu.`}>
        <MenuItem value="">Theo số màu sản phẩm</MenuItem>
        {[1, 2, 3, 4].map(n => <MenuItem key={n} value={n}>{n} màu trở lên</MenuItem>)}
      </TextField></Grid>
      <Grid size={{ xs: 12, sm: 6 }}><TextField select fullWidth label="Đường kính đầu phun"
        value={value.nozzleDiameterMm ?? ''} onChange={e => number('nozzleDiameterMm', e.target.value)}
        helperText="Máy phải có đúng đường kính đầu phun đã chọn.">
        <MenuItem value="">Hệ thống tự chọn</MenuItem>
        {[0.2, 0.4, 0.6].map(n => <MenuItem key={n} value={n}>{n} mm</MenuItem>)}
      </TextField></Grid>
      <Grid size={{ xs: 12, sm: 6 }}><DecimalRequirementField label="Sai số tối đa (±mm)" max={10}
        value={value.maxToleranceMm} onChange={next => onValueChange({ ...value, maxToleranceMm: next })}
        helperText="Để trống để dùng yêu cầu chất lượng của sản phẩm." /></Grid>
      <Grid size={{ xs: 12, sm: 6 }}><DecimalRequirementField label="Khả năng in lớp mỏng đến (mm)" max={1}
        value={value.minLayerHeightMm} onChange={next => onValueChange({ ...value, minLayerHeightMm: next })}
        helperText="Ví dụ 0,1 mm: máy phải in được lớp 0,1 mm hoặc mỏng hơn." /></Grid>
      <Grid size={{ xs: 12 }}><FormControlLabel label="Cần máy có buồng kín"
        control={<Checkbox checked={value.enclosedChamber === true}
          onChange={(_, checked) => onValueChange({ ...value, enclosedChamber: checked ? true : undefined })} />} /></Grid>
    </Grid>
  </>
}
