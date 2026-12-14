import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Paper, Stack, Switch, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material'
import { AddRounded, DeleteOutlineRounded, EditRounded } from '@mui/icons-material'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { type CatalogItem, useCatalogItems, useDeleteCatalogItem, useSaveCatalogItem } from './useAdminConfiguration'
import { ClientPaginationBar } from '../../shared/components/ClientPaginationBar'
import { MATERIAL_FAMILIES, MATERIAL_PRESETS, materialFamily } from '../../shared/materialCatalog'
import { parseMaterialDecimal } from './materialManagement'

const types = [
  ['Material', 'Vật liệu'], ['Color', 'Màu sắc'], ['Technology', 'Công nghệ'],
  ['QualityGrade', 'Cấp chất lượng'], ['PostProcessing', 'Hậu xử lý'],
] as const

type Form = {
  code: string; name: string; description: string; unitRate: string
  isPremium: boolean; isDeprecated: boolean
  density: string; heatResistanceC: string; hex: string
  familyCode: string; variant: string; brand: string
  minLayerHeightMm: string; inspectionLevel: string; leadTimeHours: string
  baseProperties: Record<string, unknown>
}
const empty: Form = {
  code: '', name: '', description: '', unitRate: '', isPremium: false, isDeprecated: false,
  density: '', heatResistanceC: '', hex: '#808080', minLayerHeightMm: '',
  familyCode: '', variant: '', brand: '',
  inspectionLevel: 'standard', leadTimeHours: '', baseProperties: {},
}

