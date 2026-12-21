import { useState } from 'react'
import { Alert, Box, Button, Chip, CircularProgress, Divider, Stack, Step, StepContent, StepLabel, Stepper, Typography } from '@mui/material'
import { CheckCircleRounded, WarningRounded } from '@mui/icons-material'
import { useConfirmOrderReceipt, useOrderTimeline } from './useOrderTimeline'

const STAGE_LABELS: Record<string, string> = {
  'Awaiting Approval': 'Chờ duyệt báo giá',
  'Payment Pending': 'Chờ thanh toán cọc',
  Confirmed: 'Đã xác nhận',
  'In Production': 'Đang sản xuất',
  'Quality Check': 'Kiểm tra chất lượng',
  Shipping: 'Đang giao hàng',
  Delivered: 'Đã giao',
  'Received by Customer': 'Đã nhận hàng',
}

const fmtDate = (d: string) => new Date(d).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })

export function OrderTimelineView({ orderId }: { orderId: string }) {
  const { data: timeline, isLoading, isError } = useOrderTimeline(orderId)
  const confirmReceipt = useConfirmOrderReceipt(orderId)
  const [confirmError, setConfirmError] = useState<string | null>(null)

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', p: 4 }}><CircularProgress /></Box>
  if (isError || !timeline) return <Typography color="error" sx={{ p: 4 }}>Không tải được thông tin đơn hàng</Typography>

  // Exactly one stage is current while the order is live; a cancelled order has none, and then no
  // stage may be shown as completed (-1 = nothing reached), never "everything done".
  const activeStep = timeline.stages.findIndex(s => s.isCurrent)
  const isCancelled = timeline.currentStage === 'Cancelled'

  async function handleConfirmReceipt() {
    setConfirmError(null)
    try {
      await confirmReceipt.mutateAsync()
    } catch (err: any) {
      setConfirmError(err?.response?.data?.error?.message || 'Không thể xác nhận. Vui lòng thử lại.')
    }
  }

  return (
    <Stack spacing={3}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography sx={{ fontSize: '1.25rem', fontWeight: 800, color: 'text.primary' }}>
          {timeline.orderNumber}
        </Typography>
        {timeline.isDelayed && (
          <Chip
            size="small"
            color="error"
            icon={<WarningRounded fontSize="small" />}
            label="Giao trễ"
          />
        )}
      </Stack>

      <Typography variant="body2" color="text.secondary">
        Dự kiến giao: {fmtDate(timeline.promisedDeliveryDate)}
      </Typography>

      {timeline.trackingNumber && (
        <Typography variant="body2" color="text.secondary">
          Mã vận đơn: <strong style={{ color: 'text.primary' }}>{timeline.trackingNumber}</strong>
        </Typography>
      )}

      {timeline.contractNumber && (
        <Typography variant="body2" color="text.secondary">
          Số hợp đồng: <strong style={{ color: 'text.primary' }}>{timeline.contractNumber}</strong>
        </Typography>
      )}

      <Divider sx={{ borderColor: 'divider' }} />

      {isCancelled && (
        <Alert severity="error">Đơn hàng đã bị hủy nên không tiếp tục xử lý.</Alert>
      )}

      <Stepper activeStep={activeStep} orientation="vertical">
        {timeline.stages.map((stage) => (
          <Step key={stage.stageName}>
            <StepLabel>
              <Typography sx={{ fontWeight: stage.isCurrent ? 700 : 400, color: stage.isCurrent ? 'primary.main' : 'text.primary' }}>
                {STAGE_LABELS[stage.stageName] ?? stage.stageName}
              </Typography>
            </StepLabel>
            <StepContent>
              {stage.completedAt ? (
                <Typography variant="caption" color="text.secondary">
                  Hoàn thành: {new Date(stage.completedAt).toLocaleString('vi-VN')}
                </Typography>
              ) : stage.isCurrent ? (
                <Typography variant="caption" color="info.main">
                  Đang tiến hành...
                </Typography>
              ) : null}
            </StepContent>
          </Step>
        ))}
      </Stepper>

      {timeline.canConfirmReceipt && (
        <Box sx={{ p: 2, borderRadius: 2, border: '1px solid #E8EBF2', bgcolor: 'action.hover' }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Hub đã giao hàng. Xác nhận bạn đã nhận đủ để bắt đầu tính thời hạn bảo hành 30 ngày.
          </Typography>
          {confirmError && (
            <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setConfirmError(null)}>
              {confirmError}
            </Alert>
          )}
          <Button
            variant="contained"
            color="primary"
            fullWidth
            startIcon={confirmReceipt.isPending ? <CircularProgress size={16} color="inherit" /> : <CheckCircleRounded />}
            disabled={confirmReceipt.isPending}
            onClick={handleConfirmReceipt}
          >
            {confirmReceipt.isPending ? 'Đang xác nhận…' : 'Xác nhận đã nhận hàng'}
          </Button>
        </Box>
      )}

      <Divider sx={{ borderColor: 'divider' }} />

      <Typography variant="body2" sx={{ fontWeight: 700, color: 'text.primary' }}>Chi tiết từng món ({timeline.items.length})</Typography>
      <Stack spacing={1.5}>
        {timeline.items.map(item => (
          <Box key={item.id} sx={{ borderRadius: 2, border: '1px solid #E8EBF2', p: 1.5 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
              <Box>
                <Typography sx={{ fontSize: '0.9rem', fontWeight: 600, color: 'text.primary' }}>
                  {item.modelName}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Số lượng: {item.quantity}
                </Typography>
              </Box>
              <Chip size="small" label={item.status} color={item.status === 'Failed' ? 'error' : item.status === 'Completed' ? 'success' : 'info'} />
            </Stack>
          </Box>
        ))}
      </Stack>
    </Stack>
  )
}
