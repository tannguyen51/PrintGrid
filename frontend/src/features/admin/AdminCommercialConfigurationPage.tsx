import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Paper, Stack, TextField, Typography } from '@mui/material'
import { AddRounded, CheckCircleRounded, ScheduleRounded } from '@mui/icons-material'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { type CommercialConfiguration, type CommercialParameters, useActivateCommercialConfiguration, useCommercialConfigurations, useCreateCommercialConfiguration } from './useAdminConfiguration'
import { ClientPaginationBar } from '../../shared/components/ClientPaginationBar'
import { DEFAULT_COMMERCIAL_PARAMETERS as defaults } from './commercialDefaults'

export default function AdminCommercialConfigurationPage() {
  const query = useCommercialConfigurations(); const create = useCreateCommercialConfiguration(); const activate = useActivateCommercialConfiguration()
  const [open, setOpen] = useState(false); const [name, setName] = useState(''); const [summary, setSummary] = useState('')
  const active = query.data?.find(x => x.status === 'Active')
  const [params, setParams] = useState<CommercialParameters>(defaults)
  const [error, setError] = useState('')
  const [referenceProfiles, setReferenceProfiles] = useState('{}')
  const [activateDialog, setActivateDialog] = useState<{ open: boolean; id: string; item: CommercialConfiguration } | null>(null)
  const [scheduledLocal, setScheduledLocal] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(10)
  const configurationRows = query.data ?? []
  const visibleConfigurations = configurationRows.slice(page * pageSize, page * pageSize + pageSize)
  const startCreate = () => {
    if (!query.data) {
      setError('Chưa tải xong cấu hình thương mại. Vui lòng thử lại.'); return
    }
    const next: CommercialParameters = structuredClone(active?.parameters ?? defaults)
    setName(''); setSummary(''); setParams(next);
    setReferenceProfiles(JSON.stringify(next.referenceProfileIds ?? {}, null, 2)); setError(''); setOpen(true)
  }
  const number = (key: keyof CommercialParameters, value: string) => setParams(p => ({ ...p, [key]: Number(value) }))
  const save = async () => { try {
    let references: Record<string, string>
    try { references = JSON.parse(referenceProfiles) } catch { setError('Danh sách profile tham chiếu phải là JSON hợp lệ.'); return }
    if (!references || Array.isArray(references) || typeof references !== 'object' || Object.entries(references).some(([key, value]) =>
      !/^[A-Z0-9_-]+:0\.[0-9]{1,3}$/.test(key) || typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value))) {
      setError('Profile tham chiếu dùng khóa VẬT_LIỆU:CHIỀU_CAO_LỚP và ID profile hợp lệ.'); return
    }
    await create.mutateAsync({ name, changeSummary: summary, parameters: { ...params, referenceProfileIds: references } }); setOpen(false)
  } catch (e) { setError(getApiErrorMessage(e, 'Không thể tạo phiên bản.')) } }
  const doActivate = async () => {
    if (!activateDialog) return
    setError('')
    try {
      const scheduled = scheduledLocal ? new Date(scheduledLocal).toISOString() : undefined
      await activate.mutateAsync({ id: activateDialog.id, scheduledActivationAtUtc: scheduled })
      setActivateDialog(null)
      setScheduledLocal('')
    } catch (e) { setError(getApiErrorMessage(e, 'Không thể kích hoạt phiên bản.')) }
  }

  const formatUtc = (s?: string) => (s ? new Date(s).toLocaleString('vi-VN') : undefined)

  return <Box className="admin-page">
    <Box className="admin-page-body">
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} mb={3}>
      <Stack direction="row" spacing={1.5} alignItems="center"><Box><Typography variant="h1">Cấu hình thương mại</Typography><Typography color="text.secondary">Quản lý phiên bản thông số tính giá. Đơn giá vật liệu được cập nhật tại trang Vật liệu &amp; giá.</Typography></Box></Stack>
      <Button variant="contained" startIcon={<AddRounded />} onClick={startCreate} disabled={query.isPending || query.isError}>Tạo phiên bản</Button>
    </Stack>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {query.isError && <Alert severity="error" sx={{ mb: 2 }} action={<Button onClick={() => { void query.refetch() }}>Thử lại</Button>}>Không tải được cấu hình thương mại.</Alert>}
    <Alert severity="info" sx={{ mb: 2 }} action={<Button component={Link} to="/admin/materials">Vật liệu &amp; giá</Button>}>Giá vật liệu được lưu và có hiệu lực riêng tại trang Vật liệu &amp; giá. Các phiên bản ở đây quản lý phí giờ máy, phí Hub và các hệ số thương mại.</Alert>
    {!query.isLoading && !query.isError && !query.data?.length && <Paper variant="outlined" sx={{ p: 5, textAlign: 'center' }}><Typography fontWeight={650}>Chưa có phiên bản cấu hình</Typography><Typography color="text.secondary" sx={{ mt: 1 }}>Chọn “Tạo phiên bản” để thiết lập cấu hình thương mại đầu tiên.</Typography></Paper>}
    {query.isLoading ? <CircularProgress /> : <Stack spacing={2}>{visibleConfigurations.map(item => <Paper key={item.id} variant="outlined" sx={{ p: 2.5, borderRadius: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" gap={2}>
        <Box><Stack direction="row" spacing={1} alignItems="center"><Typography variant="h6" fontWeight={750}>v{item.versionNumber} · {item.name}</Typography><Chip size="small" color={item.status === 'Active' ? 'success' : item.status === 'Draft' ? 'warning' : 'default'} label={item.status === 'Active' ? 'Đang hoạt động' : item.status === 'Draft' ? 'Bản nháp' : 'Đã lưu trữ'} /></Stack><Typography color="text.secondary" mt={0.5}>{item.changeSummary}</Typography>
          <Typography variant="caption" color="text.secondary" component="div">Tạo lúc {formatUtc(item.createdAtUtc)}</Typography>
          {item.activatedAtUtc && <Typography variant="caption" color="text.secondary" component="div">Kích hoạt lúc {formatUtc(item.activatedAtUtc)}</Typography>}
          {item.scheduledActivationAtUtc && <Typography variant="caption" color="warning.main" component="div">Hẹn kích hoạt {formatUtc(item.scheduledActivationAtUtc)}</Typography>}
        </Box>
        {item.status === 'Draft' && <Button variant="outlined" startIcon={<ScheduleRounded />} disabled={activate.isPending} onClick={() => setActivateDialog({ open: true, id: item.id, item })}>Kích hoạt / Hẹn giờ</Button>}
      </Stack>
      <Grid container spacing={2} mt={1}>{[['Giá giờ máy', item.parameters.pricePerPrintHour], ['Phí xử lý hub', item.parameters.hubHandlingFee], ['Biên nền tảng', `${item.parameters.platformMarginPercent}%`], ['Hiệu lực báo giá', `${item.parameters.quoteValidityHours} giờ`], ['Kích thước lô tối đa', item.parameters.maxBatchSize], ['Ngưỡng rủi ro SLA', `${item.parameters.slaRiskThresholdHours} giờ`]].map(([label, value]) => <Grid key={String(label)} size={{ xs: 6, md: 2 }}><Typography variant="caption" color="text.secondary">{label}</Typography><Typography fontWeight={700}>{typeof value === 'number' ? value.toLocaleString('vi-VN') : value}</Typography></Grid>)}</Grid>
    </Paper>)}</Stack>}
    {!query.isLoading && configurationRows.length > 0 && <ClientPaginationBar count={configurationRows.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(0) }} />}

    <Dialog open={open} onClose={() => setOpen(false)} maxWidth="md" fullWidth><DialogTitle>Tạo phiên bản cấu hình mới</DialogTitle><DialogContent><Stack spacing={2} mt={1}>
      {error && <Alert severity="error">{error}</Alert>}<TextField label="Tên phiên bản" value={name} onChange={e => setName(e.target.value)} required /><TextField label="Mô tả thay đổi" value={summary} onChange={e => setSummary(e.target.value)} multiline minRows={2} required />
      <Typography fontWeight={750}>Thông số giá</Typography><Grid container spacing={2}><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Giá mỗi giờ máy" value={params.pricePerPrintHour} onChange={e => number('pricePerPrintHour', e.target.value)} /></Grid><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Phí xử lý hub" value={params.hubHandlingFee} onChange={e => number('hubHandlingFee', e.target.value)} /></Grid><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Biên nền tảng (%)" value={params.platformMarginPercent} onChange={e => number('platformMarginPercent', e.target.value)} /></Grid><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Phụ phí ưu tiên (%)" value={params.prioritySurchargePercent} onChange={e => number('prioritySurchargePercent', e.target.value)} /></Grid><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Ngưỡng tự duyệt" value={params.autoLaneThreshold} onChange={e => number('autoLaneThreshold', e.target.value)} /></Grid><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Hiệu lực báo giá (giờ)" value={params.quoteValidityHours} onChange={e => number('quoteValidityHours', e.target.value)} /></Grid></Grid>
      <Typography fontWeight={750}>Báo giá theo slicer</Typography>
      <Typography variant="body2" color="text.secondary">Chi phí sản xuất = vật liệu có hao hụt + giờ máy đã hiệu chỉnh + chuẩn bị bàn. Dự phòng lỗi = chi phí sản xuất × tỷ lệ lỗi × tỷ lệ hoàn thành khi lỗi / (1 − tỷ lệ lỗi). Cộng đánh bóng và phí Hub mỗi sản phẩm, sau đó nhân hệ số chỉ định model nếu có và làm tròn. Đơn giá bán dùng chung cho mạng lưới.</Typography>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 6 }}><TextField fullWidth type="number" label="Tỷ lệ lỗi (%)" value={(params.failureRate ?? 0) * 100} inputProps={{ min: 0, max: 99, step: 0.1 }} onChange={e => setParams(p => ({ ...p, failureRate: Number(e.target.value) / 100 }))} /></Grid>
        <Grid size={{ xs: 12, md: 6 }}><TextField fullWidth type="number" label="Đánh bóng (đồng/sản phẩm)" value={params.polishingPerUnit ?? 0} inputProps={{ min: 0 }} onChange={e => number('polishingPerUnit', e.target.value)} /></Grid>
        {([
          ['materialWasteRate', 'Tỷ lệ hao hụt (0–1)', 0.03, 0, 0.01],
          ['setupFeePerPlate', 'Chuẩn bị (đồng/bàn)', 20000, 0, 1000],
          ['failureCompletionRatio', 'Tỷ lệ hoàn thành khi lỗi (0–1)', 0.5, 0, 0.01],
          ['pinSurchargeCoefficient', 'Hệ số chỉ định model', 1.15, 1, 0.01],
          ['priceRoundingIncrement', 'Bước làm tròn (đồng)', 1000, 1, 1],
          ['minPinMachines', 'Số máy tối thiểu để chỉ định', 3, 3, 1],
          ['minPinLabs', 'Số lab tối thiểu để chỉ định', 2, 2, 1],
        ] as const).map(([key, label, fallback, min, step]) => <Grid key={key} size={{ xs: 12, md: 6 }}>
          <TextField fullWidth type="number" label={label} value={params[key] ?? fallback}
            inputProps={{ min, step }} onChange={e => number(key, e.target.value)} />
        </Grid>)}
      </Grid>
      <TextField label="Profile tham chiếu theo vật liệu / chất lượng (JSON)" multiline minRows={3}
        value={referenceProfiles} onChange={e => setReferenceProfiles(e.target.value)}
        helperText={'Ví dụ {"PLA-SILK:0.2":"ID profile"}. Mỗi dòng nhựa dùng profile đã duyệt riêng; profile được lưu cùng báo giá.'} />
      <Typography fontWeight={750}>Giới hạn vận hành</Typography><Grid container spacing={2}><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Kích thước lô tối đa" value={params.maxBatchSize} onChange={e => number('maxBatchSize', e.target.value)} /></Grid><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Ngân sách lập lịch (giây)" value={params.schedulingTimeBudgetSeconds} onChange={e => number('schedulingTimeBudgetSeconds', e.target.value)} /></Grid><Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Ngưỡng rủi ro SLA (giờ)" value={params.slaRiskThresholdHours} onChange={e => number('slaRiskThresholdHours', e.target.value)} /></Grid></Grid>
      <Typography fontWeight={750}>Trọng số gán việc</Typography>
      <Grid container spacing={2}>
        {Object.entries(params.assignmentWeights).map(([key, value]) => <Grid key={key} size={{ xs: 6, md: 4 }}><TextField fullWidth type="number" label={key} value={value} onChange={e => setParams(p => ({ ...p, assignmentWeights: { ...p.assignmentWeights, [key]: Number(e.target.value) } }))} /></Grid>)}
      </Grid>
      <Typography fontWeight={750}>Điểm lab mới (tạm thời)</Typography>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Điểm nền" value={params.labProvisionalBaseScore} onChange={e => number('labProvisionalBaseScore', e.target.value)} inputProps={{ min: 0, max: 1, step: 0.05 }} /></Grid>
        <Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Trọng số làm mượn (k)" value={params.labProvisionalWeightK} onChange={e => number('labProvisionalWeightK', e.target.value)} /></Grid>
        <Grid size={{ xs: 12, md: 4 }}><TextField fullWidth type="number" label="Ngưỡng chuyển chính thức" value={params.labProvisionalThreshold} onChange={e => number('labProvisionalThreshold', e.target.value)} /></Grid>
      </Grid>
    </Stack></DialogContent><DialogActions><Button onClick={() => setOpen(false)}>Hủy</Button><Button variant="contained" disabled={!name.trim() || !summary.trim() || create.isPending} onClick={save}>Lưu bản nháp</Button></DialogActions></Dialog>

    <Dialog open={activateDialog?.open ?? false} onClose={() => setActivateDialog(null)} fullWidth maxWidth="sm">
      <DialogTitle>Kích hoạt phiên bản v{activateDialog?.item.versionNumber} · {activateDialog?.item.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={1}>
          <Alert severity="info">Để trống để kích hoạt ngay. Chọn ngày giờ tương lai để hẹn kích hoạt tự động.</Alert>
          <TextField type="datetime-local" label="Thời điểm kích hoạt (giờ local)" fullWidth value={scheduledLocal} onChange={e => setScheduledLocal(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setActivateDialog(null)}>Hủy</Button>
        <Button variant="contained" startIcon={<CheckCircleRounded />} disabled={activate.isPending} onClick={doActivate}>{activate.isPending ? 'Đang lưu…' : 'Xác nhận'}</Button>
      </DialogActions>
    </Dialog>
    </Box>
  </Box>
}
