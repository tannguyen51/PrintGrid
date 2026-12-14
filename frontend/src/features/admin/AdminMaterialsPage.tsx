import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Grid, InputAdornment, LinearProgress, MenuItem, Paper,
  Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { AddRounded, EditOutlined, PaymentsOutlined, SearchRounded } from '@mui/icons-material'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { ClientPaginationBar } from '../../shared/components/ClientPaginationBar'
import { MATERIAL_FAMILIES, MATERIAL_PRESETS, catalogColors, materialFamily } from '../../shared/materialCatalog'
import { normalizeMaterialColor } from '../../shared/materialColors'
import { DEFAULT_COMMERCIAL_PARAMETERS } from './commercialDefaults'
import { EMPTY_MATERIAL_FORM, materialColorPayload, materialColorRates, materialForm, materialPayload, parseMaterialDecimal, type MaterialForm } from './materialManagement'
import {
  type CatalogItem, useCatalogItems, useCommercialConfigurations, useSaveCatalogItem,
} from './useAdminConfiguration'

const fmt = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 4 })
const price = (value?: number) => value == null ? 'Chưa có giá' : `${fmt(value)} đ/g`
const pricePerKg = (value?: number) => value == null ? 'Giá cơ bản' : `${fmt(value)} đ/kg`
const familyOf = (item: CatalogItem) => String(item.properties.familyCode || materialFamily(item.code))
export default function AdminMaterialsPage() {
  const catalog = useCatalogItems()
  const configurations = useCommercialConfigurations()
  const saveMaterial = useSaveCatalogItem()
  const active = configurations.data?.find(item => item.status === 'Active')
  const base = active?.parameters ?? DEFAULT_COMMERCIAL_PARAMETERS
  const materials = (catalog.data ?? []).filter(item => item.catalogType === 'Material')
    .sort((a, b) => familyOf(a).localeCompare(familyOf(b)) || a.name.localeCompare(b.name, 'vi'))
  const families = [...new Set([...MATERIAL_FAMILIES, ...materials.map(familyOf)])].sort()
  const colors = catalogColors((catalog.data ?? []).filter(item => item.catalogType === 'Color' && !item.isDeprecated)
    .map(item => ({ code: item.code, label: item.name, hex: String(item.properties.hex ?? '#808080') })))
  for (const item of materials) {
    for (const code of Array.isArray(item.properties.availableColorCodes) ? item.properties.availableColorCodes : []) {
      if (typeof code !== 'string') continue
      const normalized = normalizeMaterialColor(code)
      if (!colors.some(color => color.code === normalized)) colors.push({ code: normalized, label: normalized, hex: '#808080' })
    }
    for (const code of Object.keys(materialColorRates(item, base.colorPricePerKg))) {
      if (!colors.some(color => color.code === code)) colors.push({ code, label: code, hex: '#808080' })
    }
  }
  const ready = catalog.isSuccess
  const refreshing = catalog.isFetching
  const [search, setSearch] = useState('')
  const [familyFilter, setFamilyFilter] = useState('ALL')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(10)
  const [form, setForm] = useState<MaterialForm>(EMPTY_MATERIAL_FORM)
  const [editing, setEditing] = useState<CatalogItem | null>(null)
  const [dialog, setDialog] = useState<'material' | 'price' | 'color' | null>(null)
  const [colorDraft, setColorDraft] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [message, setMessage] = useState('')
  const filtered = materials.filter(item => {
    const term = search.trim().toLocaleLowerCase('vi-VN')
    return (!term || [item.code, item.name, familyOf(item), item.properties.variant, item.properties.brand]
      .some(value => String(value ?? '').toLocaleLowerCase('vi-VN').includes(term)))
      && (familyFilter === 'ALL' || familyOf(item) === familyFilter)
      && (statusFilter === 'ALL' || statusFilter === 'ACTIVE' && !item.isDeprecated || statusFilter === 'STOPPED' && item.isDeprecated)
  })
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1))
  const visible = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  const busy = saveMaterial.isPending
  const change = (key: keyof MaterialForm, value: string | boolean) => setForm(previous => ({ ...previous, [key]: value }))
  const selectedColors = colors.filter(color => (form.availableColorCodes ?? colors.map(item => item.code)).includes(color.code))
  const pricedMaterialColors = editing?.properties.availableColorCodes
  const priceColors = Array.isArray(pricedMaterialColors)
    ? colors.filter(color => pricedMaterialColors.includes(color.code) || colorDraft[color.code] != null)
    : colors

  function openEditor(item?: CatalogItem, priceOnly = false) {
    setEditing(item ?? null)
    setForm(item ? materialForm(item) : { ...EMPTY_MATERIAL_FORM })
    setFormError('')
    setDialog(priceOnly ? 'price' : 'material')
  }

  function openColors(item: CatalogItem) {
    setEditing(item)
    setFormError('')
    setColorDraft(Object.fromEntries(Object.entries(materialColorRates(item, base.colorPricePerKg))
      .map(([code, rate]) => [code, String(rate)])))
    setDialog('color')
  }

  async function saveColors() {
    if (!editing) return
    setFormError('')
    try {
      const rates: Record<string, number> = {}
      for (const [code, input] of Object.entries(colorDraft)) {
        if (!input.trim()) continue
        const rate = Number(input)
        if (!Number.isFinite(rate) || rate <= 0) throw new Error(`Giá màu ${code} phải lớn hơn 0.`)
        rates[code] = rate
      }
      await saveMaterial.mutateAsync(materialColorPayload(editing, rates))
      setDialog(null)
      setMessage(`Đã cập nhật giá theo màu của ${editing.name} cho báo giá mới.`)
    } catch (error) { setFormError(getApiErrorMessage(error, 'Không lưu được giá theo màu.')) }
  }

  async function save() {
    setFormError('')
    try {
      const payload = materialPayload(form, editing)
      if (!editing && materials.some(item => item.code === payload.code))
        throw new Error('Mã vật liệu này đã tồn tại. Hãy chỉnh sửa vật liệu hiện có hoặc dùng mã khác.')
      await saveMaterial.mutateAsync(payload)
      setDialog(null)
      setMessage(`Đã lưu ${payload.name}. Giá mới dùng cho báo giá được tạo sau thời điểm cập nhật.`)
    } catch (error) { setFormError(getApiErrorMessage(error, 'Không lưu được vật liệu. Vui lòng thử lại.')) }
  }

  return <Stack spacing={3} className="admin-page">
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={2}>
      <Box><Typography variant="h1">Vật liệu &amp; giá</Typography><Typography color="text.secondary">Thêm dòng nhựa, chỉnh giá cơ bản và giá riêng cho từng màu.</Typography></Box>
      <Button variant="contained" startIcon={<AddRounded />} disabled={!ready || busy || refreshing} onClick={() => openEditor()}>Thêm vật liệu</Button>
    </Stack>
    {message && <Alert severity="success" onClose={() => setMessage('')}>{message}</Alert>}
    {catalog.isError && <Alert severity="error"
      action={<Button onClick={() => void catalog.refetch()}>Thử lại</Button>}>
      Không tải được danh mục vật liệu. Vui lòng thử lại trước khi chỉnh sửa.
    </Alert>}
    {configurations.isError && <Alert severity="warning" action={<Button onClick={() => void configurations.refetch()}>Thử lại</Button>}>
      Chưa tải được giá màu từ cấu hình cũ. Bạn vẫn có thể thêm hoặc sửa vật liệu; hãy tải lại trước khi chỉnh giá theo màu của vật liệu cũ.
    </Alert>}

    <Grid container spacing={2}>{[
      { label: 'Tổng số dòng vật liệu', value: materials.length },
      { label: 'Đang sử dụng', value: materials.filter(item => !item.isDeprecated).length },
      { label: 'Màu có giá riêng', value: materials.reduce((total, item) => total + Object.keys(materialColorRates(item, base.colorPricePerKg)).length, 0) },
    ].map(item => <Grid key={item.label} size={{ xs: 12, sm: 4 }}><Paper variant="outlined" sx={{ p: 2.5, borderRadius: 3 }}>
      <Typography variant="body2" color="text.secondary">{item.label}</Typography>
      <Typography sx={{ mt: 1, fontWeight: 750, fontSize: 28 }}>{ready ? item.value : '—'}</Typography>
    </Paper></Grid>)}</Grid>

    <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 3 }}>
      <Typography fontWeight={750}>Bảng giá vật liệu</Typography>
      <Typography variant="body2" color="text.secondary" mt={0.75}>
        Giá cơ bản và giá theo màu có hiệu lực ngay với báo giá mới sau khi lưu. Màu không đặt giá riêng dùng giá cơ bản. Báo giá đã lưu giữ nguyên giá đã chốt.
      </Typography>
      <Button component={Link} to="/admin/commercial-configurations" size="small" sx={{ mt: 1, px: 0 }}>Cấu hình thương mại</Button>
    </Paper>

    <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} sx={{ p: 2.5 }}>
        <TextField fullWidth size="small" label="Tìm vật liệu" placeholder="Tên, mã, dòng nhựa hoặc hãng" value={search}
          onChange={event => { setSearch(event.target.value); setPage(0) }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded fontSize="small" /></InputAdornment> }} />
        <TextField select size="small" label="Nhóm nhựa" sx={{ minWidth: { md: 160 } }} value={familyFilter}
          onChange={event => { setFamilyFilter(event.target.value); setPage(0) }}>
          <MenuItem value="ALL">Tất cả nhóm</MenuItem>{families.map(code => <MenuItem key={code} value={code}>{code}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Trạng thái" sx={{ minWidth: { md: 190 } }} value={statusFilter}
          onChange={event => { setStatusFilter(event.target.value); setPage(0) }}>
          <MenuItem value="ALL">Tất cả trạng thái</MenuItem><MenuItem value="ACTIVE">Đang sử dụng</MenuItem>
          <MenuItem value="STOPPED">Ngừng sử dụng</MenuItem>
        </TextField>
      </Stack>
      {refreshing && <LinearProgress />}
      {catalog.isPending ? <Box p={5} textAlign="center"><CircularProgress size={28} /><Typography mt={1}>Đang tải vật liệu…</Typography></Box>
        : materials.length === 0 && catalog.isSuccess ? <Box textAlign="center" py={6} px={2}>
          <PaymentsOutlined sx={{ fontSize: 40, color: 'text.disabled' }} /><Typography fontWeight={700} mt={1}>Chưa có vật liệu</Typography>
          <Typography color="text.secondary" mt={0.5} mb={2}>Thêm dòng nhựa đầu tiên cùng đơn giá và khối lượng riêng.</Typography>
          <Button variant="outlined" startIcon={<AddRounded />} disabled={!ready || busy || refreshing} onClick={() => openEditor()}>Thêm vật liệu</Button>
        </Box> : <>
          <TableContainer><Table sx={{ minWidth: 820 }} aria-label="Danh sách vật liệu và đơn giá">
            <TableHead><TableRow><TableCell>Vật liệu</TableCell><TableCell>Nhóm / dòng</TableCell>
              <TableCell align="right">Giá cơ bản</TableCell><TableCell align="right">Giá theo màu</TableCell>
              <TableCell>Trạng thái</TableCell><TableCell align="right">Thao tác</TableCell></TableRow></TableHead>
            <TableBody>{visible.map(item => <TableRow key={item.id} hover>
              <TableCell><Typography fontWeight={700}>{item.name}</Typography><Typography variant="caption" color="text.secondary">{item.code}</Typography>
                {item.properties.brand != null && <Typography variant="caption" display="block" color="text.secondary">{String(item.properties.brand)}</Typography>}</TableCell>
              <TableCell><Chip size="small" variant="outlined" label={familyOf(item)} /><Typography variant="caption" display="block" color="text.secondary" mt={0.5}>
                {String(item.properties.variant || 'Tiêu chuẩn')}{typeof item.properties.density === 'number' ? ` · ${fmt(item.properties.density)} g/cm³` : ''}
              </Typography><Typography variant="caption" display="block" color="text.secondary">
                {Array.isArray(item.properties.availableColorCodes) ? `${item.properties.availableColorCodes.length} màu được chọn` : 'Tất cả màu'}
              </Typography></TableCell>
              <TableCell align="right"><Typography variant="body2" fontWeight={650}>{price(item.unitRate ?? base.materialRates[item.code])}</Typography>
                {(item.unitRate ?? base.materialRates[item.code]) != null && <Typography variant="caption" color="text.secondary">{fmt((item.unitRate ?? base.materialRates[item.code])! * 1000)} đ/kg</Typography>}</TableCell>
              <TableCell align="right"><Typography variant="body2" fontWeight={650}>{Object.keys(materialColorRates(item, base.colorPricePerKg)).length} màu</Typography>
                <Typography variant="caption" color="text.secondary">Màu khác dùng giá cơ bản</Typography></TableCell>
              <TableCell><Chip size="small" color={item.isDeprecated ? 'default' : 'success'} variant="outlined" label={item.isDeprecated ? 'Ngừng sử dụng' : 'Đang sử dụng'} /></TableCell>
              <TableCell align="right"><Stack direction="row" justifyContent="flex-end" gap={0.5}>
                <Button size="small" startIcon={<EditOutlined />} aria-label={`Sửa thông tin ${item.name}`} disabled={!ready || busy || refreshing} onClick={() => openEditor(item)}>Sửa</Button>
                <Button size="small" variant="outlined" aria-label={`Chỉnh giá ${item.name}`} disabled={!ready || busy || refreshing} onClick={() => openEditor(item, true)}>Chỉnh giá</Button>
                <Button size="small" variant="outlined" aria-label={`Giá theo màu ${item.name}`} disabled={!ready || busy || refreshing || !configurations.isSuccess} onClick={() => openColors(item)}>Giá theo màu</Button>
              </Stack></TableCell>
            </TableRow>)}{filtered.length === 0 && materials.length > 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 5 }}>Không tìm thấy vật liệu phù hợp. Hãy đổi từ khóa hoặc bộ lọc.</TableCell></TableRow>}</TableBody>
          </Table></TableContainer>
          {materials.length > 0 && <ClientPaginationBar count={filtered.length} page={currentPage} pageSize={pageSize} onPageChange={setPage}
            onPageSizeChange={size => { setPageSize(size); setPage(0) }} />}
        </>}
    </Paper>

    <Dialog open={dialog === 'color'} onClose={() => { if (!saveMaterial.isPending) setDialog(null) }} fullWidth maxWidth="sm">
      <DialogTitle>Giá theo màu · {editing?.name}</DialogTitle>
      <DialogContent><Stack spacing={2} mt={1}>
        {formError && <Alert severity="error">{formError}</Alert>}
        <Typography variant="body2" color="text.secondary">Giá cơ bản: {price(editing?.unitRate)}. Để trống một màu để dùng giá cơ bản.</Typography>
        {priceColors.map(color => <Stack key={color.code} direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }}>
          <Stack direction="row" gap={1} alignItems="center" sx={{ flex: 1 }}><Box sx={{ bgcolor: color.hex, width: 20, height: 20, borderRadius: '50%', border: '1px solid', borderColor: 'divider' }} />
            <Typography fontWeight={650}>{color.label}</Typography><Typography variant="caption" color="text.secondary">{color.code}</Typography></Stack>
          <TextField size="small" type="number" label={`Giá ${color.label}`} value={colorDraft[color.code] ?? ''}
            onChange={event => setColorDraft(previous => ({ ...previous, [color.code]: event.target.value }))}
            inputProps={{ min: 1, step: 'any' }} InputProps={{ endAdornment: <InputAdornment position="end">đ/kg</InputAdornment> }}
            helperText={pricePerKg(base.colorPricePerKg?.[`${editing?.code}:${color.code}`])} sx={{ width: { xs: '100%', sm: 210 } }} />
        </Stack>)}
      </Stack></DialogContent>
      <DialogActions><Button disabled={saveMaterial.isPending} onClick={() => setDialog(null)}>Hủy</Button>
        <Button variant="contained" disabled={saveMaterial.isPending} onClick={() => void saveColors()}>{saveMaterial.isPending ? 'Đang lưu…' : 'Lưu giá theo màu'}</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'material' || dialog === 'price'} onClose={() => { if (!saveMaterial.isPending) setDialog(null) }} fullWidth maxWidth="sm">
      <DialogTitle>{dialog === 'price' ? `Chỉnh giá · ${editing?.name}` : editing ? `Sửa vật liệu · ${editing.code}` : 'Thêm vật liệu'}</DialogTitle>
      <DialogContent><Stack component="form" id="material-form" spacing={2.5} mt={1} onSubmit={event => { event.preventDefault(); void save() }}>
        {formError && <Alert severity="error">{formError}</Alert>}
        <Box component="fieldset" disabled={saveMaterial.isPending} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}><Stack spacing={2.5}>
          {dialog !== 'price' && <>
            {!editing && <Autocomplete options={MATERIAL_PRESETS} getOptionLabel={option => option.name}
              onChange={(_, preset) => { if (preset) setForm(previous => ({ ...previous, code: preset.code, name: preset.name, familyCode: preset.familyCode, variant: preset.variant })) }}
              renderInput={params => <TextField {...params} label="Điền nhanh dòng nhựa (tùy chọn)" placeholder="PLA Silk, PLA Matte, PETG High Flow…" />} />}
            <TextField label="Mã vật liệu" value={form.code} disabled={!!editing} required onChange={event => change('code', event.target.value.toUpperCase())}
              inputProps={{ maxLength: 32 }} helperText="Mỗi dòng dùng mã riêng, ví dụ PLA-SILK hoặc PETG-HF." />
            <TextField label="Tên vật liệu" value={form.name} required onChange={event => change('name', event.target.value)} inputProps={{ maxLength: 120 }} />
            <Autocomplete freeSolo options={families} value={form.familyCode || null} inputValue={form.familyCode}
              onInputChange={(_, value) => change('familyCode', value.trim().toUpperCase())}
              renderInput={params => <TextField {...params} required label="Nhóm nhựa" placeholder="Chọn hoặc nhập nhóm mới" inputProps={{ ...params.inputProps, maxLength: 32 }} />} />
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
              <TextField fullWidth label="Dòng nhựa" placeholder="Silk, Matte, Plus…" value={form.variant} onChange={event => change('variant', event.target.value)} inputProps={{ maxLength: 120 }} />
              <TextField fullWidth label="Hãng sản xuất" value={form.brand} onChange={event => change('brand', event.target.value)} inputProps={{ maxLength: 120 }} />
            </Stack>
            <TextField label="Mô tả" multiline minRows={2} value={form.description} onChange={event => change('description', event.target.value)} inputProps={{ maxLength: 1000 }} />
            <Stack spacing={1}>
              <Autocomplete multiple disableCloseOnSelect options={colors} value={selectedColors}
                isOptionEqualToValue={(option, value) => option.code === value.code}
                getOptionLabel={option => option.label}
                onChange={(_, selected) => setForm(previous => ({ ...previous, availableColorCodes: selected.map(color => color.code) }))}
                renderOption={(props, option) => <Box component="li" {...props} key={option.code} sx={{ gap: 1.5 }}>
                  <Box sx={{ bgcolor: option.hex, width: 18, height: 18, borderRadius: '50%', border: '1px solid', borderColor: 'divider', flexShrink: 0 }} />
                  {option.label} <Typography variant="caption" color="text.secondary">{option.code}</Typography>
                </Box>}
                renderInput={params => <TextField {...params} label="Màu của vật liệu" placeholder="Chọn nhiều màu" required={!form.availableColorCodes?.length && !editing} />}
                limitTags={3} />
              <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
                <Button size="small" onClick={() => setForm(previous => ({ ...previous, availableColorCodes: colors.map(color => color.code) }))}>Chọn tất cả màu</Button>
                <Typography variant="caption" color="text.secondary">
                  {form.availableColorCodes === null ? 'Vật liệu cũ: đang dùng tất cả màu trong danh mục.' : `${form.availableColorCodes.length} màu được chọn. Chỉ các màu này xuất hiện khi đặt in và nhập kho.`}
                </Typography>
              </Stack>
            </Stack>
          </>}
          {dialog === 'price' && <Typography variant="body2" color="text.secondary">{editing?.code} · Giá hiện tại: {price(editing?.unitRate ?? base.materialRates[form.code])}</Typography>}
          <TextField required type="text" label="Đơn giá vật liệu" value={form.unitRate} onChange={event => change('unitRate', event.target.value)}
            inputProps={{ inputMode: 'decimal' }} InputProps={{ endAdornment: <InputAdornment position="end">đ/g</InputAdornment> }}
            helperText={parseMaterialDecimal(form.unitRate) !== null ? `Tương đương ${fmt(parseMaterialDecimal(form.unitRate)! * 1000)} đ/kg` : 'Nhập giá bán cho mỗi gram vật liệu; dùng dấu phẩy hoặc dấu chấm cho số thập phân.'} />
          <TextField required type="text" label="Khối lượng riêng" value={form.density} onChange={event => change('density', event.target.value)}
            inputProps={{ inputMode: 'decimal' }} InputProps={{ endAdornment: <InputAdornment position="end">g/cm³</InputAdornment> }}
            helperText="Ví dụ 1,33 hoặc 1.33 g/cm³." />
          {dialog !== 'price' && <Stack spacing={1.5} sx={{ mt: 0.5 }}>
            <FormControlLabel sx={{ m: 0, px: 1.5, minHeight: 52, border: '1px solid', borderColor: 'divider', borderRadius: 2, '& .MuiSwitch-root': { mr: 1 } }}
              control={<Switch checked={form.isPremium} onChange={event => change('isPremium', event.target.checked)} />} label="Vật liệu cao cấp" />
            <FormControlLabel sx={{ m: 0, px: 1.5, minHeight: 52, border: '1px solid', borderColor: 'divider', borderRadius: 2, '& .MuiSwitch-root': { mr: 1 } }}
              control={<Switch checked={!form.isDeprecated} onChange={event => change('isDeprecated', !event.target.checked)} />} label="Đang sử dụng" />
          </Stack>}
        </Stack></Box>
        {editing && Object.keys(materialColorRates(editing, base.colorPricePerKg)).length > 0 && <Alert severity="info">{Object.keys(materialColorRates(editing, base.colorPricePerKg)).length} màu của vật liệu này có giá riêng. Chọn “Giá theo màu” ở danh sách để chỉnh.</Alert>}
        <Typography variant="body2" color="text.secondary">Giá mới có hiệu lực ngay với báo giá được tạo sau khi lưu.</Typography>
      </Stack></DialogContent>
      <DialogActions><Button disabled={saveMaterial.isPending} onClick={() => setDialog(null)}>Hủy</Button>
        <Button variant="contained" type="submit" form="material-form" disabled={saveMaterial.isPending || refreshing}>{saveMaterial.isPending ? 'Đang lưu…' : 'Lưu vật liệu'}</Button></DialogActions>
    </Dialog>

  </Stack>
}
