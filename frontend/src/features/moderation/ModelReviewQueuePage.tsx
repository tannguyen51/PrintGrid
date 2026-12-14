import { useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Paper, Snackbar, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TablePagination, TextField, ToggleButton, ToggleButtonGroup, Typography, Drawer, Divider, IconButton, InputAdornment,
} from '@mui/material'
import { CheckCircleRounded, CancelRounded, OpenInNewRounded, ThreeDRotationRounded, CloseRounded, SearchRounded, ArrowForwardRounded, RefreshRounded } from '@mui/icons-material'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { openModelFile, useApproveModel, useModelReviews, useRejectModel, type ModelReview } from './useModelReviews'
import { useModelFileUrl } from '../models/useModelFile'
import { ModelViewer } from '../../shared/components/ModelViewer'

const FILTERS: Array<'Pending' | 'Approved' | 'Rejected' | 'All'> = ['Pending', 'Approved', 'Rejected', 'All']
const PREVIEWABLE_FORMATS = ['GLB', 'GLTF', 'STL', 'OBJ', '3MF']

function ModelReviewPreview({ review }: { review: ModelReview }) {
  const format = (review.fileFormat ?? '').toUpperCase()
  const { url, failed } = useModelFileUrl(review.modelId, PREVIEWABLE_FORMATS.includes(format), '/model-reviews')

  return (
    <Box sx={{ height: '100%', bgcolor: '#F5F2FF', borderRadius: 2, overflow: 'hidden', position: 'relative' }}>
      {failed ? (
        <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }} spacing={2} px={4}>
          <ThreeDRotationRounded sx={{ fontSize: 48, color: 'text.disabled' }} />
          <Typography color="text.secondary" align="center">Không tải được file để xem trước.</Typography>
        </Stack>
      ) : !url ? (
        <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }} spacing={2}>
          <CircularProgress size={36} />
          <Typography color="text.secondary">Đang tải mô hình…</Typography>
        </Stack>
      ) : (
        <ModelViewer url={url} format={format} fit background="#F5F2FF" sx={{ bgcolor: '#F5F2FF' }} />
      )}
    </Box>
  )
}

function statusChip(status: string) {
  const color = status === 'Approved' ? 'success' : status === 'Rejected' ? 'error' : 'warning'
  const label = status === 'Approved' ? 'Đã duyệt' : status === 'Rejected' ? 'Bị từ chối' : 'Chờ duyệt'
  return <Chip size="small" color={color} label={label} sx={{ fontWeight: 600 }} />
}

