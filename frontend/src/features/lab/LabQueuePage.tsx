import { useState, useEffect, useRef } from 'react'
import { colorGroupNumber } from '../../shared/threeMf/colorGroups'
import { useNavigate } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import {
  AccessTimeRounded,
  CheckRounded,
  CloseRounded,
  DownloadRounded,
  FactoryRounded,
  PlayArrowRounded,
  LibraryBooksRounded,
  LocalShippingRounded,
  ReportProblemRounded,
} from '@mui/icons-material'
import { useAuth } from '../../app/AuthContext'
import type { Job } from '../jobs/jobTypes'
import { JOB_LABELS } from '../jobs/jobTypes'
import { useJobs, useAcceptJob, useDeclineJob, useStartJob, useCompleteJob, useReportJobFailure, downloadJobFile } from '../jobs/useJobs'
import { useMyLab } from '../ops/useLabs'
import { PageBackButton } from '../../shared/components/PageBackButton'

const fmtDate = (d: string | null | undefined) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('vi-VN') : '—')
const fmtTime = (d: string | null | undefined) => (d ? new Date(d).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '—')

const PREDEFINED_REASONS = [
  'Hết vật liệu trong kho',
  'Máy đang bảo trì / gặp sự cố',
  'Quá tải công suất lab',
  'Không khả thi kỹ thuật / file lỗi',
  'Khác',
]

/** Mid-print fault reasons — the job closes as Failed and an urgent reprint is created. */
const FAILURE_REASONS = [
  'Máy in gặp sự cố / hỏng giữa chừng',
  'Sản phẩm in lỗi: cong vênh, tách lớp, thiếu chi tiết',
  'Hết vật liệu trong lúc in',
  'Khác',
]

function ProofPhotoPreview({ file, index }: { file: File; index: number }) {
  const imageRef = useRef<HTMLImageElement>(null)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    if (imageRef.current) imageRef.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])

  return (
    <Box sx={{ minWidth: 0 }}>
      <Box
        component="img"
        ref={imageRef}
        alt={`Ảnh bằng chứng QC ${index + 1}: ${file.name}`}
        sx={{ width: '100%', height: 140, objectFit: 'contain', display: 'block', borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}
      />
      <Typography variant="caption" color="text.secondary" noWrap title={file.name} sx={{ display: 'block', mt: 0.5 }}>
        {file.name}
      </Typography>
    </Box>
  )
}

/**
 * Download the job's model file (FR-LAB-004: the lab prints the customer's file).
 * Blob fetch so the bearer token travels with the request — a plain link cannot.
 */
