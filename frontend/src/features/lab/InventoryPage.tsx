import { useMemo, useState } from 'react'
import { Alert, Autocomplete, Avatar, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Divider, FormControl, Grid, IconButton, InputAdornment, InputLabel, LinearProgress, MenuItem, Select, Stack, TablePagination, TextField, Tooltip, Typography } from '@mui/material'
import { AddRounded, CategoryOutlined, DeleteOutlineRounded, Inventory2Outlined, SaveRounded, SearchRounded, WarningAmberRounded } from '@mui/icons-material'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { apiClient } from '../../shared/api/apiClient'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { PageBackButton } from '../../shared/components/PageBackButton'
import { normalizeMaterialColor } from '../../shared/materialColors'
import { catalogColors, colorsForMaterial, MATERIAL_FAMILIES, MATERIAL_PRESETS, materialFamily, materialLabel, type PrintingColor } from '../../shared/materialCatalog'
import { usePrintingCatalog } from '../../shared/usePrintingCatalog'

interface Stock { id: string; materialCode: string; colorCode: string; availableGrams: number; reservedGrams: number; assignableGrams: number; reorderPointGrams: number; isLowStock: boolean }

const LEGACY_MATERIALS = [
  { code: 'PLA', name: 'PLA', note: 'Dễ in, đa dụng' }, { code: 'PETG', name: 'PETG', note: 'Bền, chịu ẩm tốt' },
  { code: 'ABS', name: 'ABS', note: 'Cứng, chịu nhiệt' }, { code: 'ASA', name: 'ASA', note: 'Chịu UV, dùng ngoài trời' },
  { code: 'TPU', name: 'TPU / Flexible', note: 'Dẻo, đàn hồi' }, { code: 'NYLON', name: 'Nylon (PA)', note: 'Dai, chịu mài mòn' },
  { code: 'PC', name: 'Polycarbonate', note: 'Rất bền, chịu nhiệt cao' }, { code: 'PP', name: 'Polypropylene', note: 'Nhẹ, chịu hóa chất' },
  { code: 'HIPS', name: 'HIPS', note: 'Nhẹ, dùng làm support' }, { code: 'PVA', name: 'PVA', note: 'Support tan trong nước' },
  { code: 'RESIN', name: 'Resin tiêu chuẩn', note: 'Chi tiết cao' }, { code: 'RESIN-TOUGH', name: 'Resin Tough', note: 'Resin chịu lực' },
] as const

const fmt = (value: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value)
function ColorDot({ code, colors, size = 24 }: { code: string; colors: PrintingColor[]; size?: number }) {
  const color = colors.find(item => item.code === normalizeMaterialColor(code))
  return <Box aria-hidden sx={{ width: size, height: size, flex: '0 0 auto', borderRadius: '50%', bgcolor: color?.hex ?? '#E5E7EB' }} />
}

