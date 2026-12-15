import { useMemo, useState } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Order } from '../../shared/types/order'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Divider, FormControlLabel, IconButton,
  LinearProgress, Stack, TextField, Tooltip, Typography,
} from '@mui/material'
import {
  AddRounded, ArrowForwardRounded, DeleteOutlineRounded, EditOutlined, ShoppingCartOutlined,
} from '@mui/icons-material'
import { apiClient } from '../../shared/api/apiClient'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { useAuth } from '../../app/AuthContext'
import { useModels } from '../models/useModels'
import { QUALITY_GRADES, QUOTE_STATUS_LABELS, type Quote } from '../quotes/quoteTypes'
import { OrderShippingAddress } from '../quotes/OrderShippingAddress'
import type { CustomerAddress } from '../account/accountTypes'
import { MAX_CART_ITEMS, useCart } from './cartStore'

const money = (value: number, currency = 'VND') => `${value.toLocaleString('vi-VN')} ${currency}`
const dateVi = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('vi-VN')

function isExpired(quote: Quote) {
  return !!quote.expiresAt && new Date(quote.expiresAt).getTime() <= Date.now()
}

/** Only drafts and unexpired approved quotes can still become an order. */
function isOrderable(quote: Quote | undefined): quote is Quote {
  return !!quote && (quote.status === 'Draft' || quote.status === 'Ready' && !isExpired(quote))
}

function qualityLabel(layerHeightMm: number) {
  return QUALITY_GRADES.find(grade => grade.layerMm === layerHeightMm)?.label ?? `${layerHeightMm} mm`
}

/**
 * Cart checkout: several model quotes become ONE order with one payment and one delivery.
 * The server combines the chosen quotes only when the order is placed (prices stay as quoted);
 * the combined quote then follows the ordinary order flow: Ops review when needed, payment,
 * scheduling of every line. The delivery preview combines them in memory and saves nothing.
 */