export default function AdminSharedCatalogPage() {
  const query = useCatalogItems(); const saveMutation = useSaveCatalogItem(); const deleteMutation = useDeleteCatalogItem()
  const [type, setType] = useState<string>('Material'); const [form, setForm] = useState<Form>(empty); const [editing, setEditing] = useState<CatalogItem | null>(null); const [open, setOpen] = useState(false); const [error, setError] = useState('')
  const [page, setPage] = useState(0); const [pageSize, setPageSize] = useState(10)
  const items = useMemo(() => (query.data ?? []).filter(x => x.catalogType === type), [query.data, type])
  const visibleItems = items.slice(page * pageSize, page * pageSize + pageSize)
  const showCreate = () => { setEditing(null); setForm({ ...empty, baseProperties: {} }); setError(''); setOpen(true) }
  const showEdit = (item: CatalogItem) => {
    const text = (key: string) => item.properties[key] == null ? '' : String(item.properties[key])
    setEditing(item)
    setForm({
      code: item.code, name: item.name, description: item.description ?? '', unitRate: item.unitRate?.toString() ?? '',
      isPremium: item.isPremium, isDeprecated: item.isDeprecated,
      density: text('density'), heatResistanceC: text('heatResistanceC'), hex: text('hex') || '#808080',
      familyCode: text('familyCode') || materialFamily(item.code), variant: text('variant'), brand: text('brand'),
      minLayerHeightMm: text('minLayerHeightMm'), inspectionLevel: text('inspectionLevel') || 'standard',
      leadTimeHours: text('leadTimeHours'), baseProperties: { ...item.properties },
    })
    setError(''); setOpen(true)
  }
  const save = async () => {
    setError('')
    if (type === 'Material' && (parseMaterialDecimal(form.density) === null || parseMaterialDecimal(form.unitRate) === null)) { setError('Vật liệu cần đơn giá và khối lượng riêng lớn hơn 0. Dùng dấu phẩy hoặc dấu chấm cho số thập phân.'); return }
    if (type === 'Material' && !/^[A-Z0-9_-]{1,32}$/.test(form.familyCode)) { setError('Vui lòng chọn hoặc nhập mã nhóm nhựa hợp lệ.'); return }
    if (type === 'Color' && !/^#[0-9A-F]{6}$/i.test(form.hex)) { setError('Mã màu phải có dạng #RRGGBB.'); return }
    if (type === 'Technology' && Number(form.minLayerHeightMm) <= 0) { setError('Chiều cao lớp nhỏ nhất phải lớn hơn 0.'); return }
    if (type === 'PostProcessing' && Number(form.leadTimeHours) < 0) { setError('Thời gian xử lý không được âm.'); return }
    const properties: Record<string, unknown> = { ...form.baseProperties }
    const replace = (key: string, value: string, numeric = true) => { if (value === '') delete properties[key]; else properties[key] = numeric ? Number(value) : value }
    if (type === 'Material') {
      properties.density = parseMaterialDecimal(form.density); replace('heatResistanceC', form.heatResistanceC)
      replace('familyCode', form.familyCode.trim().toUpperCase(), false)
      replace('variant', form.variant.trim(), false); replace('brand', form.brand.trim(), false)
    }
    if (type === 'Color') replace('hex', form.hex, false)
    if (type === 'Technology') replace('minLayerHeightMm', form.minLayerHeightMm)
    if (type === 'QualityGrade') replace('inspectionLevel', form.inspectionLevel, false)
    if (type === 'PostProcessing') replace('leadTimeHours', form.leadTimeHours)
    try {
      await saveMutation.mutateAsync({ type, code: form.code, name: form.name, description: form.description || undefined, unitRate: type === 'Material' ? parseMaterialDecimal(form.unitRate)! : form.unitRate === '' ? undefined : Number(form.unitRate), isPremium: form.isPremium, isDeprecated: form.isDeprecated, properties })
      setOpen(false)
    } catch (e) { setError(getApiErrorMessage(e, 'Không thể lưu mục danh mục.')) }
  }
  const remove = async (item: CatalogItem) => { if (!confirm(`Xóa “${item.name}”? Mục đã được sử dụng sẽ bị chặn.`)) return; setError(''); try { await deleteMutation.mutateAsync({ type: item.catalogType, code: item.code }) } catch (e) { setError(getApiErrorMessage(e, 'Không thể xóa. Hãy ngừng sử dụng mục này thay vì xóa.')) } }

  return <Box className="admin-page">
    <Box className="admin-page-body">
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} mb={3}><Stack direction="row" spacing={1.5} alignItems="center"><Box><Typography variant="h1">Danh mục dùng chung</Typography><Typography color="text.secondary">Dữ liệu chuẩn dùng xuyên suốt báo giá, sản xuất và kiểm tra chất lượng.</Typography></Box></Stack><Button variant="contained" startIcon={<AddRounded />} onClick={showCreate}>Thêm mục</Button></Stack>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {type === 'Material' && <Alert severity="info" sx={{ mb: 2 }} action={<Button component={Link} to="/admin/materials">Vật liệu &amp; giá</Button>}>Thêm vật liệu, chỉnh giá và áp dụng bảng giá tại trang quản lý vật liệu.</Alert>}
    {query.isError && <Alert severity="error" sx={{ mb: 2 }} action={<Button onClick={() => { void query.refetch() }}>Thử lại</Button>}>Không tải được danh mục dùng chung.</Alert>}
    <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}><Tabs value={type} onChange={(_, value) => { setType(value); setPage(0) }} variant="scrollable" scrollButtons="auto" sx={{ borderBottom: 1, borderColor: 'divider', px: 1 }}>{types.map(([value, label]) => <Tab key={value} value={value} label={label} />)}</Tabs>
      {query.isLoading ? <Box p={4} textAlign="center"><CircularProgress /></Box> : query.isError && !query.data ? null : items.length === 0 ? <Box p={5} textAlign="center"><Typography color="text.secondary">Chưa có dữ liệu trong danh mục này.</Typography></Box> : <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />}>{visibleItems.map(item => <Stack key={item.id} direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={2} px={2.5} py={2} sx={{ opacity: item.isDeprecated ? 0.6 : 1 }}><Box flex={1}><Stack direction="row" spacing={1} alignItems="center"><Typography fontWeight={750}>{item.name}</Typography><Chip size="small" label={item.code} variant="outlined" /><Chip size="small" label={`r${item.revision}`} />{item.isPremium && <Chip size="small" color="secondary" label="Cao cấp" />}{item.isDeprecated && <Chip size="small" color="warning" label="Ngừng sử dụng" />}</Stack>{type === 'Material' && <Typography variant="body2" color="text.secondary">Nhóm {String(item.properties.familyCode || materialFamily(item.code))}{item.properties.variant ? ' · ' + String(item.properties.variant) : ''}{item.properties.brand ? ' · ' + String(item.properties.brand) : ''}</Typography>}{item.description && <Typography variant="body2" color="text.secondary" mt={0.5}>{item.description}</Typography>}</Box><Stack direction="row" alignItems="center">{item.unitRate != null && <Typography fontWeight={700} mr={2}>{item.unitRate.toLocaleString('vi-VN')} đ</Typography>}<Tooltip title="Chỉnh sửa tạo revision mới"><IconButton onClick={() => showEdit(item)}><EditRounded /></IconButton></Tooltip><Tooltip title="Chỉ xóa được mục chưa từng sử dụng"><IconButton color="error" onClick={() => remove(item)}><DeleteOutlineRounded /></IconButton></Tooltip></Stack></Stack>)}</Stack>}
      {!query.isLoading && items.length > 0 && <ClientPaginationBar count={items.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(0) }} />}
    </Paper>

    <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth><DialogTitle>{editing ? `Cập nhật ${editing.code}` : 'Thêm mục danh mục'}</DialogTitle><DialogContent><Stack spacing={2} mt={1}>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField select label="Loại danh mục" value={type} onChange={e => { setType(e.target.value); setForm(f => ({ ...empty, code: f.code, name: f.name, description: f.description, baseProperties: {} })) }} disabled={!!editing}>{types.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}</TextField>
      <TextField label="Mã" value={form.code} onChange={e => setForm(f => ({ ...f, code: e.target.value.toUpperCase() }))} disabled={!!editing} required helperText="Chỉ dùng chữ, số, gạch ngang hoặc gạch dưới" />
      <TextField label="Tên hiển thị" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
      <TextField label="Mô tả" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} multiline minRows={2} />

      {type === 'Material' && <>
        {!editing && <Autocomplete options={MATERIAL_PRESETS} getOptionLabel={option => option.name}
          onChange={(_, preset) => { if (preset) setForm(f => ({ ...f, code: preset.code, name: preset.name, familyCode: preset.familyCode, variant: preset.variant })) }}
          renderInput={params => <TextField {...params} label="Điền nhanh dòng nhựa" helperText="Chọn mẫu hoặc nhập thông tin riêng. Mỗi dòng có mã và đơn giá độc lập." />} />}
        <Autocomplete freeSolo options={MATERIAL_FAMILIES} value={form.familyCode || null}
          inputValue={form.familyCode} onInputChange={(_, value) => setForm(f => ({ ...f, familyCode: value.trim().toUpperCase() }))}
          renderInput={params => <TextField {...params} label="Nhóm nhựa" required placeholder="PLA, PETG, ABS…" />} />
        <TextField label="Dòng nhựa" value={form.variant} onChange={e => setForm(f => ({ ...f, variant: e.target.value }))} placeholder="Tiêu chuẩn, Silk, Matte, Plus, High Flow…" inputProps={{ maxLength: 120 }} />
        <TextField label="Hãng sản xuất (tùy chọn)" value={form.brand} onChange={e => setForm(f => ({ ...f, brand: e.target.value }))} helperText="Nếu cần tách tồn kho theo hãng, tạo mã riêng, ví dụ ESUN-PLA-PLUS và chọn nhóm PLA." inputProps={{ maxLength: 120 }} />
        <TextField type="text" label="Đơn giá mỗi gram (VNĐ)" value={form.unitRate} onChange={e => setForm(f => ({ ...f, unitRate: e.target.value }))} required inputProps={{ inputMode: 'decimal' }} helperText="Dùng dấu phẩy hoặc dấu chấm cho số thập phân; áp dụng giá tại trang Vật liệu & giá." />
        <TextField type="text" label="Khối lượng riêng (g/cm³)" value={form.density} onChange={e => setForm(f => ({ ...f, density: e.target.value }))} required inputProps={{ inputMode: 'decimal' }} helperText="Ví dụ 1,33 hoặc 1.33 g/cm³." />
        <TextField type="number" label="Nhiệt độ chịu nhiệt (°C)" value={form.heatResistanceC} onChange={e => setForm(f => ({ ...f, heatResistanceC: e.target.value }))} inputProps={{ min: 0 }} />
      </>}
      {type === 'Color' && <Stack direction="row" spacing={2} alignItems="center"><TextField type="color" label="Chọn màu" value={form.hex} onChange={e => setForm(f => ({ ...f, hex: e.target.value.toUpperCase() }))} sx={{ width: 120 }} InputLabelProps={{ shrink: true }} /><TextField fullWidth label="Mã màu HEX" value={form.hex} onChange={e => setForm(f => ({ ...f, hex: e.target.value.toUpperCase() }))} placeholder="#2563EB" /></Stack>}
      {type === 'Technology' && <TextField type="number" label="Chiều cao lớp nhỏ nhất (mm)" value={form.minLayerHeightMm} onChange={e => setForm(f => ({ ...f, minLayerHeightMm: e.target.value }))} required inputProps={{ step: 0.01, min: 0.01 }} />}
      {type === 'QualityGrade' && <TextField select label="Mức kiểm tra" value={form.inspectionLevel} onChange={e => setForm(f => ({ ...f, inspectionLevel: e.target.value }))}><MenuItem value="basic">Cơ bản</MenuItem><MenuItem value="standard">Tiêu chuẩn</MenuItem><MenuItem value="strict">Nghiêm ngặt</MenuItem></TextField>}
      {type === 'PostProcessing' && <><TextField type="number" label="Giá dịch vụ (VNĐ)" value={form.unitRate} onChange={e => setForm(f => ({ ...f, unitRate: e.target.value }))} inputProps={{ min: 0 }} /><TextField type="number" label="Thời gian xử lý dự kiến (giờ)" value={form.leadTimeHours} onChange={e => setForm(f => ({ ...f, leadTimeHours: e.target.value }))} inputProps={{ min: 0 }} /></>}

      <FormControlLabel control={<Switch checked={form.isPremium} onChange={e => setForm(f => ({ ...f, isPremium: e.target.checked }))} />} label="Mục cao cấp" />
      <FormControlLabel control={<Switch checked={form.isDeprecated} onChange={e => setForm(f => ({ ...f, isDeprecated: e.target.checked }))} />} label="Ngừng sử dụng cho dữ liệu mới" />
    </Stack></DialogContent><DialogActions><Button onClick={() => setOpen(false)}>Hủy</Button><Button variant="contained" disabled={!form.code.trim() || !form.name.trim() || saveMutation.isPending} onClick={save}>{editing ? 'Tạo revision mới' : 'Thêm mục'}</Button></DialogActions></Dialog>
    </Box>
  </Box>
}