export default function InventoryPage() {
  const { labId = '' } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const printingCatalog = usePrintingCatalog()
  const materials = printingCatalog.data?.materials ?? []
  const COLORS = catalogColors(printingCatalog.data?.colors)
  const materialName = (code: string) => materialLabel(code, materials)
  const colorInfo = (code: string) => COLORS.find(x => x.code === normalizeMaterialColor(code))
  const materialInputLabel = (code: string) => `${code} — ${materialName(code)}`
  const colorInputLabel = (code: string) => (colorInfo(code)?.label ?? code).toLocaleUpperCase('vi-VN')
  const [materialCode, setMaterial] = useState('PLA')
  const [materialInput, setMaterialInput] = useState<string | null>(null)
  const [familySelection, setFamilySelection] = useState<string | null>(null)
  const [colorCode, setColor] = useState('BLACK')
  const [colorInput, setColorInput] = useState<string | null>(null)
  const selectedMaterial = materials.find(item => item.code === materialCode)
  const selectableColors = colorsForMaterial(selectedMaterial, COLORS)
  const restrictedColors = !!selectedMaterial?.availableColorCodes
  const effectiveColorCode = restrictedColors && !selectableColors.some(item => item.code === normalizeMaterialColor(colorCode))
    ? selectableColors[0]?.code ?? '' : colorCode
  const [quantityGrams, setQuantity] = useState(0)
  const [reorderPointGrams, setReorder] = useState(100)
  const [search, setSearch] = useState('')
  const [materialFilter, setMaterialFilter] = useState('ALL')
  const [familyFilter, setFamilyFilter] = useState('ALL')
  const [colorFilter, setColorFilter] = useState('ALL')
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW' | 'AVAILABLE'>('ALL')
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(5)
  const [deleteTarget, setDeleteTarget] = useState<Stock | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const inventory = useQuery({ queryKey: ['inventory', labId], queryFn: () => apiClient.get<Stock[]>(`/labs/${labId}/inventory`).then(r => r.data), enabled: !!labId })
  const MATERIALS = [...new Map<string, { code: string; name: string; note: string }>([
    ...LEGACY_MATERIALS.map(item => [item.code, item] as const),
    ...MATERIAL_PRESETS.map(item => [item.code, { ...item, note: item.variant }] as const),
    ...(inventory.data ?? []).map(item => [item.materialCode, { code: item.materialCode, name: materialName(item.materialCode), note: '' }] as const),
    ...materials.map(item => [item.code, { code: item.code, name: item.name, note: [item.brand, item.variant, item.description].filter(Boolean).join(' · ') }] as const),
  ]).values()]
  const family = familySelection ?? materialFamily(materialCode, materials)
  const families = [...new Set([...MATERIAL_FAMILIES, ...MATERIALS.map(item => materialFamily(item.code, materials)), family])].filter(Boolean)
  const variants = MATERIALS.filter(item => materialFamily(item.code, materials) === family)
  const save = useMutation({
    mutationFn: async () => {
      const material = materialCode.trim().toUpperCase()
      const color = normalizeMaterialColor(effectiveColorCode)
      if (restrictedColors && !selectableColors.some(item => item.code === color))
        throw new Error('Màu này chưa được khai báo cho vật liệu đã chọn.')
      const existing = inventory.data?.find(x => x.materialCode === material && normalizeMaterialColor(x.colorCode) === color)
      if (existing) {
        return apiClient.post(`/labs/${labId}/inventory/adjustments`, {
          materialCode: material, colorCode: color, deltaGrams: quantityGrams, reason: 'Nhập thêm vật liệu vào kho',
        })
      }
      return apiClient.put(`/labs/${labId}/inventory`, {
        materialCode: material, colorCode: color, quantityGrams, reorderPointGrams,
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory', labId] })
      queryClient.invalidateQueries({ queryKey: ['labs'] })
      setMessage(`Đã cộng thêm ${fmt(quantityGrams)} g vào tồn kho.`)
      setQuantity(0)
      setFamilySelection(null)
    },
  })
  const deleteStock = useMutation({
    mutationFn: (stockId: string) => apiClient.delete(`/labs/${labId}/inventory/${stockId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory', labId] })
      queryClient.invalidateQueries({ queryKey: ['labs'] })
      setMessage('Đã xóa vật liệu khỏi kho.')
      setDeleteTarget(null)
    },
  })
  const totals = useMemo(() => (inventory.data ?? []).reduce((sum, item) => ({ available: sum.available + item.availableGrams, reserved: sum.reserved + item.reservedGrams, low: sum.low + Number(item.isLowStock) }), { available: 0, reserved: 0, low: 0 }), [inventory.data])
  const materialFilters = useMemo(() => [...new Set((inventory.data ?? []).map(item => item.materialCode))].sort(), [inventory.data])
  const colorFilters = useMemo(() => [...new Set((inventory.data ?? []).map(item => item.colorCode))].sort(), [inventory.data])
  const filteredInventory = (() => {
    const keyword = search.trim().toLocaleLowerCase('vi-VN')
    return (inventory.data ?? []).filter(item => {
      const matchesSearch = !keyword || [item.materialCode, materialName(item.materialCode), materialFamily(item.materialCode, materials), item.colorCode, colorInfo(item.colorCode)?.label ?? '']
        .some(value => value.toLocaleLowerCase('vi-VN').includes(keyword))
      const matchesMaterial = (materialFilter === 'ALL' || item.materialCode === materialFilter)
        && (familyFilter === 'ALL' || materialFamily(item.materialCode, materials) === familyFilter)
      const matchesColor = colorFilter === 'ALL' || item.colorCode === colorFilter
      const matchesStock = stockFilter === 'ALL' || (stockFilter === 'LOW' ? item.isLowStock : !item.isLowStock)
      return matchesSearch && matchesMaterial && matchesColor && matchesStock
    })
  })()
  const hasActiveFilters = Boolean(search.trim()) || materialFilter !== 'ALL' || familyFilter !== 'ALL' || colorFilter !== 'ALL' || stockFilter !== 'ALL'
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filteredInventory.length / rowsPerPage) - 1))
  const paginatedInventory = filteredInventory.slice(currentPage * rowsPerPage, currentPage * rowsPerPage + rowsPerPage)

  return <Box sx={{ minHeight: 'calc(100vh - 72px)', bgcolor: '#F8F7FC', py: { xs: 2.5, md: 4 }, px: { xs: 2, md: 3 } }}><Box sx={{ maxWidth: 1120, mx: 'auto' }}><Stack spacing={3}>
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} gap={2}>
      <Stack direction="row" spacing={1.5} alignItems="center"><PageBackButton /><Box><Typography variant="h4" fontWeight={800} color="#17122B">Kho vật liệu</Typography><Typography color="text.secondary">Theo dõi vật liệu, màu sắc và ngưỡng cần nhập thêm</Typography></Box></Stack>
      <Button variant="outlined" onClick={() => navigate('/lab/queue')}>Xem hàng đợi sản xuất</Button>
    </Stack>
    {message && <Alert severity="success" onClose={() => setMessage(null)}>{message}</Alert>}
    {save.isError && <Alert severity="error" onClose={() => save.reset()}>{getApiErrorMessage(save.error, 'Không lưu được tồn kho. Vui lòng kiểm tra lại thông tin.')}</Alert>}
    {deleteStock.isError && <Alert severity="error" onClose={() => deleteStock.reset()}>{getApiErrorMessage(deleteStock.error, 'Không thể xóa vật liệu khỏi kho.')}</Alert>}
    {inventory.isError && <Alert severity="error">Không tải được dữ liệu tồn kho.</Alert>}

    <Grid container spacing={2}>{[
      { label: 'Tổng tồn thực tế', value: `${fmt(totals.available)} g`, color: '#6D5CE7' },
      { label: 'Đang giữ cho đơn', value: `${fmt(totals.reserved)} g`, color: '#3B82F6' },
      { label: 'Cần nhập thêm', value: `${totals.low} loại`, color: totals.low ? '#D97706' : '#16A34A' },
    ].map(item => <Grid key={item.label} size={{ xs: 12, sm: 4 }}><Card variant="outlined" sx={{ height: '100%', borderRadius: 3 }}><CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2 }}><Avatar sx={{ bgcolor: `${item.color}14`, color: item.color }}><Inventory2Outlined /></Avatar><Box><Typography variant="body2" color="text.secondary">{item.label}</Typography><Typography variant="h6" fontWeight={800}>{item.value}</Typography></Box></CardContent></Card></Grid>)}</Grid>

    <Card variant="outlined" sx={{ borderRadius: 3, overflow: 'visible' }}><CardContent sx={{ p: { xs: 2.5, md: 3 } }}>
      <Stack direction="row" spacing={1.2} alignItems="center" mb={.5}><AddRounded sx={{ color: 'primary.main' }} /><Typography variant="h6" fontWeight={800}>Cập nhật vật liệu trong kho</Typography></Stack>
      <Typography variant="body2" color="text.secondary" mb={3}>Chọn nhóm nhựa, dòng nhựa và màu. Từng dòng có tồn kho riêng; giá bán và profile in được cấu hình theo đúng mã dòng nhựa.</Typography>
      {printingCatalog.isError && <Alert severity="warning" sx={{ mb: 2 }} action={<Button onClick={() => void printingCatalog.refetch()}>Thử lại</Button>}>Không tải được danh mục dùng chung. Đang hiển thị các mã mẫu và vật liệu có sẵn trong kho.</Alert>}
      <Box component="form" onSubmit={e => { e.preventDefault(); save.mutate() }}><Grid container spacing={2.5}>
        <Grid size={{ xs: 12 }}><TextField select fullWidth label="Nhóm nhựa" value={family} onChange={e => {
          const options = MATERIALS.filter(item => materialFamily(item.code, materials) === e.target.value)
          setFamilySelection(e.target.value)
          setMaterial(options.find(item => item.code === e.target.value)?.code ?? options[0]?.code ?? e.target.value)
          setMaterialInput(null)
          setColorInput(null)
        }}>{families.map(code => <MenuItem key={code} value={code}>{code}</MenuItem>)}</TextField></Grid>
        <Grid size={{ xs: 12, md: 6 }}><Autocomplete freeSolo options={variants.map(x => x.code)} value={materialCode || null} inputValue={materialInput ?? materialInputLabel(materialCode)}
          onChange={(_, value) => { const code = value?.trim().toUpperCase() ?? ''; setMaterial(code); setMaterialInput(null); setColorInput(null); if (code) setFamilySelection(materialFamily(code, materials)) }}
          onInputChange={(_, value, reason) => {
            if (reason === 'clear') { setFamilySelection(family); setMaterial(''); setMaterialInput(''); return }
            if (reason === 'input') { setFamilySelection(family); setMaterialInput(value); setMaterial(value.trim().toUpperCase()) }
          }}
          getOptionLabel={code => `${code} — ${MATERIALS.find(x => x.code === code)?.name ?? code}`}
          renderOption={(props, code) => { const item = MATERIALS.find(x => x.code === code); return <Box component="li" {...props} key={code}><Stack><Typography fontWeight={700}>{item?.name ?? code} <Typography component="span" variant="caption" color="text.secondary">({code})</Typography></Typography><Typography variant="caption" color="text.secondary">{item?.note}</Typography></Stack></Box> }}
          renderInput={params => <TextField {...params} required label="Dòng nhựa / mã vật liệu" placeholder="PLA-SILK, PETG-CF…" inputProps={{ ...params.inputProps, maxLength: 32 }} InputProps={{ ...params.InputProps, startAdornment: <><InputAdornment position="start"><CategoryOutlined fontSize="small" /></InputAdornment>{params.InputProps.startAdornment}</> }} />} /></Grid>
        <Grid size={{ xs: 12, md: 6 }}><Autocomplete freeSolo={!restrictedColors} options={selectableColors.map(x => x.code)} value={effectiveColorCode || null} inputValue={colorInput ?? colorInputLabel(effectiveColorCode)}
          onChange={(_, value) => { const code = value ?? ''; setColor(code); setColorInput(null) }}
          onInputChange={(_, value, reason) => {
            if (reason === 'clear') { setColor(''); setColorInput(''); return }
            if (reason === 'input') { setColorInput(value); if (!restrictedColors) setColor(value.trim().toUpperCase()) }
          }}
          getOptionLabel={code => colorInputLabel(code)}
          renderOption={(props, code) => <Box component="li" {...props} key={code} sx={{ gap: 1.5 }}><ColorDot colors={COLORS} code={code} /><Typography fontWeight={700}>{colorInputLabel(code)}</Typography></Box>}
          renderInput={params => <TextField {...params} required label="Màu sắc" placeholder="Tìm màu" InputProps={{ ...params.InputProps, startAdornment: <><InputAdornment position="start"><ColorDot colors={COLORS} code={effectiveColorCode} size={20} /></InputAdornment>{params.InputProps.startAdornment}</> }} />} /></Grid>
        <Grid size={{ xs: 12 }}><Typography variant="caption" color="text.secondary" display="block" mb={1}>Chọn nhanh màu phổ biến</Typography><Stack direction="row" gap={1} flexWrap="wrap">{selectableColors.map(color => <Chip key={color.code} clickable onClick={() => { setColor(color.code); setColorInput(colorInputLabel(color.code)) }} icon={<ColorDot colors={COLORS} code={color.code} size={18} />} label={colorInputLabel(color.code)} sx={{ border: 0, bgcolor: effectiveColorCode === color.code ? 'action.selected' : 'transparent', '&:hover': { bgcolor: 'action.hover' }, '& .MuiChip-icon': { ml: 1 } }} />)}</Stack></Grid>
        <Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth required label="Khối lượng nhập thêm" type="number" value={quantityGrams} onChange={e => setQuantity(Number(e.target.value))} inputProps={{ min: 0, step: .01 }} InputProps={{ endAdornment: <InputAdornment position="end">gram</InputAdornment> }} helperText="Số gram này sẽ được cộng vào lượng đang có" /></Grid>
        <Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth required label="Ngưỡng cảnh báo" type="number" value={reorderPointGrams} onChange={e => setReorder(Number(e.target.value))} inputProps={{ min: 0, step: .01 }} InputProps={{ endAdornment: <InputAdornment position="end">gram</InputAdornment> }} helperText="Cảnh báo khi tồn kho bằng hoặc thấp hơn mức này" /></Grid>
        <Grid size={{ xs: 12 }}><Stack direction="row" justifyContent="flex-end"><Button type="submit" size="large" variant="contained" startIcon={<SaveRounded />} disabled={save.isPending || !materialCode.trim() || !effectiveColorCode.trim() || quantityGrams <= 0 || reorderPointGrams < 0} sx={{ px: 3, minWidth: 190 }}>{save.isPending ? 'Đang lưu...' : 'Cộng vào kho'}</Button></Stack></Grid>
      </Grid></Box>
    </CardContent></Card>

    <Box><Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5}><Typography variant="h6" fontWeight={800}>Danh sách tồn kho</Typography><Chip size="small" label={hasActiveFilters ? `${filteredInventory.length}/${inventory.data?.length ?? 0} kết quả` : `${inventory.data?.length ?? 0} loại vật liệu`} /></Stack>
      <Card variant="outlined" sx={{ borderRadius: 3, mb: 2 }}><CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}><Grid container spacing={1.5}>
        <Grid size={{ xs: 12, md: 3 }}><TextField fullWidth size="small" label="Tìm trong kho" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} placeholder="Tên, mã vật liệu hoặc màu" InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded fontSize="small" /></InputAdornment> }} /></Grid>
        <Grid size={{ xs: 12, sm: 4, md: 2 }}><TextField select fullWidth size="small" label="Lọc nhóm nhựa" value={familyFilter} onChange={e => { setFamilyFilter(e.target.value); setMaterialFilter('ALL'); setPage(0) }}><MenuItem value="ALL">Tất cả nhóm nhựa</MenuItem>{families.map(code => <MenuItem key={code} value={code}>{code}</MenuItem>)}</TextField></Grid>
        <Grid size={{ xs: 12, sm: 4, md: 2 }}><FormControl fullWidth size="small"><InputLabel id="material-filter-label">Dòng nhựa</InputLabel><Select labelId="material-filter-label" label="Dòng nhựa" value={materialFilter} onChange={event => { setMaterialFilter(event.target.value); setPage(0) }}><MenuItem value="ALL">Tất cả vật liệu</MenuItem>{materialFilters.map(code => <MenuItem key={code} value={code}>{materialName(code)}</MenuItem>)}</Select></FormControl></Grid>
        <Grid size={{ xs: 12, sm: 4, md: 2 }}><FormControl fullWidth size="small"><InputLabel id="color-filter-label">Màu sắc</InputLabel><Select labelId="color-filter-label" label="Màu sắc" value={colorFilter} onChange={event => { setColorFilter(event.target.value); setPage(0) }}><MenuItem value="ALL">Tất cả màu</MenuItem>{colorFilters.map(code => <MenuItem key={code} value={code}><Stack direction="row" spacing={1} alignItems="center"><ColorDot colors={COLORS} code={code} size={16} /><span>{colorInfo(code)?.label ?? code}</span></Stack></MenuItem>)}</Select></FormControl></Grid>
        <Grid size={{ xs: 12, sm: 4, md: 3 }}><FormControl fullWidth size="small"><InputLabel id="stock-filter-label">Trạng thái</InputLabel><Select labelId="stock-filter-label" label="Trạng thái" value={stockFilter} onChange={event => { setStockFilter(event.target.value as 'ALL' | 'LOW' | 'AVAILABLE'); setPage(0) }}><MenuItem value="ALL">Tất cả trạng thái</MenuItem><MenuItem value="LOW">Sắp hết</MenuItem><MenuItem value="AVAILABLE">Còn đủ</MenuItem></Select></FormControl></Grid>
        {hasActiveFilters && <Grid size={{ xs: 12 }}><Stack direction="row" justifyContent="flex-end"><Button size="small" onClick={() => { setSearch(''); setMaterialFilter('ALL'); setFamilyFilter('ALL'); setColorFilter('ALL'); setStockFilter('ALL'); setPage(0) }}>Xóa bộ lọc</Button></Stack></Grid>}
      </Grid></CardContent></Card>
      {inventory.isLoading && <LinearProgress sx={{ borderRadius: 2 }} />}
      {!inventory.isLoading && !(inventory.data?.length) && <Card variant="outlined" sx={{ borderRadius: 3, py: 6, textAlign: 'center' }}><Inventory2Outlined sx={{ fontSize: 44, color: 'text.disabled' }} /><Typography fontWeight={700} mt={1}>Kho chưa có vật liệu</Typography><Typography variant="body2" color="text.secondary">Hãy thêm loại vật liệu đầu tiên ở biểu mẫu phía trên.</Typography></Card>}
      {!inventory.isLoading && Boolean(inventory.data?.length) && filteredInventory.length === 0 && <Card variant="outlined" sx={{ borderRadius: 3, py: 5, textAlign: 'center' }}><SearchRounded sx={{ fontSize: 40, color: 'text.disabled' }} /><Typography fontWeight={700} mt={1}>Không tìm thấy vật liệu phù hợp</Typography><Typography variant="body2" color="text.secondary">Thử đổi từ khóa hoặc xóa bớt bộ lọc.</Typography></Card>}
      <Stack spacing={1.5}>{paginatedInventory.map(item => { const ratio = item.reorderPointGrams > 0 ? Math.min(100, item.availableGrams / item.reorderPointGrams * 100) : 100; return <Card key={item.id} variant="outlined" sx={{ borderRadius: 3, borderColor: item.isLowStock ? 'warning.light' : 'divider' }}><CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}><Stack direction="row" spacing={1.5} alignItems="center"><Avatar sx={{ bgcolor: '#F1EFFE' }}><ColorDot colors={COLORS} code={item.colorCode} /></Avatar><Box><Stack direction="row" gap={1} alignItems="center" flexWrap="wrap"><Typography fontWeight={800}>{materialName(item.materialCode)}</Typography><Chip size="small" label={colorInfo(item.colorCode)?.label ?? item.colorCode} />{item.isLowStock && <Chip size="small" color="warning" icon={<WarningAmberRounded />} label="Sắp hết" />}</Stack><Typography variant="caption" color="text.secondary">{materialFamily(item.materialCode, materials)} · {item.materialCode} · {item.colorCode}</Typography></Box></Stack><Stack direction="row" spacing={2} alignItems="center"><Box textAlign="right"><Typography variant="caption" color="text.secondary">Có thể gán</Typography><Typography fontWeight={800}>{fmt(item.assignableGrams)} g</Typography></Box><Box textAlign="right"><Typography variant="caption" color="text.secondary">Đang giữ</Typography><Typography fontWeight={700}>{fmt(item.reservedGrams)} g</Typography></Box><Tooltip title={item.reservedGrams > 0 ? 'Không thể xóa khi vật liệu đang được giữ cho đơn in' : 'Xóa vật liệu khỏi kho'}><span><IconButton aria-label={`Xóa ${materialName(item.materialCode)} màu ${colorInfo(item.colorCode)?.label ?? item.colorCode}`} color="error" disabled={item.reservedGrams > 0 || deleteStock.isPending} onClick={() => { deleteStock.reset(); setDeleteTarget(item) }}><DeleteOutlineRounded /></IconButton></span></Tooltip></Stack></Stack>
        <Divider sx={{ my: 2 }} /><Stack direction="row" justifyContent="space-between" mb={.75}><Typography variant="body2">Tồn thực tế: <b>{fmt(item.availableGrams)} g</b></Typography><Typography variant="body2" color="text.secondary">Ngưỡng: {fmt(item.reorderPointGrams)} g</Typography></Stack><LinearProgress variant="determinate" value={ratio} color={item.isLowStock ? 'warning' : 'primary'} sx={{ height: 7, borderRadius: 4, bgcolor: '#EEEAF8' }} />
      </CardContent></Card> })}</Stack>
      {filteredInventory.length > 0 && <TablePagination component="div" count={filteredInventory.length} page={currentPage} onPageChange={(_, nextPage) => setPage(nextPage)} rowsPerPage={rowsPerPage} onRowsPerPageChange={event => { setRowsPerPage(Number(event.target.value)); setPage(0) }} rowsPerPageOptions={[5, 10, 20]} labelRowsPerPage="Số mục mỗi trang" labelDisplayedRows={({ from, to, count }) => `${from}–${to} trong ${count}`} />}
    </Box>
    <Dialog open={Boolean(deleteTarget)} onClose={() => !deleteStock.isPending && setDeleteTarget(null)} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>Xóa vật liệu khỏi kho?</DialogTitle>
      <DialogContent><DialogContentText>{deleteTarget && <>Bạn sắp xóa <b>{materialName(deleteTarget.materialCode)} · {colorInfo(deleteTarget.colorCode)?.label ?? deleteTarget.colorCode}</b> khỏi danh sách tồn kho. Hành động này không thể hoàn tác.</>}</DialogContentText></DialogContent>
      <DialogActions><Button disabled={deleteStock.isPending} onClick={() => setDeleteTarget(null)}>Hủy</Button><Button color="error" variant="contained" disabled={!deleteTarget || deleteStock.isPending} onClick={() => deleteTarget && deleteStock.mutate(deleteTarget.id)}>{deleteStock.isPending ? 'Đang xóa...' : 'Xóa khỏi kho'}</Button></DialogActions>
    </Dialog>
  </Stack></Box></Box>
}