export default function CartPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const cart = useCart()
  const models = useModels('')
  const modelNames = useMemo(() => new Map((models.data ?? []).map(model => [model.id, model.name])), [models.data])

  const quoteQueries = useQueries({
    queries: cart.entries.map(entry => ({
      queryKey: ['quote', entry.quoteId],
      queryFn: () => apiClient.get<Quote>(`/quotes/${entry.quoteId}`).then(r => r.data),
      retry: (failures: number, error: unknown) => (error as { response?: { status?: number } }).response?.status !== 404 && failures < 2,
      refetchOnWindowFocus: true,
    })),
  })
  const loading = quoteQueries.some(query => query.isLoading)
  const rows = cart.entries.map((entry, index) => ({ entry, query: quoteQueries[index] }))
  const orderable = rows.filter(row => isOrderable(row.query?.data)).map(row => row.query!.data!)
  const unavailable = rows.filter(row => !row.query?.isLoading && !isOrderable(row.query?.data))
  const total = orderable.reduce((sum, quote) => sum + quote.totalPrice, 0)
  const currency = orderable[0]?.currency ?? 'VND'
  const needsReview = orderable.some(quote => quote.status === 'Draft')
  const selection = orderable.map(quote => quote.id).sort().join(',')

  const [checkingOut, setCheckingOut] = useState(false)
  const checkoutIds = selection ? selection.split(',') : []
  const active = checkingOut && checkoutIds.length > 0

  function startCheckout() {
    setCheckingOut(true)
    requestAnimationFrame(() => document.getElementById('cart-checkout')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // Delivery details — the same rules as a single-model order.
  const [shippingAddress, setShippingAddress] = useState<CustomerAddress | null>(null)
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState('')
  const [acceptTerms, setAcceptTerms] = useState(false)
  const [orderError, setOrderError] = useState<string | null>(null)
  const placeOrder = useMutation({
    mutationFn: (input: Record<string, unknown>) => apiClient.post<Order>('/orders/cart', input).then(r => r.data),
  })
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const tomorrow = (() => { const value = new Date(`${today}T00:00:00Z`); value.setUTCDate(value.getUTCDate() + 1); return value.toISOString().slice(0, 10) })()
  const previewDate = requestedDeliveryDate > today ? requestedDeliveryDate : tomorrow
  const delivery = useQuery({
    queryKey: ['cart-delivery-preview', selection, previewDate],
    enabled: active,
    queryFn: () => apiClient.post<{ earliestDeliveryDate: string; promisedDeliveryDate: string; canMeetRequestedDate: boolean }>(
      '/orders/cart/delivery-preview', { quoteIds: checkoutIds, requestedDeliveryDate: previewDate }).then(r => r.data),
    retry: false,
    placeholderData: previous => previous,
    staleTime: 0,
  })
  const earliest = delivery.data?.earliestDeliveryDate
  const minimumDate = earliest ?? tomorrow
  const { street = '', ward = '', district = '', city = '', postalCode = '' } = shippingAddress ?? {}
  const addressValid = !!street.trim() && !!ward.trim() && !!district.trim() && !!city.trim()

  const blockReason = (() => {
    if (!active) return null
    if (user && !user.isEmailVerified) return 'Vui lòng xác thực email trước khi đặt hàng.'
    if (!shippingAddress) return 'Vui lòng chọn hoặc thêm địa chỉ giao hàng.'
    if (!addressValid) return 'Địa chỉ đã chọn chưa đầy đủ. Bấm “Sửa địa chỉ” để cập nhật.'
    if (!requestedDeliveryDate) return 'Vui lòng chọn ngày giao hàng mong muốn.'
    if (delivery.isFetching) return 'Đang kiểm tra khả năng giao hàng cho ngày bạn chọn.'
    if (delivery.isError) return 'Chưa kiểm tra được khả năng giao hàng. Vui lòng thử lại.'
    if (!delivery.data?.canMeetRequestedDate) return 'Vui lòng chọn ngày mong muốn từ ngày giao sớm nhất dự kiến trở đi.'
    if (!acceptTerms) return 'Vui lòng đồng ý điều khoản dịch vụ để đặt hàng.'
    return null
  })()

  async function submitOrder() {
    if (!active || blockReason) return
    setOrderError(null)
    try {
      await placeOrder.mutateAsync({
        quoteIds: checkoutIds, requestedDeliveryDate,
        street: street.trim(), ward: ward.trim(), district: district.trim(), city: city.trim(), postalCode: postalCode.trim(),
        acceptTerms,
      })
      cart.remove(...checkoutIds)
      void queryClient.invalidateQueries({ queryKey: ['quotes'] })
      void queryClient.invalidateQueries({ queryKey: ['quote'] })
      void queryClient.invalidateQueries({ queryKey: ['quote-history'] })
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      navigate('/orders', { replace: true })
    } catch (error) {
      setOrderError(getApiErrorMessage(error, 'Không thể đặt hàng. Vui lòng kiểm tra lại thông tin.'))
      void queryClient.invalidateQueries({ queryKey: ['quote'] })
    }
  }

  return <Box sx={{ minHeight: 'calc(100vh - 72px)', bgcolor: 'background.default', py: { xs: 3, md: 5 }, px: { xs: 2, md: 3 } }}>
    <Stack spacing={3} sx={{ maxWidth: 1180, mx: 'auto' }}>
      <Box>
        <Stack direction="row" spacing={1.25} alignItems="center"><ShoppingCartOutlined color="primary" />
          <Typography component="h1" variant="h4" fontWeight={800}>Giỏ hàng</Typography></Stack>
        <Typography color="text.secondary" mt={.75}>
          Gộp nhiều model vào một đơn: một lần thanh toán, một lần giao hàng. Giá từng model giữ nguyên như đã báo.
        </Typography>
      </Box>

      {cart.count === 0 ? <Stack alignItems="center" textAlign="center" spacing={1.5} sx={{ py: 8, borderRadius: 3, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        <ShoppingCartOutlined sx={{ fontSize: 48, color: 'text.disabled' }} />
        <Typography fontWeight={750}>Giỏ hàng đang trống</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 460 }}>
          Mở một model, bấm “Nhận báo giá” rồi “Thêm vào giỏ hàng”. Lặp lại với các model khác để đặt chung một đơn.
        </Typography>
        <Stack direction="row" spacing={1}><Button variant="contained" onClick={() => navigate('/order/new')}>Chọn model để đặt in</Button>
          <Button onClick={() => navigate('/quotes')}>Báo giá của tôi</Button></Stack>
      </Stack> : <Box sx={{ display: 'grid', gap: 3, alignItems: 'start', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1fr) 360px' } }}>
        <Stack spacing={1.5} component="section" aria-label="Sản phẩm trong giỏ">
          {loading && <LinearProgress aria-label="Đang tải giỏ hàng" />}
          {rows.map(({ entry, query }) => {
            const quote = query?.data
            const ok = isOrderable(quote)
            const notFound = (query?.error as { response?: { status?: number } } | null)?.response?.status === 404
            const status = quote ? (quote.status === 'Ready' && isExpired(quote) ? 'Expired' : quote.status) : null
            return <Box key={entry.quoteId} sx={{ p: 2.25, borderRadius: 3, border: '1px solid', borderColor: ok ? 'divider' : 'warning.light', bgcolor: 'background.paper', opacity: ok || query?.isLoading ? 1 : .8 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between">
                <Box sx={{ minWidth: 0 }}>
                  <Typography fontWeight={750} noWrap>{modelNames.get(entry.modelId) ?? 'Model đã lưu'}</Typography>
                  <Typography variant="caption" color="text.secondary">Báo giá #{entry.quoteId.slice(0, 8)}</Typography>
                  {quote && <Stack direction="row" spacing={.75} mt={1} flexWrap="wrap" useFlexGap>
                    {quote.items.map(item => <Chip key={item.id} size="small" variant="outlined" label={[
                      item.materialCode,
                      ...(item.calculation?.colors?.length ? [item.calculation.colors.map(c => c.colorCode).join('/')] : [item.colorCode]),
                      qualityLabel(item.layerHeightMm), `infill ${item.infillPercent}%`, `× ${item.quantity}`,
                    ].join(' · ')} />)}
                    {status && <Chip size="small" color={ok ? (status === 'Ready' ? 'success' : 'default') : 'warning'} label={QUOTE_STATUS_LABELS[status]} />}
                  </Stack>}
                  {!query?.isLoading && !ok && <Typography variant="body2" color="warning.main" mt={1}>
                    {notFound ? 'Không tìm thấy báo giá này.' : 'Báo giá không còn hiệu lực để đặt hàng.'} Hãy xóa khỏi giỏ và lấy báo giá mới.
                  </Typography>}
                </Box>
                <Stack alignItems={{ xs: 'flex-start', sm: 'flex-end' }} spacing={1} flexShrink={0}>
                  {quote && <Typography fontWeight={800} whiteSpace="nowrap">{money(quote.totalPrice, quote.currency)}</Typography>}
                  <Stack direction="row" spacing={.5}>
                    {ok && <Tooltip title="Sửa số lượng / cấu hình"><IconButton size="small" aria-label="Sửa báo giá" onClick={() => navigate(`/models/${entry.modelId}/order?quoteId=${entry.quoteId}`)}><EditOutlined fontSize="small" /></IconButton></Tooltip>}
                    <Tooltip title="Xóa khỏi giỏ"><IconButton size="small" color="error" aria-label="Xóa khỏi giỏ" onClick={() => cart.remove(entry.quoteId)}><DeleteOutlineRounded fontSize="small" /></IconButton></Tooltip>
                  </Stack>
                </Stack>
              </Stack>
            </Box>
          })}
          {cart.count < MAX_CART_ITEMS && <Button startIcon={<AddRounded />} sx={{ alignSelf: 'flex-start' }} onClick={() => navigate('/order/new')}>Thêm model khác</Button>}
        </Stack>

        <Box component="aside" aria-label="Tóm tắt giỏ hàng" sx={{ position: { lg: 'sticky' }, top: { lg: 88 }, p: 2.5, borderRadius: 3, border: '1px solid rgba(111,85,255,0.32)', bgcolor: 'background.paper' }}>
          <Stack spacing={1.5}>
            <Typography component="h2" fontWeight={800} fontSize="1.1rem">Tóm tắt</Typography>
            <Stack direction="row" justifyContent="space-between"><Typography color="text.secondary">Số báo giá đặt được</Typography><Typography fontWeight={700}>{orderable.length}/{cart.count}</Typography></Stack>
            <Stack direction="row" justifyContent="space-between"><Typography color="text.secondary">Tổng số sản phẩm</Typography><Typography fontWeight={700}>{orderable.reduce((sum, q) => sum + q.items.reduce((s, i) => s + i.quantity, 0), 0)}</Typography></Stack>
            <Divider />
            <Stack direction="row" justifyContent="space-between" alignItems="baseline"><Typography fontWeight={700}>Tạm tính</Typography><Typography fontWeight={800} fontSize="1.25rem" color="primary.main">{money(total, currency)}</Typography></Stack>
            <Typography variant="caption" color="text.secondary">Chưa gồm phí vận chuyển. Ngày giao được kiểm tra lại cho cả đơn ở bước tiếp theo.</Typography>
            {unavailable.length > 0 && <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => cart.remove(...unavailable.map(row => row.entry.quoteId))}>Xóa</Button>}>
              {unavailable.length} báo giá không còn hiệu lực và sẽ không được đặt.</Alert>}
            {needsReview && <Alert severity="info">Có báo giá chưa được duyệt. Đơn gộp sẽ được Ops duyệt giá trước khi chuyển sang thanh toán.</Alert>}
            <Button variant="contained" size="large" disabled={!orderable.length || loading || active}
              endIcon={<ArrowForwardRounded />} onClick={startCheckout}>
              {active ? 'Nhập thông tin nhận hàng bên dưới' : orderable.length > 1 ? `Đặt chung ${orderable.length} model` : 'Tiến hành đặt hàng'}
            </Button>
          </Stack>
        </Box>
      </Box>}

      {active && <Box id="cart-checkout" component="section" aria-label="Thông tin nhận hàng" sx={{ p: { xs: 2.5, md: 3.5 }, scrollMarginTop: 88, borderRadius: 3, border: '1px solid #E8EBF2', bgcolor: 'background.paper', maxWidth: { lg: 'calc(100% - 384px)' } }}>
        <Stack spacing={2.5}>
          <Typography component="h2" fontWeight={800} fontSize="1.15rem">Thông tin nhận hàng</Typography>
          <Alert severity={needsReview ? 'info' : 'success'}>
            {needsReview
              ? `Đơn gồm ${orderable.length} báo giá. Bấm “Gửi duyệt đơn”, Ops duyệt giá rồi đơn chuyển sang bước thanh toán.`
              : `Đơn gồm ${orderable.length} báo giá, tổng ${money(total, currency)}. Sau khi đặt, bạn thanh toán một lần cho cả đơn.`}
          </Alert>
          {orderError && <Alert severity="error">{orderError}</Alert>}
          <OrderShippingAddress value={shippingAddress} onChange={setShippingAddress} />
          <TextField required type="date" label="Ngày giao hàng mong muốn" value={requestedDeliveryDate}
            onChange={event => setRequestedDeliveryDate(event.target.value)} InputLabelProps={{ shrink: true }}
            inputProps={{ min: minimumDate }} error={!!requestedDeliveryDate && requestedDeliveryDate < minimumDate}
            helperText={earliest ? `Chỉ có thể chọn từ ngày ${dateVi(earliest)}: các model được sản xuất và giao cùng nhau.` : 'Đang xác định ngày giao sớm nhất cho cả đơn.'} />
          {delivery.isError && <Alert severity="error" action={<Button onClick={() => void delivery.refetch()}>Thử lại</Button>}>{getApiErrorMessage(delivery.error, 'Không kiểm tra được lịch giao hàng.')}</Alert>}
          {delivery.data && requestedDeliveryDate && <Alert severity={delivery.data.canMeetRequestedDate ? 'success' : 'warning'}>
            Ngày giao sớm nhất dự kiến: {dateVi(delivery.data.earliestDeliveryDate)}.
            {delivery.data.canMeetRequestedDate ? ` Ngày cam kết: ${dateVi(delivery.data.promisedDeliveryDate)}.` : ' Vui lòng chọn từ ngày này trở đi.'}
          </Alert>}
          <FormControlLabel control={<Checkbox size="small" checked={acceptTerms} onChange={event => setAcceptTerms(event.target.checked)} />}
            label={<Typography variant="body2" color="text.secondary">Tôi đồng ý điều khoản dịch vụ của PrintGrid (chất lượng kiểm tại hub, bảo hành 30 ngày, hoàn tiền theo quy định)</Typography>} />
          {blockReason && <Alert severity="info">{blockReason}</Alert>}
          <Button variant="contained" size="large" disabled={!!blockReason || placeOrder.isPending} onClick={() => void submitOrder()}
            endIcon={placeOrder.isPending ? <CircularProgress size={18} color="inherit" /> : <ArrowForwardRounded />}>
            {placeOrder.isPending ? 'Đang gửi…' : needsReview ? 'Gửi duyệt đơn' : 'Xác nhận đặt hàng'}
          </Button>
        </Stack>
      </Box>}
    </Stack>
  </Box>
}
