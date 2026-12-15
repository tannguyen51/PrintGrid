import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from '@mui/material'
import { apiClient } from '../../shared/api/apiClient'
import { getApiErrorMessage } from '../../shared/api/apiError'
import type { Quote } from './quoteTypes'

export default function QuoteReviewPage() {
  const client = useQueryClient()
  const [edits, setEdits] = useState<Record<string, { price: string; date: string; reason: string }>>({})
  const queue = useQuery({
    queryKey: ['quote-reviews'],
    queryFn: () => apiClient.get<Quote[]>('/quote-reviews').then(r => r.data),
  })
  const approve = useMutation({
    mutationFn: ({ id, ...body }: { id: string; totalPrice: number; promisedDeliveryDate: string; reason?: string }) =>
      apiClient.post(`/quote-reviews/${id}/approve`, body),
    onSuccess: () => client.invalidateQueries({ queryKey: ['quote-reviews'] }),
  })

  const value = (q: Quote) => edits[q.id] ?? {
    price: String(q.engineTotalAmount ?? q.totalPrice),
    date: q.enginePromisedDeliveryDate ?? q.estimatedHubReadyDate ?? q.promisedDeliveryDate ?? '',
    reason: '',
  }
  const update = (q: Quote, patch: Partial<ReturnType<typeof value>>) =>
    setEdits(current => ({ ...current, [q.id]: { ...value(q), ...patch } }))

  return (
    <Box className="ops-page">
      <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h1">Duyệt báo giá</Typography>
          <Typography color="text.secondary">Thẩm định giá in và ngày dự kiến sẵn sàng tại hub. Điều chỉnh cần có lý do; chưa bao gồm giao tới địa chỉ khách.</Typography>
        </Box>
      </Stack>
      {queue.isLoading && <CircularProgress />}
      {queue.isError && <Alert severity="error">Không tải được hàng đợi báo giá.</Alert>}
      {approve.isError && <Alert severity="error" sx={{ mb: 2 }}>{getApiErrorMessage(approve.error, 'Không thể duyệt báo giá. Vui lòng thử lại.')}</Alert>}
      {!queue.isError && queue.data?.length === 0 && <Alert severity="success">Không có báo giá nào đang chờ duyệt.</Alert>}
      <Stack spacing={2}>
        {queue.data?.map(q => {
          const edit = value(q)
          const changed = Number(edit.price) !== (q.engineTotalAmount ?? q.totalPrice) || edit.date !== (q.enginePromisedDeliveryDate ?? q.promisedDeliveryDate)
          return (
            <Paper key={q.id} variant="outlined" sx={{ p: 2.5 }}>
              <Stack spacing={2}>
                <Typography fontWeight={700}>#{q.id.slice(0, 8)} · {[...new Set(q.items.map(item => item.materialCode))].join(', ')} · {q.items.reduce((sum, item) => sum + item.quantity, 0)} sản phẩm
                  {q.items.length > 1 ? ` · đơn gộp ${q.items.length} dòng` : ''}</Typography>
                {q.items.length > 1 && <Typography variant="body2" color="text.secondary">
                  {q.items.map(item => `${item.materialCode} ${item.colorCode} × ${item.quantity}: ${(item.calculation?.totalAmount ?? item.unitPrice * item.quantity).toLocaleString('vi-VN')} đ`).join(' · ')}
                </Typography>}
                <Typography variant="body2" color="text.secondary">Cơ sở xếp lịch: {q.placementBasis}</Typography>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField label="Tổng giá" type="number" value={edit.price} onChange={e => update(q, { price: e.target.value })} fullWidth />
                  <TextField label="Dự kiến sẵn sàng tại hub" type="date" value={edit.date} onChange={e => update(q, { date: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
                </Stack>
                <TextField label={changed ? 'Lý do điều chỉnh (bắt buộc)' : 'Lý do / ghi chú'} value={edit.reason} onChange={e => update(q, { reason: e.target.value })} required={changed} fullWidth />
                <Button variant="contained" disabled={approve.isPending || !Number(edit.price) || !edit.date || (changed && !edit.reason.trim())}
                  onClick={() => approve.mutate({ id: q.id, totalPrice: Number(edit.price), promisedDeliveryDate: edit.date, reason: edit.reason.trim() || undefined })}>
                  Duyệt và phát hành
                </Button>
              </Stack>
            </Paper>
          )
        })}
      </Stack>
    </Box>
  )
}