function DownloadFileButton({ jobId, fileName }: { jobId: string; fileName?: string | null }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function download() {
    setBusy(true)
    setFailed(false)
    try {
      await downloadJobFile(jobId, fileName)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button
        size="small"
        startIcon={busy ? <CircularProgress size={14} color="inherit" /> : <DownloadRounded fontSize="small" />}
        disabled={busy}
        onClick={download}
        sx={{ mt: 1, color: 'text.secondary', textTransform: 'none', '&:hover': { color: 'text.primary' } }}
      >
        Tải file in
      </Button>
      {failed && (
        <Typography variant="caption" color="error" sx={{ ml: 1 }}>
          Không tải được file — thử lại.
        </Typography>
      )}
    </>
  )
}

/**
 * Countdown timer component for job acceptance window (BR-ASSIGN-005, default 2 hours).
 */
function JobCountdown({ deadline, onExpire }: { deadline?: string | null; onExpire?: () => void }) {
  const [remaining, setRemaining] = useState<number | null>(null)

  useEffect(() => {
    if (!deadline) return
    const target = new Date(deadline).getTime()

    const update = () => {
      const diff = Math.floor((target - Date.now()) / 1000)
      setRemaining(diff)
      if (diff <= 0 && onExpire) {
        onExpire()
      }
    }

    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [deadline, onExpire])

  if (remaining === null) return null

  if (remaining <= 0) {
    return (
      <Chip
        icon={<AccessTimeRounded />}
        label="Quá hạn nhận việc (2 giờ)"
        size="small"
        color="error"
        sx={{ fontWeight: 600 }}
      />
    )
  }

  const hours = Math.floor(remaining / 3600)
  const minutes = Math.floor((remaining % 3600) / 60)
  const seconds = remaining % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  const timeStr = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
  const isUrgent = remaining < 30 * 60

  return (
    <Chip
      icon={<AccessTimeRounded />}
      label={`Hạn nhận: còn ${timeStr}`}
      size="small"
      color={isUrgent ? 'error' : 'warning'}
      variant={isUrgent ? 'filled' : 'outlined'}
      sx={{ fontWeight: 600 }}
    />
  )
}

/**
 * Lab operator queue — works a job through Assigned → Accepted → In Progress → Completed.
 * (FR-LAB-004/005 — production workflow, BR-ASSIGN-005/006 — 2h acceptance window & rejection.)
 */
export default function LabQueuePage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const myLab = useMyLab(true)

  // Three concurrent views; each uses the same cache key namespace.
  const assigned = useJobs('Assigned')
  const accepted = useJobs('Accepted')
  const inProgress = useJobs('InProgress')
  // Keeps the shipment-planner entry available after the last active job was completed.
  const awaitingShipment = useJobs('AwaitingInspection')

  const accept = useAcceptJob()
  const decline = useDeclineJob()
  const start = useStartJob()
  const complete = useCompleteJob()
  const reportFailure = useReportJobFailure()

  const [completeTarget, setCompleteTarget] = useState<Job | null>(null)
  const [actualMinutes, setActualMinutes] = useState(0)
  const [selfReport, setSelfReport] = useState('')
  const [proofPhotos, setProofPhotos] = useState<File[]>([])
  const [actualMaterialGrams, setActualMaterialGrams] = useState(0)
  const [isOnline, setIsOnline] = useState(navigator.onLine)

  useEffect(() => {
    const online = () => setIsOnline(true)
    const offline = () => setIsOnline(false)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', offline) }
  }, [])

  useEffect(() => {
    if (!completeTarget) return
    localStorage.setItem(`printgrid:completion:${completeTarget.id}`, JSON.stringify({ actualMinutes, actualMaterialGrams, savedAt: Date.now() }))
  }, [completeTarget, actualMinutes, actualMaterialGrams])

  // Decline dialog state
  const [declineTarget, setDeclineTarget] = useState<Job | null>(null)
  const [selectedReason, setSelectedReason] = useState(PREDEFINED_REASONS[0])
  const [customReason, setCustomReason] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)

  // Mid-print failure reporting (machine breakdown / defective part).
  const [failTarget, setFailTarget] = useState<Job | null>(null)
  const [failReasonType, setFailReasonType] = useState(FAILURE_REASONS[0])
  const [failNote, setFailNote] = useState('')
  const [failSuccess, setFailSuccess] = useState<string | null>(null)

  const jobs: { j: Job; action: 'complete' | 'start' | 'accept' }[] = [
    ...(inProgress.data ?? []).map((j) => ({ j, action: 'complete' as const })),
    ...(accepted.data ?? []).map((j) => ({ j, action: 'start' as const })),
    ...(assigned.data ?? []).map((j) => ({ j, action: 'accept' as const })),
  ]

  const loading = assigned.isLoading || accepted.isLoading || inProgress.isLoading
  const error = assigned.isError || accepted.isError || inProgress.isError
  const labId = jobs[0]?.j.labId ?? awaitingShipment.data?.find(job => job.labId)?.labId
  const inventoryLabId = myLab.data?.id ?? labId

  async function handleAction(action: 'accept' | 'start', id: string) {
    try {
      setActionError(null)
      if (action === 'accept') await accept.mutateAsync(id)
      else await start.mutateAsync(id)
    } catch (err: any) {
      setActionError(err?.response?.data?.error?.message || 'Có lỗi xảy ra khi xử lý job.')
    }
  }

  async function handleDecline() {
    if (!declineTarget) return
    const reasonText = selectedReason === 'Khác' ? customReason.trim() : selectedReason
    if (!reasonText) return

    try {
      setActionError(null)
      await decline.mutateAsync({ id: declineTarget.id, reason: reasonText })
      setDeclineTarget(null)
      setCustomReason('')
      setSelectedReason(PREDEFINED_REASONS[0])
    } catch (err: any) {
      setActionError(err?.response?.data?.error?.message || 'Không thể từ chối job.')
    }
  }

  async function handleComplete() {
    if (!completeTarget) return
    try {
      setActionError(null)
      await complete.mutateAsync({
        id: completeTarget.id,
        actualMinutes: Math.max(actualMinutes, 1),
        selfReport: selfReport.trim(),
        photos: proofPhotos,
        actualMaterialGrams: actualMaterialGrams > 0 ? actualMaterialGrams : undefined,
      })
      // The mutation's onSuccess invalidates every jobs query, so the Lab queue
      // and the Hub QC queue (polling, 5s) both pick the new status up promptly.
      localStorage.removeItem(`printgrid:completion:${completeTarget.id}`)
      setCompleteTarget(null)
      setSelfReport('')
      setProofPhotos([])
    } catch (err: any) {
      setActionError(err?.response?.data?.error?.message || 'Không thể ghi nhận hoàn thành.')
    }
  }

  /** Build the reason string the backend stores on the failed job. */
  function failureReasonText(): string {
    const note = failNote.trim()
    if (failReasonType === 'Khác') return note
    return note ? `${failReasonType} — ${note}` : failReasonType
  }

  async function handleReportFailure() {
    if (!failTarget) return
    const reason = failureReasonText()
    if (reason.trim().length < 10) return

    try {
      setActionError(null)
      await reportFailure.mutateAsync({ id: failTarget.id, reason })
      setFailTarget(null)
      setFailNote('')
      setFailReasonType(FAILURE_REASONS[0])
      setFailSuccess(
        'Đã báo lỗi. Job được đóng ở trạng thái Thất bại và một job in lại khẩn cấp đã được tạo (lab chịu phí).',
      )
    } catch (err: any) {
      setActionError(err?.response?.data?.error?.message || 'Không thể báo lỗi job.')
    }
  }

  return (
    <Box sx={{ minHeight: 'calc(100vh - 72px)', bgcolor: 'background.default' }}>
      <Stack sx={{ p: { xs: 2.5, md: 4 }, maxWidth: 1100, mx: 'auto' }} spacing={2.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={2}>
          <Stack direction="row" spacing={1.5} alignItems="flex-start">
            <PageBackButton />
            <Box>
              <Typography variant="h1" sx={{ fontSize: '1.9rem', fontWeight: 800, color: 'text.primary' }}>
                Hàng đợi sản xuất — Lab
              </Typography>
              <Typography color="text.secondary">Nhận hoặc từ chối đơn in (hạn xử lý 2 giờ) → Bắt đầu in → Báo hoàn thành</Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="outlined" color="inherit" onClick={() => navigate('/lab/register')} sx={{ color: 'text.primary', borderColor: 'divider' }}>
              Hồ sơ xưởng
            </Button>
            <Button variant="outlined" color="inherit" onClick={() => navigate('/lab/machines')} sx={{ color: 'text.primary', borderColor: 'divider' }}>
              Máy in
            </Button>
            <Button variant="outlined" color="inherit" onClick={() => navigate('/lab/timeline')} sx={{ color: 'text.primary', borderColor: 'divider' }}>
              Lịch máy & Điểm
            </Button>
            <Button variant="outlined" color="inherit" startIcon={<LocalShippingRounded />} disabled={!labId} onClick={() => navigate(`/lab/${labId}/shipments`)} sx={{ color: 'text.primary', borderColor: 'divider' }}>
              Lô chuyển hub
            </Button>
            {user?.roles.includes('LabManager') && (
              <Button
                variant="outlined"
                color="inherit"
                startIcon={<LibraryBooksRounded />}
                disabled={!inventoryLabId}
                onClick={() => navigate(`/lab/${inventoryLabId}/inventory`)}
                sx={{ color: 'text.primary', borderColor: 'divider' }}
              >
                Kho vật liệu
              </Button>
            )}
          </Stack>
        </Stack>

        {!isOnline ? <Alert severity="warning">Đang mất mạng. Dữ liệu form được giữ trên thiết bị; hãy gửi khi kết nối lại.</Alert> : null}
        {actionError ? <Alert severity="error" onClose={() => setActionError(null)}>{actionError}</Alert> : null}
        {failSuccess ? <Alert severity="success" onClose={() => setFailSuccess(null)}>{failSuccess}</Alert> : null}
        {error ? <Alert severity="error">Không tải được hàng đợi.</Alert> : null}
        {loading && jobs.length === 0 ? <CircularProgress sx={{ alignSelf: 'center' }} /> : null}

        {jobs.length === 0 && !loading ? (
          <Box sx={{ p: 6, textAlign: 'center', borderRadius: 3, border: '1px dashed #E8EBF2' }}>
            <FactoryRounded sx={{ fontSize: 42, color: 'text.disabled', mb: 1 }} />
            <Typography color="text.secondary">Chưa có job nào trong hàng đợi.</Typography>
          </Box>
        ) : (
          <Stack spacing={2}>
            {jobs.map(({ j, action }) => (
              <Box key={j.id} sx={{ p: { xs: 2, md: 3 }, borderRadius: 3, border: '1px solid #E8EBF2', bgcolor: 'background.paper' }}>
                <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', md: 'center' }} spacing={2}>
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5, flexWrap: 'wrap', gap: 1 }}>
                      <Typography sx={{ fontWeight: 700, color: 'text.primary' }}>{j.materialCode} · {j.productionQuote?.Colors.map(c => c.ColorCode).join(', ') ?? j.colorCode}</Typography>
                      <Chip label={JOB_LABELS[j.status]} size="small" color={j.status === 'InProgress' ? 'primary' : j.status === 'Accepted' ? 'info' : 'warning'} />
                      {j.status === 'Assigned' && (
                        <JobCountdown
                          deadline={j.acceptanceDeadlineUtc}
                          onExpire={() => assigned.refetch()}
                        />
                      )}
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      Ước tính {j.estimatedPrintMinutes} phút · Lớp {j.layerHeightMm}mm · Hạn nội bộ {fmtDate(j.internalDueDate)}
                      {j.plannedStartUtc ? ` · Bắt đầu ${fmtTime(j.plannedStartUtc)}` : ''}
                    </Typography>
                    {(j.orderNumber || j.modelFileName) && (
                      <Typography variant="body2" color="text.secondary">
                        {j.orderNumber ? `Đơn ${j.orderNumber}` : ''}
                        {j.modelFileName ? `${j.orderNumber ? ' · ' : ''}${j.modelFileName}` : ''}
                        {` · ${j.boundingWidthMm}×${j.boundingDepthMm}×${j.boundingHeightMm} mm · dung sai ≤ ${j.toleranceMm}mm · ${j.technology}`}
                      </Typography>
                    )}
                    {j.sha256 && (
                      <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>
                        SHA-256: {j.sha256.slice(0, 24)}…
                      </Typography>
                    )}
                    <DownloadFileButton jobId={j.id} fileName={j.modelFileName} />
                    {j.productionQuote && <Alert severity="info" sx={{ mt: 1 }}>
                      In theo kích thước {j.boundingWidthMm} × {j.boundingDepthMm} × {j.boundingHeightMm} mm, giữ nguyên tỷ lệ file.
                      {' '}{j.productionQuote.ColorAssignments?.length
                        ? j.productionQuote.ColorAssignments.map((a, index) => `Nhóm gốc ${colorGroupNumber(a.GroupId, index + 1)}${a.OriginalColorHex ? ` (${a.OriginalColorHex})` : ''} → ${a.ColorCode}`).join(' · ')
                        : j.productionQuote.Colors.map((c, index) => `Vùng ${index + 1}: ${c.ColorCode}`).join(' · ')}.
                      {j.productionQuote.PolishingPerUnit > 0 ? ' Có đánh bóng sau in.' : ''}
                    </Alert>}
                    {j.qcProofStatus === 'Rejected' && j.qcRejectionReason && (
                      <Alert severity="warning" sx={{ mt: 1.5 }}>
                        QC bị từ chối: {j.qcRejectionReason}
                      </Alert>
                    )}
                  </Box>

                  <Box>
                    {action === 'accept' && (
                      <Stack direction="row" spacing={1.5}>
                        <Button
                          variant="contained"
                          color="primary"
                          startIcon={<CheckRounded />}
                          onClick={() => handleAction('accept', j.id)}
                          disabled={accept.isPending || decline.isPending}
                        >
                          Nhận job
                        </Button>
                        <Button
                          variant="outlined"
                          color="error"
                          startIcon={<CloseRounded />}
                          onClick={() => {
                            setDeclineTarget(j)
                            setSelectedReason(PREDEFINED_REASONS[0])
                            setCustomReason('')
                          }}
                          disabled={accept.isPending || decline.isPending}
                        >
                          Từ chối
                        </Button>
                      </Stack>
                    )}
                    {action === 'start' && (
                      <Button variant="contained" color="primary" startIcon={<PlayArrowRounded />} onClick={() => handleAction('start', j.id)} disabled={start.isPending}>
                        Bắt đầu in
                      </Button>
                    )}
                    {action === 'complete' && (
                      <Stack direction="row" spacing={1.5}>
                        <Button variant="contained" color="success" startIcon={<CheckRounded />} onClick={() => {
                          const saved = localStorage.getItem(`printgrid:completion:${j.id}`)
                          const draft = saved ? JSON.parse(saved) : null
                          setCompleteTarget(j)
                          setActualMinutes(draft?.actualMinutes ?? j.estimatedPrintMinutes)
                          setActualMaterialGrams(draft?.actualMaterialGrams ?? j.estimatedMaterialGrams ?? 0)
                          setSelfReport('')
                          setProofPhotos([])
                        }}>
                          Báo hoàn thành
                        </Button>
                        <Button
                          variant="outlined"
                          color="error"
                          startIcon={<ReportProblemRounded />}
                          onClick={() => {
                            setFailTarget(j)
                            setFailReasonType(FAILURE_REASONS[0])
                            setFailNote('')
                          }}
                        >
                          Báo lỗi
                        </Button>
                      </Stack>
                    )}
                  </Box>
                </Stack>
              </Box>
            ))}
          </Stack>
        )}
      </Stack>

      {/* Decline Dialog — Reason selection (BR-ASSIGN-006) */}
      <Dialog
        open={declineTarget !== null}
        onClose={() => setDeclineTarget(null)}
        fullWidth
        maxWidth="xs"
        PaperProps={{ sx: { bgcolor: 'background.paper', backgroundImage: 'none', border: '1px solid #E8EBF2' } }}
      >
        <DialogTitle sx={{ color: 'text.primary', fontWeight: 700 }}>Từ chối nhận job</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ color: 'text.secondary', mb: 2 }}>
            Vui lòng chọn lý do từ chối. Đơn in sẽ được đưa về hàng đợi để điều phối sang xưởng khác.
          </DialogContentText>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <FormControl fullWidth size="small">
              <InputLabel id="decline-reason-label">Lý do từ chối</InputLabel>
              <Select
                labelId="decline-reason-label"
                value={selectedReason}
                label="Lý do từ chối"
                onChange={(e) => setSelectedReason(e.target.value)}
              >
                {PREDEFINED_REASONS.map((r) => (
                  <MenuItem key={r} value={r}>{r}</MenuItem>
                ))}
              </Select>
            </FormControl>

            {selectedReason === 'Khác' && (
              <TextField
                label="Chi tiết lý do"
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                multiline
                rows={2}
                fullWidth
                autoFocus
                placeholder="Nhập lý do cụ thể..."
              />
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setDeclineTarget(null)} color="inherit" sx={{ color: 'text.secondary' }}>
            Hủy
          </Button>
          <Button
            onClick={handleDecline}
            variant="contained"
            color="error"
            disabled={decline.isPending || (selectedReason === 'Khác' && !customReason.trim())}
          >
            {decline.isPending ? 'Đang xử lý…' : 'Xác nhận từ chối'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Complete dialog — enter the real print time */}
      <Dialog
        open={completeTarget !== null}
        onClose={() => setCompleteTarget(null)}
        fullWidth
        maxWidth="xs"
        PaperProps={{ sx: { bgcolor: 'background.paper', backgroundImage: 'none', border: '1px solid #E8EBF2' } }}
      >
        <DialogTitle sx={{ color: 'text.primary', fontWeight: 700 }}>Hoàn thành job</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ color: 'text.secondary', mb: 2 }}>
            Ghi nhận thời gian in thực tế (phút) để hệ thống tối ưu độ chính xác ước tính.
          </DialogContentText>
          <TextField
            label="Thời gian thực tế (phút)"
            type="number"
            inputProps={{ min: 1 }}
            value={actualMinutes}
            onChange={(e) => setActualMinutes(Number(e.target.value))}
            fullWidth
            autoFocus
          />
          <TextField
            label="Báo cáo tự QC"
            value={selfReport}
            onChange={(e) => setSelfReport(e.target.value)}
            multiline
            minRows={3}
            fullWidth
            sx={{ mt: 2 }}
            placeholder="Mô tả bề mặt, kích thước, độ hoàn thiện và các kiểm tra đã thực hiện..."
          />
          <Button component="label" variant="outlined" sx={{ mt: 2 }} fullWidth>
            Chọn ảnh bằng chứng QC (1–5 ảnh)
            <input
              hidden
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => setProofPhotos(Array.from(e.target.files ?? []).slice(0, 5))}
            />
          </Button>
          {proofPhotos.length > 0 && (
            <Box sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                Đã chọn {proofPhotos.length} ảnh
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5 }}>
                {proofPhotos.map((file, index) => (
                  <ProofPhotoPreview key={index} file={file} index={index} />
                ))}
              </Box>
            </Box>
          )}
          <TextField
            label="Vật liệu thực tế (gram)"
            type="number"
            inputProps={{ min: 0.01, step: 0.01 }}
            value={actualMaterialGrams}
            onChange={(e) => setActualMaterialGrams(Number(e.target.value))}
            fullWidth
            sx={{ mt: 2 }}
            helperText={completeTarget ? `Ước tính: ${completeTarget.estimatedMaterialGrams} g` : undefined}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setCompleteTarget(null)} color="inherit" sx={{ color: 'text.secondary' }}>Hủy</Button>
          <Button onClick={handleComplete} variant="contained" color="primary" disabled={!isOnline || complete.isPending || actualMinutes < 1 || !selfReport.trim() || proofPhotos.length === 0 || actualMaterialGrams <= 0}>
            {complete.isPending ? 'Đang lưu…' : 'Hoàn thành'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Report-failure dialog — machine breakdown / defective part mid-print */}
      <Dialog
        open={failTarget !== null}
        onClose={() => setFailTarget(null)}
        fullWidth
        maxWidth="xs"
        PaperProps={{ sx: { bgcolor: 'background.paper', backgroundImage: 'none', border: '1px solid #E8EBF2' } }}
      >
        <DialogTitle sx={{ color: 'text.primary', fontWeight: 700 }}>Báo lỗi sản xuất</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ color: 'text.secondary', mb: 2 }}>
            Job sẽ được đóng ở trạng thái <strong>Thất bại</strong> và hệ thống tạo một job in lại khẩn cấp,
            tính phí cho xưởng này. Dùng mục này khi máy hỏng hoặc sản phẩm in lỗi giữa chừng.
          </DialogContentText>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <FormControl fullWidth size="small">
              <InputLabel id="fail-reason-label">Loại lỗi</InputLabel>
              <Select
                labelId="fail-reason-label"
                value={failReasonType}
                label="Loại lỗi"
                onChange={(e) => setFailReasonType(e.target.value)}
              >
                {FAILURE_REASONS.map((r) => (
                  <MenuItem key={r} value={r}>{r}</MenuItem>
                ))}
              </Select>
            </FormControl>

            <TextField
              label={failReasonType === 'Khác' ? 'Mô tả lỗi (bắt buộc)' : 'Chi tiết thêm (không bắt buộc)'}
              value={failNote}
              onChange={(e) => setFailNote(e.target.value)}
              multiline
              rows={3}
              fullWidth
              placeholder="Ví dụ: máy số 2 dừng ở 40%, đầu phun bị tắc, sản phẩm tách lớp…"
            />
            {failureReasonText().trim().length > 0 && failureReasonText().trim().length < 10 && (
              <Typography variant="caption" color="warning.main">
                Lý do cần ít nhất 10 ký tự ({failureReasonText().trim().length}/10).
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setFailTarget(null)} color="inherit" sx={{ color: 'text.secondary' }}>Hủy</Button>
          <Button
            onClick={handleReportFailure}
            variant="contained"
            color="error"
            disabled={reportFailure.isPending || failureReasonText().trim().length < 10}
          >
            {reportFailure.isPending ? 'Đang gửi…' : 'Báo lỗi & tạo in lại'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}