export function ModelReviewQueuePage() {
  const [filter, setFilter] = useState<'Pending' | 'Approved' | 'Rejected' | 'All'>('Pending')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(10)
  const [selected, setSelected] = useState<ModelReview | null>(null)
  const [approveTarget, setApproveTarget] = useState<ModelReview | null>(null)
  const [rejectTarget, setRejectTarget] = useState<{ modelId: string; name: string } | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [snack, setSnack] = useState<{ open: boolean; msg: string; type: 'success' | 'error' }>({ open: false, msg: '', type: 'success' })
  const [preview3d, setPreview3d] = useState<string | null>(null)

  const reviews = useModelReviews('All')
  const filtered = (reviews.data ?? []).filter(m => (filter === 'All' || m.reviewStatus === filter)
    && [m.name, m.fileName, m.customerEmail].some(value => value.toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi'))))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  const safePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / rowsPerPage) - 1))
  const approve = useApproveModel()
  const reject = useRejectModel()

  const previewReview = reviews.data?.find(review => review.modelId === preview3d)

  async function act(action: () => Promise<void>) {
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(getApiErrorMessage(e, 'Không thực hiện được thao tác. Vui lòng thử lại.'))
    }
  }

  async function submitReject() {
    if (!rejectTarget || reason.trim().length === 0) return
    await act(async () => {
      await reject.mutateAsync({ modelId: rejectTarget.modelId, reason: reason.trim() })
      setSelected(null)
      setRejectTarget(null)
      setReason('')
      showSuccess('Đã từ chối model.')
    })
  }

  function showSuccess(msg: string) {
    setSnack({ open: true, msg, type: 'success' })
    setTimeout(() => setSnack(s => ({ ...s, open: false })), 4000)
  }

  return (
    <Box className="ops-page">
      <Stack spacing={3}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="overline" color="text.secondary" sx={{ letterSpacing: 1.4 }}>TIẾP NHẬN SẢN XUẤT</Typography>
          <Typography variant="h1" sx={{ mt: 0.5 }}>Duyệt model & yêu cầu</Typography>
          <Typography color="text.secondary">
            Kiểm tra mô hình và yêu cầu của khách hàng trước khi chuyển sang báo giá.
          </Typography>
        </Box>
        <Button variant="outlined" color="inherit" startIcon={<RefreshRounded />} disabled={reviews.isFetching} onClick={() => void reviews.refetch()} sx={{ alignSelf: 'center', flexShrink: 0 }}>Làm mới</Button>
        </Stack>
        <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden', bgcolor: 'background.paper' }}>
        <Box sx={{ px: 3, pt: 2, borderBottom: '1px solid', borderColor: 'divider', pb: 2 }}>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={filter}
          aria-label="Lọc trạng thái yêu cầu"
          sx={{ flexWrap: 'wrap', '& .MuiToggleButton-root': { px: 2, border: 0, borderRadius: '8px !important', textTransform: 'none', fontWeight: 600, mr: 0.5 }, '& .Mui-selected': { color: 'primary.main', bgcolor: 'action.selected' } }}
          onChange={(_, value) => { if (value) { setFilter(value); setPage(0) } }}
        >
          {FILTERS.map((f) => <ToggleButton key={f} value={f}>{f === 'All' ? 'Tất cả' : f === 'Pending' ? 'Chờ duyệt' : f === 'Approved' ? 'Đã duyệt' : 'Từ chối'}{reviews.data && <Box component="span" sx={{ ml: 1, px: 0.8, borderRadius: 1, bgcolor: 'action.hover', fontSize: 12 }}>{reviews.data.filter(m => f === 'All' || m.reviewStatus === f).length}</Box>}</ToggleButton>)}
        </ToggleButtonGroup>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2} sx={{ px: 3, py: 2.5 }}>
          <TextField size="small" placeholder="Tìm model, tên file hoặc khách hàng…" value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} sx={{ width: { xs: '100%', sm: 360 } }} slotProps={{ htmlInput: { 'aria-label': 'Tìm kiếm yêu cầu' }, input: { startAdornment: <InputAdornment position="start"><SearchRounded fontSize="small" /></InputAdornment> } }} />
          <Typography variant="body2" color="text.secondary" sx={{ alignSelf: 'center' }}>{filtered.length} yêu cầu</Typography>
        </Stack>
        {error && <Alert severity="error">{error}</Alert>}

        <Box>
          {reviews.isLoading ? (
            <Box sx={{ display: 'grid', placeItems: 'center', py: 8 }}><CircularProgress /></Box>
          ) : reviews.isError ? (
            <Alert severity="error" sx={{ m: 2 }}>{getApiErrorMessage(reviews.error, 'Không tải được hàng đợi.')}</Alert>
          ) : filtered.length === 0 ? (
            <Box sx={{ py: 8, textAlign: 'center' }}>
              <Typography fontWeight={600}>Không tìm thấy yêu cầu phù hợp</Typography>
              <Typography color="text.secondary" variant="body2" sx={{ mt: 1 }}>Thử đổi trạng thái hoặc từ khóa tìm kiếm.</Typography>
            </Box>
          ) : (
            <TableContainer>
              <Table sx={{ minWidth: 850, '& th': { bgcolor: '#F8FAFC', color: 'text.secondary', fontWeight: 600, py: 1.5 }, '& td': { py: 2.25 }, '& tbody tr:last-child td': { borderBottom: 0 } }} aria-label="Danh sách yêu cầu">
                <TableHead>
                  <TableRow>
                    <TableCell>Model</TableCell>
                    <TableCell>Khách hàng</TableCell>
                    <TableCell>File</TableCell>
                    <TableCell>Hình học</TableCell>
                    <TableCell>Trạng thái</TableCell>
                    <TableCell align="right">Thao tác</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filtered.slice(safePage * rowsPerPage, (safePage + 1) * rowsPerPage).map((m) => {
                    return (
                      <TableRow key={m.modelId} hover>
                        <TableCell>
                          <Stack direction="row" spacing={1} alignItems="center"><ThreeDRotationRounded color="primary" /><Typography fontWeight={600}>{m.name}</Typography></Stack>
                          <Typography variant="caption" color="text.secondary">
                            {new Date(m.createdAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
                          </Typography>
                        </TableCell>
                        <TableCell>{m.customerEmail || m.customerId.slice(0, 8)}</TableCell>
                        <TableCell>
                          <Typography variant="body2">{m.fileName}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {m.fileFormat} · {(m.sizeBytes / 1024 / 1024).toFixed(2)} MB
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{m.geometryStatus === 'Ready' ? 'Đã phân tích' : m.geometryStatus === 'Failed' ? 'Phân tích thất bại' : 'Đang phân tích'}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {m.isPrintable === false ? 'Không in được' : m.isPrintable === true ? 'Có thể in' : 'Chưa có kết luận'}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          {statusChip(m.reviewStatus)}
                          {m.reviewReason && (
                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                              {m.reviewReason}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <Button variant="outlined" size="small" endIcon={<ArrowForwardRounded />} sx={{ whiteSpace: 'nowrap' }} onClick={() => { setSelected(m); setError(null) }}>{m.reviewStatus === 'Pending' ? 'Xem xét' : 'Chi tiết'}</Button>

                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Box>
        {!reviews.isLoading && !reviews.isError && filtered.length > 0 && <TablePagination component="div" count={filtered.length} page={safePage} onPageChange={(_, next) => setPage(next)} rowsPerPage={rowsPerPage} onRowsPerPageChange={e => { setRowsPerPage(Number(e.target.value)); setPage(0) }} rowsPerPageOptions={[10, 20, 50]} labelRowsPerPage="Số dòng:" labelDisplayedRows={({ from, to, count }) => `${from}–${to} / ${count} yêu cầu`} sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}
        </Paper>
      </Stack>

      <Drawer anchor="right" open={Boolean(selected)} onClose={() => setSelected(null)} slotProps={{ paper: { sx: { width: { xs: '100%', md: 680 }, maxWidth: '100%' } } }}>
        {selected && <>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 3 }}>
            <Box><Typography variant="overline" color="text.secondary">CHI TIẾT YÊU CẦU</Typography><Typography variant="h5" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{selected.name}</Typography></Box>
            <IconButton aria-label="Đóng chi tiết" onClick={() => setSelected(null)}><CloseRounded /></IconButton>
          </Stack>
          <Divider />
          <Stack spacing={3} sx={{ p: 3, overflowY: 'auto', flex: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}
            <Stack direction="row" justifyContent="space-between" alignItems="center">{statusChip(selected.reviewStatus)}<Typography variant="caption" color="text.secondary">{new Date(selected.createdAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</Typography></Stack>
            <Box><Typography variant="body2" color="text.secondary">Khách hàng</Typography><Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{selected.customerEmail || selected.customerId}</Typography></Box>
            <Box>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography fontWeight={700}>Mô hình đính kèm</Typography>
                <Button size="small" startIcon={<OpenInNewRounded />} onClick={() => act(() => openModelFile(selected.modelId))}>Mở file</Button>
              </Stack>
              {PREVIEWABLE_FORMATS.includes(selected.fileFormat.toUpperCase()) && <Box sx={{ height: 300 }}><ModelReviewPreview key={selected.modelId} review={selected} /></Box>}
              <Stack direction="row" justifyContent="space-between" gap={2} sx={{ mt: 1.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{selected.fileName} · {(selected.sizeBytes / 1024 / 1024).toFixed(2)} MB</Typography>
                <Button size="small" disabled={!PREVIEWABLE_FORMATS.includes(selected.fileFormat.toUpperCase())} onClick={() => setPreview3d(selected.modelId)}>Phóng to 3D</Button>
              </Stack>
            </Box>
            <Box>
              <Typography fontWeight={700} sx={{ mb: 1 }}>Phiếu yêu cầu của khách hàng</Typography>
              {selected.description?.trim() ? <Box component="dl" sx={{ m: 0 }}>
                {selected.description.split('\n').filter(line => line.trim()).map((line, index) => {
                  const colon = line.indexOf(':')
                  return <Box key={index} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '170px 1fr' }, gap: 1, py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                    {colon > 0 && <Typography component="dt" variant="body2" color="text.secondary">{line.slice(0, colon)}</Typography>}
                    <Typography component="dd" variant="body2" sx={{ m: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', gridColumn: colon > 0 ? undefined : '1 / -1' }}>{colon > 0 ? line.slice(colon + 1).trim() : line}</Typography>
                  </Box>
                })}
              </Box> : <Alert severity="info">Model này chưa có phiếu yêu cầu.</Alert>}
            </Box>
            {selected.reviewReason && <Alert severity={selected.reviewStatus === 'Rejected' ? 'error' : 'info'} sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>Phản hồi của Ops: {selected.reviewReason}</Alert>}
          </Stack>
          <Divider />
          <Stack direction="row" justifyContent="flex-end" spacing={1.5} sx={{ p: 2.5 }}>
            {selected.reviewStatus === 'Pending' ? <>
              <Button variant="outlined" color="error" disabled={approve.isPending || reject.isPending} onClick={() => { setRejectTarget({ modelId: selected.modelId, name: selected.name }); setReason(''); setError(null) }} startIcon={<CancelRounded />}>Từ chối</Button>
              <Button variant="contained" disabled={approve.isPending || reject.isPending} onClick={() => { setApproveTarget(selected); setError(null) }} startIcon={<CheckCircleRounded />}>Duyệt yêu cầu</Button>
            </> : <Button variant="outlined" onClick={() => setSelected(null)}>Đóng</Button>}
          </Stack>
        </>}
      </Drawer>

      <Dialog open={Boolean(approveTarget)} onClose={() => { if (!approve.isPending) setApproveTarget(null) }} fullWidth maxWidth="sm">
        <DialogTitle>Xác nhận duyệt yêu cầu</DialogTitle>
        <DialogContent><Stack spacing={2} sx={{ pt: 1 }}>
          <Typography color="text.secondary">Bạn xác nhận đã kiểm tra model “{approveTarget?.name}” và phiếu yêu cầu? Khách hàng có thể tiếp tục báo giá sau khi được duyệt.</Typography>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack></DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button disabled={approve.isPending} onClick={() => setApproveTarget(null)}>Quay lại</Button>
          <Button variant="contained" disabled={approve.isPending} onClick={() => act(async () => {
            if (!approveTarget) return
            await approve.mutateAsync({ modelId: approveTarget.modelId })
            setApproveTarget(null); setSelected(null); showSuccess('Đã duyệt model và phiếu yêu cầu.')
          })}>{approve.isPending ? 'Đang duyệt…' : 'Xác nhận duyệt'}</Button>
        </DialogActions>
      </Dialog>

      {/* ── Reject dialog ── */}
      <Dialog open={rejectTarget !== null} onClose={() => { if (!reject.isPending) setRejectTarget(null) }} fullWidth maxWidth="sm">
        <DialogTitle>Từ chối yêu cầu</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Nêu rõ lý do từ chối để khách hàng chỉnh sửa và gửi lại yêu cầu.
          </Typography>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <TextField
            autoFocus fullWidth multiline minRows={3} required disabled={reject.isPending} label="Lý do từ chối"
            value={reason} onChange={(e) => setReason(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button disabled={reject.isPending} onClick={() => setRejectTarget(null)}>Quay lại</Button>
          <Button color="error" variant="contained" disabled={reason.trim().length === 0 || reject.isPending}
            onClick={submitReject}>
            Từ chối
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── Inline 3D Preview dialog ── */}
      <Dialog
        open={preview3d !== null}
        onClose={() => setPreview3d(null)}
        fullWidth
        maxWidth="lg"
        fullScreen
      >
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="h6">Xem trước 3D</Typography>
          <Button onClick={() => setPreview3d(null)}>Đóng</Button>
        </DialogTitle>
        <DialogContent sx={{ flex: 1, minHeight: 0, p: 2 }}>
          {previewReview ? <ModelReviewPreview key={previewReview.modelId} review={previewReview} />
            : preview3d && <Typography color="text.secondary">Đang tải thông tin mô hình…</Typography>}
        </DialogContent>
      </Dialog>

      {/* ── Toast notification ── */}
      <Snackbar
        open={snack.open}
        autoHideDuration={4000}
        onClose={() => setSnack(s => ({ ...s, open: false }))}
      >
        <Alert severity={snack.type} onClose={() => setSnack(s => ({ ...s, open: false }))}>
          {snack.msg}
        </Alert>
      </Snackbar>
    </Box>
  )
}
