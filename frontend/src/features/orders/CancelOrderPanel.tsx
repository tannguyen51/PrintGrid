import { useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { CancelRounded } from '@mui/icons-material'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '../../shared/api/apiClient'
import { getApiErrorMessage } from '../../shared/api/apiError'
import type { Order } from '../../shared/types/order'

const REASONS = [
  'Không còn nhu cầu',
  'Muốn đổi vật liệu hoặc cấu hình',
  'Thời gian giao không phù hợp',
  'Đặt nhầm hoặc đặt trùng',
  'Lý do khác',
] as const

const NOTE_MAX = 300
const fmtVnd = (n: number) => `${n.toLocaleString('vi-VN')} đ`
const fmtDateTime = (d: string) =>
  new Date(d).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })

/** Statuses after which a lab has started printing: the customer can no longer cancel alone. */
const IN_PRODUCTION: Order['status'][] = ['InProduction', 'QualityCheck', 'Shipping']

function useCancelOrder(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (reason: string | null) =>
      apiClient.post<Order>(`/orders/${orderId}/cancel`, { reason }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['order-timeline', orderId] })
      void queryClient.invalidateQueries({ queryKey: ['quotes'] })
    },
  })
}

/**
 * B17a — customer self-cancellation. Before a lab starts printing the customer may cancel and gets
 * back everything they actually paid (normally just the deposit, never the unpaid balance); afterwards the panel only explains how to ask for help. A cancelled
 * order shows when and why it was cancelled and where its refund stands.
 */
export function CancelOrderPanel({ order }: { order: Order }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<(typeof REASONS)[number] | null>(null)
  const [note, setNote] = useState('')
  const cancel = useCancelOrder(order.id)

  if (order.status === 'Cancelled') return <CancelledSummary order={order} />

  if (IN_PRODUCTION.includes(order.status)) {
    return (
      <Typography variant="body2" color="text.secondary">
        Đơn đã vào sản xuất nên không thể tự hủy. Nếu cần thay đổi, vui lòng liên hệ PrintGrid để được hỗ trợ.
      </Typography>
    )
  }
  if (!order.canCancel) return null

  const paid = Math.max(0, (order.paidAmount ?? 0) - (order.refundedAmount ?? 0))
  const depositOnly = paid > 0 && paid <= (order.depositAmount ?? 0)
  const close = () => {
    if (cancel.isPending) return
    setOpen(false)
    cancel.reset()
  }
  const submit = () => {
    const trimmedNote = note.trim()
    const text = [reason, trimmedNote].filter(Boolean).join(': ')
    cancel.mutate(text || null, { onSuccess: () => setOpen(false) })
  }

  return (
    <>
      <Button variant="outlined" color="error" fullWidth startIcon={<CancelRounded />} onClick={() => setOpen(true)}>
        Hủy đơn hàng
      </Button>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
        Bạn có thể tự hủy trước khi xưởng bắt đầu in và được hoàn lại số tiền đã thanh toán (tiền cọc). Phần chưa thanh toán không phát sinh.
      </Typography>

      <Dialog open={open} onClose={close} maxWidth="sm" fullWidth>
        <DialogTitle>Hủy đơn {order.orderNumber}?</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
              <AmountRow label="Giá trị đơn hàng" value={fmtVnd(order.totalAmount)} />
              <AmountRow label={depositOnly ? 'Bạn đã thanh toán (tiền cọc)' : 'Bạn đã thanh toán'} value={fmtVnd(paid)} />
              <AmountRow label="Số tiền được hoàn lại" value={fmtVnd(paid)} strong />
            </Box>
            <Alert severity={paid > 0 ? 'info' : 'success'}>
              {paid > 0
                ? `PrintGrid hoàn lại đúng số tiền bạn đã thanh toán (${fmtVnd(paid)}), không phải toàn bộ giá trị đơn. Tiền được hoàn sau khi bộ phận vận hành xử lý và bạn sẽ nhận thông báo khi hoàn xong.`
                : 'Bạn chưa thanh toán khoản nào cho đơn này nên không phát sinh hoàn tiền hay phí hủy.'}
            </Alert>
            {order.status === 'Confirmed' && (
              <Typography variant="body2" color="text.secondary">
                Lệnh in đã được xếp lịch cho xưởng sẽ được dừng ngay khi bạn xác nhận.
              </Typography>
            )}
            <Box>
              <Typography variant="body2" fontWeight={700} sx={{ mb: 1 }}>
                Lý do hủy (không bắt buộc)
              </Typography>
              <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
                {REASONS.map((option) => (
                  <Chip
                    key={option}
                    label={option}
                    color={reason === option ? 'primary' : 'default'}
                    variant={reason === option ? 'filled' : 'outlined'}
                    onClick={() => setReason(reason === option ? null : option)}
                  />
                ))}
              </Stack>
            </Box>
            <TextField
              label="Ghi chú thêm"
              multiline
              minRows={2}
              value={note}
              onChange={(event) => setNote(event.target.value.slice(0, NOTE_MAX))}
              helperText={`${note.length}/${NOTE_MAX}`}
            />
            <Typography variant="body2" color="text.secondary">
              Đơn đã hủy không thể khôi phục. Bạn có thể lấy báo giá mới để đặt lại bất cứ lúc nào.
            </Typography>
            {cancel.isError && <Alert severity="error">{getApiErrorMessage(cancel.error, 'Không hủy được đơn hàng.')}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={close} disabled={cancel.isPending}>Giữ đơn</Button>
          <Button
            variant="contained"
            color="error"
            onClick={submit}
            disabled={cancel.isPending}
            startIcon={cancel.isPending ? <CircularProgress size={16} color="inherit" /> : <CancelRounded />}
          >
            Xác nhận hủy
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

function AmountRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" justifyContent="space-between" sx={{ py: 0.5 }}>
      <Typography variant="body2" color={strong ? 'text.primary' : 'text.secondary'} fontWeight={strong ? 700 : 400}>
        {label}
      </Typography>
      <Typography variant="body2" fontWeight={strong ? 800 : 600}>{value}</Typography>
    </Stack>
  )
}

function CancelledSummary({ order }: { order: Order }) {
  const pending = order.pendingRefundAmount ?? 0
  const refunded = order.refundedAmount ?? 0

  // Cancelled by the system (e.g. COD refusal or timeout), not by the customer from this panel.
  if (!order.cancelledAtUtc) {
    return <Alert severity="info">Đơn hàng đã hủy. Đơn sẽ không được tiếp tục giao.</Alert>
  }

  return (
    <Alert severity="info">
      <Typography variant="body2" fontWeight={700}>
        Bạn đã hủy đơn lúc {fmtDateTime(order.cancelledAtUtc)}.
      </Typography>
      {order.cancellationReason && (
        <Typography variant="body2">Lý do: {order.cancellationReason}</Typography>
      )}
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {pending > 0
          ? `Đang chờ hoàn ${fmtVnd(pending)}. Bạn sẽ nhận thông báo khi tiền được hoàn.`
          : refunded > 0
            ? `Đã hoàn ${fmtVnd(refunded)}.`
            : 'Đơn chưa thanh toán nên không phát sinh hoàn tiền.'}
      </Typography>
    </Alert>
  )
}
