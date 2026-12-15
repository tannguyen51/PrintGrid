import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import axios from 'axios'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { apiClient } from '../../shared/api/apiClient'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { AddShoppingCartRounded, ArrowBackRounded, ArrowDownwardRounded, ArrowForwardRounded, PriceCheckRounded } from '@mui/icons-material'
import type { Quote } from './quoteTypes'
import { INFILL_OPTIONS, QUALITY_GRADES, QUOTE_STATUS_LABELS } from './quoteTypes'
import { catalogColors, colorsForMaterial, materialFamily, materialLabel } from '../../shared/materialCatalog'
import { usePrintingCatalog } from '../../shared/usePrintingCatalog'
import { assignedColors, type ColorGroupAssignment } from '../../shared/threeMf/colorGroups'
import { normalizeMaterialColor } from '../../shared/materialColors'
import { OrderColorConfigurator } from './OrderColorConfigurator'
import { useModelFileUrl } from '../models/useModelFile'
import type { ThreeDModel } from '../models/modelTypes'
import { useCreateQuote, usePlaceOrder, useQuote } from './useQuotes'
import { QuotePriceDetails } from './QuotePriceDetails'
import { repeatQuote, toUnitQuote } from './repeatQuote'
import { restoreQuoteDraft } from './restoreQuoteDraft'
import { QuoteHistoryPanel } from './QuoteHistoryPanel'
import { useAuth } from '../../app/AuthContext'
import type { TechConstraintsValue } from './TechConstraintsSelector'
import MachinePinningSelector from './MachinePinningSelector'
import { OrderShippingAddress } from './OrderShippingAddress'
import type { CustomerAddress } from '../account/accountTypes'
import { MAX_CART_ITEMS, useCart } from '../cart/cartStore'

function readColorDraft(modelId: string | undefined): ColorGroupAssignment[] {
  try {
    const saved = JSON.parse(localStorage.getItem(`printgrid:order-colors:${modelId}`) ?? '[]')
    return Array.isArray(saved) ? saved.filter(a => a && typeof a.groupId === 'string' && typeof a.colorCode === 'string')
      .map(a => ({ ...a, colorCode: normalizeMaterialColor(a.colorCode) })) : []
  } catch { return [] }
}

/**
 * G3 — Print configuration & pre-order flow.
 * Step 1: choose material/color/quality/infill/quantity → get a quote.
 * Step 2: show print pricing + hub-ready estimate, then collect the delivery address.
 * Quote approval does not establish a delivery promise to that address.
 */
export default function OrderConfigPage() {
  const { modelId } = useParams<{ modelId: string }>()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedQuoteId = searchParams.get('quoteId')
  const createQuote = useCreateQuote()
  const queryClient = useQueryClient()
  const placeOrder = usePlaceOrder()
  const quoteResult = useRef<HTMLDivElement>(null)
  const deliveryForm = useRef<HTMLDivElement>(null)
  const configurationFrame = useRef<HTMLDivElement>(null)
  const quoteColumn = useRef<HTMLDivElement>(null)
  const quoteAnchor = useRef<HTMLSpanElement>(null)
  const [quotePinned, setQuotePinned] = useState(false)

  useEffect(() => {
    const configuration = configurationFrame.current
    const column = quoteColumn.current
    const anchor = quoteAnchor.current
    if (!configuration || !column || !anchor) return

    const syncHeight = () => column.style.setProperty('--configuration-height', `${configuration.getBoundingClientRect().height}px`)
    const resize = new ResizeObserver(syncHeight)
    resize.observe(configuration)
    syncHeight()

    // Keep the initial frames equal, then fit the sticky quote inside the viewport.
    const intersection = new IntersectionObserver(([entry]) => {
      setQuotePinned(!entry.isIntersecting && entry.boundingClientRect.top < 88)
    }, { rootMargin: '-88px 0px 0px 0px', threshold: 0 })
    intersection.observe(anchor)
    return () => { resize.disconnect(); intersection.disconnect() }
  }, [])

  // Config state
  const [material, setMaterial] = useState('PLA')
  const printingCatalog = usePrintingCatalog()
  const materials = printingCatalog.data?.materials ?? []
  const orderableMaterials = materials.filter(item => item.isOrderable)
  const family = materialFamily(material, materials)
  const families = [...new Set([family, ...orderableMaterials.map(item => item.familyCode)])].filter(Boolean)
  const variants = orderableMaterials.filter(item => item.familyCode === family)
  const materialValid = orderableMaterials.some(item => item.code === material)
    && !printingCatalog.isError && !printingCatalog.isPending
  const printColors = colorsForMaterial(materials.find(item => item.code === material), catalogColors(printingCatalog.data?.colors))
  const [fallbackColors, setFallbackColors] = useState<string[]>(['BLACK'])
  const color = fallbackColors[0] ?? 'BLACK'
  const [colorDraft, setColorDraft] = useState(() => ({ modelId, assignments: readColorDraft(modelId) }))
  const colorAssignments = colorDraft.modelId === modelId ? colorDraft.assignments : readColorDraft(modelId)
  const colors = colorAssignments.length ? assignedColors(colorAssignments) : fallbackColors
  const [colorMappingValid, setColorMappingValid] = useState(false)
  const restoredColorConfig = useRef<string | null>(null)
  const modelQuery = useQuery({ queryKey: ['model', modelId], enabled: !!modelId,
    queryFn: () => apiClient.get<ThreeDModel>(`/models/${modelId}`).then(r => r.data) })
  const model = modelQuery.data
  const modelFile = useModelFileUrl(modelId ?? null, !!model?.hasFile)
  const [sizeCode, setSizeCode] = useState('ORIGINAL')
  const [polishing, setPolishing] = useState(false)
  const [layerIndex, setLayerIndex] = useState(1) // Standard
  const [infill, setInfill] = useState(30)
  const [optionQuantities, setOptionQuantities] = useState<Record<string, number>>({})
  const [configError, setConfigError] = useState<string | null>(null)

  // Section 3: tech constraints (doc §3, BR-03)
  const [techConstraints, setTechConstraints] = useState<TechConstraintsValue>({})
  // Section 4: machine pinning (doc §4, BR-04/BR-05)
  const [pinnedModelId, setPinnedModelId] = useState<string | null>(null)
  const [pinningEnabled, setPinningEnabled] = useState(false)
  const [requestedPinnedModelId, setRequestedPinnedModelId] = useState<string | null>(null)
  const [machineSelectionValid, setMachineSelectionValid] = useState(true)

  // Quote + address state
  const [quote, setQuote] = useState<Quote | null>(null)
  const [unitQuotes, setUnitQuotes] = useState<Record<string, Quote>>({})
  const [confirmedConfiguration, setConfirmedConfiguration] = useState('')
  const [configurationError, setConfigurationError] = useState<string | null>(null)
  const [configurationRetry, setConfigurationRetry] = useState(0)
  const configurationQueue = useRef<Promise<void>>(Promise.resolve())
  const changeColorAssignments = useCallback((assignments: ColorGroupAssignment[]) => {
    setColorDraft({ modelId, assignments })
    try { localStorage.setItem(`printgrid:order-colors:${modelId}`, JSON.stringify(assignments)) } catch { /* storage is optional */ }
  }, [modelId])
  function selectMaterial(code: string) {
    const allowed = colorsForMaterial(materials.find(item => item.code === code), catalogColors(printingCatalog.data?.colors))
    const codes = new Set(allowed.map(item => item.code))
    const first = allowed[0]?.code
    setMaterial(code)
    if (!first) return
    setFallbackColors(previous => {
      const kept = previous.filter(color => codes.has(color))
      return kept.length ? kept : [first]
    })
    if (colorAssignments.some(item => !codes.has(item.colorCode)))
      changeColorAssignments(colorAssignments.map(item => codes.has(item.colorCode) ? item : { ...item, colorCode: first }))
  }
  const quoteStatus = useQuote(requestedQuoteId ?? quote?.id ?? null)
  const restoreConfiguration = useEffectEvent((restored: Quote) => {
    const draft = restoreQuoteDraft(restored)
    if (!draft || draft.item.modelId !== modelId) return
    restoredColorConfig.current = draft.configKey
    setMaterial(draft.item.materialCode)
    setFallbackColors(draft.colors)
    setColorDraft({ modelId, assignments: draft.assignments })
    setSizeCode(draft.sizeCode)
    setPolishing(draft.polishing)
    setLayerIndex(draft.layerIndex)
    setInfill(draft.item.infillPercent)
    setTechConstraints(draft.constraints)
    setPinnedModelId(draft.pinnedModelId)
    setPinningEnabled(draft.pinningEnabled)
    setRequestedPinnedModelId(draft.availablePinnedModelId)
    setOptionQuantities({ [draft.automaticConfigKey]: draft.automaticQuantity,
      ...(draft.pinnedConfigKey ? { [draft.pinnedConfigKey]: draft.pinnedQuantity } : {}) })
    setConfigurationError(null)
    if (draft.item.calculation && ['Draft', 'Ready'].includes(restored.status) && !restored.adjustmentReason) {
      const unit = toUnitQuote(restored)
      setUnitQuotes({ [draft.configKey]: unit,
        ...(draft.pinnedConfigKey ? { [draft.pinnedConfigKey]: unit } : {}),
        ...(unit.isPinnedModelQuote && unit.items[0].calculation?.unpinnedCalculation ? { [draft.automaticConfigKey]: unit } : {}) })
      setConfirmedConfiguration(JSON.stringify([draft.configKey, draft.automaticQuantity, draft.pinnedQuantity, draft.pinningEnabled, unit.id]))
    } else {
      setUnitQuotes({})
    }
    try { localStorage.setItem(`printgrid:order-colors:${modelId}`, JSON.stringify(draft.assignments)) } catch { /* storage is optional */ }
  })
  useEffect(() => {
    const restored = quoteStatus.data
    if (!restored) return
    // The server is the source of truth for a quote reopened from another page.
    // oxlint-disable-next-line react/set-state-in-effect
    setQuote(restored)
    if (requestedQuoteId === restored.id) {
      restoreConfiguration(restored)
      const next = new URLSearchParams(searchParams)
      next.delete('quoteId')
      setSearchParams(next, { replace: true })
    }
  }, [quoteStatus.data, requestedQuoteId, searchParams, setSearchParams])
  const [shippingAddress, setShippingAddress] = useState<CustomerAddress | null>(null)
  const { street = '', ward = '', district = '', city = '', postalCode = '' } = shippingAddress ?? {}
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState('')
  const addressValid = !!street.trim() && street.trim().length <= 200 && !!ward.trim() && ward.trim().length <= 100
    && !!district.trim() && district.trim().length <= 100 && !!city.trim() && city.trim().length <= 100 && postalCode.trim().length <= 20
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const tomorrow = (() => {
    const value = new Date(`${today}T00:00:00Z`)
    value.setUTCDate(value.getUTCDate() + 1)
    return value.toISOString().slice(0, 10)
  })()
  // Fetch once as soon as the quote is ready, before the customer opens the
  // calendar. The returned earliest date becomes the calendar's hard minimum.
  const deliveryPreviewDate = requestedDeliveryDate > today ? requestedDeliveryDate : tomorrow
  const delivery = useQuery({
    queryKey: ['delivery-preview', quote?.id, deliveryPreviewDate],
    enabled: quote?.status === 'Ready' || quote?.status === 'Draft',
    queryFn: () => apiClient.post<{ earliestDeliveryDate: string; promisedDeliveryDate: string; canMeetRequestedDate: boolean }>('/orders/delivery-preview',
      { quoteId: quote!.id, requestedDeliveryDate: deliveryPreviewDate }).then(r => r.data),
    placeholderData: previous => previous,
    staleTime: 0,
  })
  const earliestDeliveryDate = delivery.data?.earliestDeliveryDate
  const minimumDeliveryDate = earliestDeliveryDate ?? tomorrow
  const selectedDeliveryDateInvalid = !!requestedDeliveryDate && requestedDeliveryDate < minimumDeliveryDate
  const [orderError, setOrderError] = useState<string | null>(null)
  const [acceptTerms, setAcceptTerms] = useState(false)
  const configuration = [modelId, material, colors, colorAssignments, sizeCode, polishing, layerIndex, infill, techConstraints ?? {}]
  const configKey = JSON.stringify([...configuration, pinnedModelId])
  const automaticConfigKey = JSON.stringify([...configuration, null])
  const unitQuote = unitQuotes[configKey]
  const comparisonPinnedModelId = unitQuote?.items[0]?.calculation?.requirements?.pinnedModelId ?? pinnedModelId
  const showMachineOptions = pinningEnabled && !!requestedPinnedModelId && comparisonPinnedModelId === requestedPinnedModelId
  const pinnedConfigKey = comparisonPinnedModelId ? JSON.stringify([...configuration, comparisonPinnedModelId]) : null
  const automaticQuantity = optionQuantities[automaticConfigKey] ?? 1
  const pinnedQuantity = pinnedConfigKey ? optionQuantities[pinnedConfigKey] ?? 1 : 1
  const quantity = pinnedModelId ? pinnedQuantity : automaticQuantity
  const desiredConfiguration = JSON.stringify([configKey, automaticQuantity, pinnedQuantity, pinningEnabled, unitQuote?.id])
  const updatingConfiguration = !!unitQuote && desiredConfiguration !== confirmedConfiguration
  const selectionChanged = quote?.items[0]?.quantity !== quantity || !!quote?.isPinnedModelQuote !== !!pinnedModelId
  const displayedQuote = unitQuote && updatingConfiguration && selectionChanged ? repeatQuote(unitQuote, quantity, !!pinnedModelId) : quote
  const hasQuote = !!displayedQuote
  const currentConfig = useRef(configKey)
  // The ref guards an in-flight calculation from being applied after its form changed.
  // oxlint-disable-next-line react/refs
  currentConfig.current = configKey
  const previousConfig = useRef(configKey)

  // A result belongs to exactly one configuration. Never allow placing a stale quote.
  useEffect(() => {
    const restoring = restoredColorConfig.current === configKey
    restoredColorConfig.current = null
    if (previousConfig.current === configKey) return
    previousConfig.current = configKey
    if (restoring) return
    // A quote calculated for the previous form must never be submitted with new settings.
    // oxlint-disable-next-line react/set-state-in-effect
    if (!unitQuotes[configKey]) setQuote(null)
    setConfigError(null)
  }, [configKey, unitQuotes])

  useEffect(() => {
    if (!unitQuote || !updatingConfiguration) return
    let cancelled = false
    // Multiple quick clicks only check the final quantity; pricing updates immediately.
    const timer = setTimeout(() => {
      // Changes to the same saved draft must reach the server in order.
      configurationQueue.current = configurationQueue.current.then(async () => {
        if (cancelled) return
        setConfigurationError(null)
        // A request already sent can still save; returning to the old quantity must also be saved.
        setConfirmedConfiguration('')
        try {
          const result = await apiClient.post<Quote>(`/quotes/${unitQuote.id}/configuration`, {
            quantity, usePinnedModel: !!pinnedModelId, automaticQuantity, pinnedQuantity, pinningEnabled,
          })
          if (cancelled) return
          setQuote(result.data)
          setConfirmedConfiguration(desiredConfiguration)
          queryClient.setQueryData(['quote', result.data.id], result.data)
          void queryClient.invalidateQueries({ queryKey: ['quotes'] })
          void queryClient.invalidateQueries({ queryKey: ['quote-history'] })
          void queryClient.invalidateQueries({ queryKey: ['delivery-preview', result.data.id] })
        } catch (error) {
          if (!cancelled) setConfigurationError(serverMessage(error, 'Không cập nhật được số lượng và lịch tại Hub. Vui lòng thử lại.'))
        }
      })
    }, 250)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [unitQuote, updatingConfiguration, quantity, automaticQuantity, pinnedQuantity, pinnedModelId, pinningEnabled, desiredConfiguration, configurationRetry, queryClient])

  useEffect(() => {
    if (hasQuote && window.matchMedia('(max-width: 1199px)').matches)
      quoteResult.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [hasQuote])

  // Live expiry countdown for the quote (BR-QUOTE-003) — refreshed every 30 s.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  const [resendCooldown, setResendCooldown] = useState(0)
  const { user } = useAuth()

  useEffect(() => {
    let timer: any
    if (resendCooldown > 0) {
      timer = setInterval(() => setResendCooldown(c => c - 1), 1000)
    }
    return () => clearInterval(timer)
  }, [resendCooldown])

  async function handleResendVerification() {
    if (!user) return
    setOrderError(null)
    try {
      const res = await apiClient.post<{ waitTimeSeconds?: number }>('/auth/resend-verification', { email: user.email })
      setResendCooldown(res.data.waitTimeSeconds || 60)
    } catch (err: any) {
      setOrderError(err.response?.data?.error?.message || 'Không thể gửi lại email.')
    }
  }

  const layer = QUALITY_GRADES[layerIndex]

  function serverMessage(e: unknown, fallback: string): string {
    const msg = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
    return msg || fallback
  }

  async function handleGetQuote() {
    if (!modelId || !materialValid || !machineSelectionValid || !colorMappingValid || pinningEnabled && !requestedPinnedModelId) return
    const quoteModelId = pinningEnabled ? requestedPinnedModelId : null
    const submittedConfig = JSON.stringify([...configuration, quoteModelId])
    const submittedPinnedConfig = quoteModelId ? JSON.stringify([...configuration, quoteModelId]) : null
    setPinnedModelId(quoteModelId)
    currentConfig.current = submittedConfig
    setConfigError(null)
    setQuote(null)
    setUnitQuotes(previous => {
      const next = { ...previous }
      delete next[submittedConfig]
      return next
    })
    setOptionQuantities(previous => ({ ...previous, [automaticConfigKey]: 1,
      ...(submittedPinnedConfig ? { [submittedPinnedConfig]: 1 } : {}) }))
    try {
      const saved = await createQuote.mutateAsync({
        modelId,
        materialCode: material,
        colorCode: colors[0] ?? color,
        layerHeightMm: layer.layerMm,
        infillPercent: infill,
        quantity: 1,
        toleranceMm: 0.2,
        sizeCode, colorCodes: colors, polishing,
        colorAssignments: colorAssignments.length ? colorAssignments : undefined,
        // Section 3: hard tech constraints (BR-03)
        maxColors: techConstraints?.maxColors,
        enclosedChamber: techConstraints?.enclosedChamber,
        nozzleDiameterMm: techConstraints?.nozzleDiameterMm,
        maxToleranceMm: techConstraints.maxToleranceMm,
        minLayerHeightMm: techConstraints.minLayerHeightMm,
        // Section 4: machine pinning (BR-04/BR-05)
        bindingType: quoteModelId ? 1 : undefined,
        pinnedModelId: quoteModelId ?? undefined,
      })
      if (currentConfig.current === submittedConfig) {
        setQuote(saved)
        setUnitQuotes(previous => ({ ...previous, [submittedConfig]: saved,
          ...(saved.isPinnedModelQuote && saved.items[0]?.calculation?.unpinnedCalculation ? { [automaticConfigKey]: saved } : {}) }))
        setConfirmedConfiguration(JSON.stringify([submittedConfig, 1, 1, pinningEnabled, saved.id]))
        setConfigurationError(null)
        setOrderError(null)
      }
    } catch (error) {
      const apiMessage = axios.isAxiosError(error)
        ? (error.response?.data as { error?: { message?: string } } | undefined)?.error?.message
        : undefined
      setConfigError(apiMessage ?? 'Không lấy được báo giá. Kiểm tra lại cấu hình.')
    }
  }

  async function handlePlaceOrder() {
    if (!quote || updatingConfiguration || createQuote.isPending) return
    setOrderError(null)
    try {
      await placeOrder.mutateAsync({
        quoteId: quote.id,
        requestedDeliveryDate,
        street: street.trim(),
        ward: ward.trim(),
        district: district.trim(),
        city: city.trim(),
        postalCode: postalCode.trim(),
        acceptTerms,
      })
      navigate('/orders', { replace: true })
    } catch (e) {
      setOrderError(serverMessage(e, 'Không thể đặt hàng. Vui lòng kiểm tra lại thông tin.'))
    }
  }

  // BR-QUOTE-003 live countdown instead of a hard-coded "48 giờ" label.
  const expiry = quote?.expiresAt
    ? (() => {
        const ms = new Date(quote.expiresAt!).getTime() - now
        if (ms <= 0) return { label: 'Hết hiệu lực', expired: true }
        const h = Math.floor(ms / 3_600_000)
        const d = Math.floor(h / 24)
        return { label: d > 0 ? `Còn ${d} ngày ${h % 24} giờ` : `Còn ${h} giờ ${Math.floor((ms % 3_600_000) / 60_000)} phút`, expired: false }
      })()
    : null

  const orderBlockReason = (() => {
    if (!quote) return null
    if (createQuote.isPending) return 'Đang tính báo giá.'
    if (updatingConfiguration) return configurationError ?? 'Đang kiểm tra lịch tại Hub cho số lượng và phương án đã chọn.'
    if (quote.status === 'Pending') return 'Hệ thống đang tính báo giá.'
    if (quote.status === 'PendingReview') return 'Báo giá đã được gửi duyệt. Bạn có thể theo dõi trong Đơn hàng.'
    if (quote.status === 'Expired' || expiry?.expired) return 'Báo giá đã hết hạn. Vui lòng lấy báo giá mới.'
    if (quote.status === 'Converted') return 'Báo giá này đã được đặt hàng. Bạn có thể xem đơn trong danh sách đơn hàng.'
    if (quote.status !== 'Ready' && quote.status !== 'Draft') return 'Báo giá chưa sẵn sàng để đặt hàng.'
    if (user && !user.isEmailVerified) return 'Vui lòng xác thực email trước khi đặt hàng.'
    if (!shippingAddress) return 'Vui lòng chọn hoặc thêm địa chỉ giao hàng.'
    if (!addressValid) return 'Địa chỉ đã chọn chưa đầy đủ hoặc vượt giới hạn. Bấm “Sửa địa chỉ” để cập nhật số nhà/đường, phường/xã, quận/huyện và tỉnh/thành phố.'
    if (!requestedDeliveryDate) return 'Vui lòng chọn ngày giao hàng mong muốn.'
    if (requestedDeliveryDate <= today) return 'Ngày giao hàng mong muốn phải sau ngày hiện tại.'
    if (delivery.isFetching) return 'Đang kiểm tra khả năng giao hàng cho ngày bạn chọn.'
    if (delivery.isError) return 'Chưa kiểm tra được khả năng giao hàng. Vui lòng bấm thử lại.'
    if (!delivery.data?.canMeetRequestedDate) return 'Vui lòng chọn ngày mong muốn từ ngày giao sớm nhất dự kiến trở đi.'
    if (!acceptTerms) return 'Vui lòng đồng ý điều khoản dịch vụ để đặt hàng.'
    return null
  })()
  const cart = useCart()
  const [cartNotice, setCartNotice] = useState<string | null>(null)
  const canAddToCart = !!quote && !!modelId && ['Draft', 'Ready'].includes(quote.status) && !expiry?.expired
    && !updatingConfiguration && !createQuote.isPending && !placeOrder.isPending
  const inCart = cart.has(quote?.id)
  function handleAddToCart() {
    if (!quote || !modelId) return
    const result = cart.add(quote.id, modelId)
    setCartNotice(result === 'full' ? `Giỏ hàng đã đủ ${MAX_CART_ITEMS} báo giá. Hãy đặt đơn trước khi thêm tiếp.` : null)
  }
  const canConfigureQuote = !!unitQuote && ['Draft', 'Ready'].includes(quote?.status ?? unitQuote.status)
    && !expiry?.expired && !createQuote.isPending && !placeOrder.isPending

  return (
    <Box sx={{ minHeight: 'calc(100vh - 72px)', bgcolor: 'background.default', overflowAnchor: 'none' }}>
      <Stack sx={{ p: { xs: 2.5, md: 4 }, maxWidth: 1400, mx: 'auto' }} spacing={2.5}>
        {/* Header */}
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Button onClick={() => navigate(-1)} startIcon={<ArrowBackRounded />} color="inherit" sx={{ color: 'text.primary' }}>
            Quay lại
          </Button>
        </Stack>

        <Box>
          <Typography variant="h1" sx={{ fontSize: '1.8rem', fontWeight: 800, color: 'text.primary' }}>
            Đặt in model
          </Typography>
          <Typography color="text.secondary">
            Chọn cấu hình, so sánh báo giá và hoàn tất thông tin nhận hàng.
          </Typography>
        </Box>

        <Box sx={{ display: 'grid', gap: 3, alignItems: 'start',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' },
          gridTemplateAreas: { xs: quote ? '"configuration" "quote" "delivery"' : '"configuration" "quote"',
            lg: quote ? '"configuration quote" "delivery quote"' : '"configuration quote"' } }}>
        <Box ref={configurationFrame} component="section" aria-label="Cấu hình in" sx={{ gridArea: 'configuration', minWidth: 0,
          p: { xs: 2.5, md: 3.5 }, borderRadius: 3, border: '1px solid #E8EBF2', bgcolor: 'background.paper' }}>
          <Stack spacing={3}>
            <Typography sx={{ fontWeight: 700, color: 'text.primary', fontSize: '1.05rem' }}>Cấu hình in</Typography>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5}>
              <FormControl fullWidth>
                <InputLabel>Nhóm nhựa</InputLabel>
                <Select value={family} label="Nhóm nhựa" disabled={printingCatalog.isPending || printingCatalog.isError}
                  onChange={e => {
                    const options = orderableMaterials.filter(item => item.familyCode === e.target.value)
                    const next = options.find(item => item.code === e.target.value) ?? options[0]
                    if (next) selectMaterial(next.code)
                  }}>
                  {families.map(code => <MenuItem key={code} value={code}>{code}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl fullWidth>
                <InputLabel>Dòng nhựa</InputLabel>
                <Select value={material} label="Dòng nhựa" disabled={printingCatalog.isPending || printingCatalog.isError} onChange={e => selectMaterial(e.target.value)}>
                  {!variants.some(item => item.code === material) && <MenuItem value={material} disabled>{materialLabel(material, materials)} · Chưa mở bán</MenuItem>}
                  {variants.map(item => <MenuItem key={item.code} value={item.code}>{item.name}{item.brand ? ` · ${item.brand}` : ''}</MenuItem>)}
                </Select>
              </FormControl>

            </Stack>

            {printingCatalog.isPending && <Typography variant="body2" role="status">Đang tải các dòng nhựa…</Typography>}
            {printingCatalog.isError && <Alert severity="error" action={<Button onClick={() => void printingCatalog.refetch()}>Thử lại</Button>}>Không tải được danh mục vật liệu.</Alert>}
            {printingCatalog.isSuccess && !materialValid && <Alert severity="warning">Dòng nhựa đang chọn chưa có bảng giá hoạt động. Vui lòng chọn dòng khác hoặc liên hệ PrintGrid.</Alert>}
            {materials.find(item => item.code === material)?.description && <Typography variant="body2" color="text.secondary">{materials.find(item => item.code === material)?.description}</Typography>}

            {printingCatalog.isSuccess && <OrderColorConfigurator key={`${modelId}:${material}`} url={modelFile.url} format={(model?.fileFormat ?? '').toUpperCase()}
              printColors={printColors}
              failed={modelFile.failed || modelQuery.isError || !!model && !model.hasFile}
              assignments={colorAssignments} singleColor={color} onChange={changeColorAssignments}
              fallbackColors={fallbackColors} onFallbackColorsChange={setFallbackColors}
              onSingleColorChange={code => setFallbackColors([code])} onValidityChange={setColorMappingValid} />}

            <FormControl fullWidth>
              <InputLabel>Kích thước</InputLabel>
              <Select value={sizeCode} label="Kích thước" onChange={e => setSizeCode(e.target.value)}>
                <MenuItem value="ORIGINAL">Giữ kích thước file</MenuItem>
                <MenuItem value="S">S — cạnh lớn nhất 100 mm</MenuItem>
                <MenuItem value="M">M — cạnh lớn nhất 200 mm</MenuItem>
                <MenuItem value="L">L — cạnh lớn nhất 300 mm</MenuItem>
              </Select>
            </FormControl>
            <Typography variant="body2" color="text.secondary">Các cạnh được thay đổi cùng tỷ lệ. Lựa chọn màu in được gắn với từng nhóm màu gốc trong file.</Typography>
            <FormControlLabel control={<Checkbox checked={polishing} onChange={e => setPolishing(e.target.checked)} />} label="Thêm dịch vụ đánh bóng" />

            <Box>
              <Typography variant="body2" sx={{ color: 'text.primary', mb: 0.75 }}>Chất lượng (độ cao lớp)</Typography>
              <RadioGroup value={layerIndex} onChange={(e) => setLayerIndex(+e.target.value)}
                sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1 }}>
                {QUALITY_GRADES.map((g, i) => (
                  <FormControlLabel
                    key={g.layerMm}
                    value={i}
                    control={<Radio size="small" />}
                    label={<Box>
                      <Typography sx={{ fontSize: '0.85rem', color: 'text.primary' }}>{g.label} — {g.layerMm}mm</Typography>
                      <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary' }}>{g.note}</Typography>
                    </Box>}
                  />
                ))}
              </RadioGroup>
            </Box>

            <Box>
              <Typography variant="body2" sx={{ color: 'text.primary', mb: 0.75 }}>Mật độ infill</Typography>
              <Stack direction="row" spacing={1}>
                {INFILL_OPTIONS.map((v) => (
                  <Chip
                    key={v}
                    label={`${v}%`}
                    clickable
                    color={infill === v ? 'primary' : 'default'}
                    variant={infill === v ? 'filled' : 'outlined'}
                    onClick={() => setInfill(v)}
                  />
                ))}
              </Stack>
            </Box>

            <MachinePinningSelector modelId={modelId ?? ''} materialCode={material} colorCodes={colors}
              sizeCode={sizeCode} layerHeightMm={layer.layerMm} constraints={techConstraints}
              onConstraintsChange={setTechConstraints} pinnedModelId={requestedPinnedModelId} pinningEnabled={pinningEnabled}
              onPinningEnabledChange={enabled => {
                setPinningEnabled(enabled)
                setPinnedModelId(enabled ? requestedPinnedModelId : null)
                setConfigurationError(null)
              }}
              onPinnedModelChange={id => { setRequestedPinnedModelId(id); setPinnedModelId(id); setConfigurationError(null) }} onValidityChange={setMachineSelectionValid} />

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5} alignItems={{ xs: 'stretch', sm: 'center' }}>
              <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 0 }}>Báo giá cho 1 sản phẩm. Điều chỉnh số lượng tại bảng giá sau khi có kết quả.</Typography>
              <Button
                variant="contained"
                color="primary"
                size="large"
                onClick={handleGetQuote}
                disabled={createQuote.isPending || !materialValid || !machineSelectionValid || !colorMappingValid}
                sx={{ flexShrink: 0, whiteSpace: 'nowrap', minHeight: 48, px: 3, width: { xs: '100%', sm: 'auto' } }}
              >
                {createQuote.isPending ? 'Đang phân tích…' : 'Nhận báo giá'}
              </Button>
            </Stack>
          </Stack>
        </Box>

        <Box ref={quoteColumn} component="aside" aria-label="Báo giá in" sx={{ gridArea: 'quote', minWidth: 0, alignSelf: 'stretch', overflowAnchor: 'none' }}>
          <Box ref={quoteAnchor} component="span" aria-hidden sx={{ display: 'block', height: '1px', mb: '-1px', pointerEvents: 'none' }} />
          <Box ref={quoteResult} sx={{ position: { lg: 'sticky' }, top: { lg: 88 },
            height: { lg: quotePinned ? 'min(var(--configuration-height, 100dvh), calc(100dvh - 112px))' : 'var(--configuration-height, auto)' },
            display: 'flex', flexDirection: 'column', minWidth: 0, scrollMarginTop: 88,
            borderRadius: 3, border: '1px solid', borderColor: quote ? 'rgba(111,85,255,0.32)' : 'divider',
            bgcolor: 'background.paper', p: { xs: 2.5, md: 3.5 } }}>
            <Stack spacing={2} sx={{ flex: 1, minHeight: 0, overflowY: { lg: 'auto' }, scrollbarWidth: 'thin' }}>
              <Stack direction="row" gap={1.5} justifyContent="space-between" alignItems="center" flexWrap="wrap">
                <Typography component="h2" sx={{ fontWeight: 800, fontSize: '1.15rem' }}>Báo giá của bạn</Typography>
                {quote && <Chip label={`${QUOTE_STATUS_LABELS[quote.status]}${expiry ? ` · ${expiry.label}` : ''}`}
                  color={expiry?.expired ? 'error' : quote.status === 'Ready' ? 'success' : 'info'} size="small" />}
              </Stack>
              {displayedQuote ? <>
                <QuotePriceDetails quote={displayedQuote} collapsibleDetails unitQuote={unitQuote}
                  showMachineOptions={showMachineOptions}
                  optionQuantities={{ automatic: automaticQuantity, pinned: pinnedQuantity }}
                  checking={updatingConfiguration && !configurationError} onOptionChange={canConfigureQuote && showMachineOptions ? pinned => {
                    setConfigurationError(null)
                    setPinnedModelId(pinned ? unitQuote.items[0]?.calculation?.requirements?.pinnedModelId ?? null : null)
                  } : undefined}
                  onQuantityChange={canConfigureQuote ? (value, pinned) => {
                    setConfigurationError(null)
                    const key = pinned ? pinnedConfigKey : automaticConfigKey
                    if (key) setOptionQuantities(previous => ({ ...previous, [key]: value }))
                  } : undefined} />
                {updatingConfiguration && !configurationError && <Typography role="status" variant="body2" color="text.secondary">Đang kiểm tra lịch tại Hub…</Typography>}
                {configurationError && <Alert severity="error" action={<Button onClick={() => setConfigurationRetry(value => value + 1)}>Thử lại</Button>}>{configurationError}</Alert>}
                {configError && <Alert severity="error">{configError}</Alert>}
                {quote?.status === 'PendingReview' && <Alert severity="info">Báo giá đã được gửi để duyệt. Đơn chuyển sang bước thanh toán sau khi được duyệt.</Alert>}
                {quoteStatus.isError && <Alert severity="warning">Không cập nhật được trạng thái báo giá. Vui lòng thử cập nhật lại.</Alert>}
                {quote && ['Draft', 'Ready'].includes(quote.status) && !expiry?.expired && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <Button variant="outlined" sx={{ flex: 1 }}
                    onClick={() => deliveryForm.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                    endIcon={<ArrowDownwardRounded />}>Đặt riêng model này</Button>
                  {inCart
                    ? <Button variant="contained" color="success" sx={{ flex: 1 }} onClick={() => navigate('/cart')} endIcon={<ArrowForwardRounded />}>Đã có trong giỏ · Xem giỏ</Button>
                    : <Button variant="contained" sx={{ flex: 1 }} disabled={!canAddToCart} onClick={handleAddToCart} startIcon={<AddShoppingCartRounded />}>Thêm vào giỏ hàng</Button>}
                </Stack>}
                {inCart && <Alert severity="success" action={<Button color="inherit" size="small" onClick={() => navigate('/order/new')}>Chọn model khác</Button>}>
                  Đã thêm vào giỏ ({cart.count} báo giá). Thêm model khác để đặt chung một đơn, một lần giao hàng.
                </Alert>}
                {cartNotice && <Alert severity="warning">{cartNotice}</Alert>}
              </> : <Stack alignItems="center" justifyContent="center" textAlign="center" spacing={2} sx={{ py: 4, flex: 1 }} aria-live="polite">
                {createQuote.isPending ? <CircularProgress size={36} /> : <PriceCheckRounded sx={{ fontSize: 44, color: 'primary.main' }} />}
                <Typography fontWeight={650}>{createQuote.isPending ? 'Đang tính báo giá…' : 'Giá in sẽ hiển thị tại đây'}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 340 }}>
                  {createQuote.isPending ? 'Đang phân tích sản phẩm và kiểm tra lịch máy phù hợp.'
                    : 'Chọn cấu hình và bấm “Nhận báo giá” để xem giá in, thời gian dự kiến và so sánh các phương án.'}
                </Typography>
                {configError && <Alert severity="error" sx={{ textAlign: 'left', width: '100%' }}>{configError}</Alert>}
              </Stack>}
            </Stack>
          </Box>
        </Box>

        {quote && (
          <Box sx={{ gridArea: 'delivery', minWidth: 0, minHeight: { lg: 'calc(100dvh - 112px)' } }}>
          <Box ref={deliveryForm} component="section" aria-label="Thông tin nhận hàng" sx={{
            p: { xs: 2.5, md: 3.5 }, scrollMarginTop: 88, borderRadius: 3, border: '1px solid #E8EBF2', bgcolor: 'background.paper' }}>
            <Stack spacing={3}>
              <Typography component="h2" sx={{ fontWeight: 800, fontSize: '1.15rem' }}>Thông tin nhận hàng</Typography>

              {orderError && <Alert severity="error">{orderError}</Alert>}

              {quote.status === 'Draft' && (
                <Alert severity="info">
                  Đây là bản nháp tính giá. Chọn địa chỉ nhận hàng, ngày mong muốn và bấm “Gửi duyệt báo giá” để tạo đơn chờ duyệt.
                </Alert>
              )}

              {user && !user.isEmailVerified && (
                <Alert
                  severity="warning"
                  sx={{ display: 'flex', alignItems: 'center' }}
                  action={
                    <Button color="inherit" size="small" onClick={handleResendVerification} disabled={resendCooldown > 0}>
                      {resendCooldown > 0 ? `Chờ ${resendCooldown}s` : 'Gửi lại email'}
                    </Button>
                  }
                >
                  Tài khoản của bạn chưa xác thực email. Bạn không thể đặt hàng.
                </Alert>
              )}

              {/* Address */}
              <Box>
                <Stack spacing={2}>
                  <OrderShippingAddress value={shippingAddress} onChange={setShippingAddress} />
                  <TextField required type="date" label="Ngày giao hàng mong muốn" value={requestedDeliveryDate}
                    onChange={e => setRequestedDeliveryDate(e.target.value)} InputLabelProps={{ shrink: true }}
                    inputProps={{ min: minimumDeliveryDate }} error={selectedDeliveryDateInvalid}
                    helperText={earliestDeliveryDate
                      ? `Chỉ có thể chọn từ ngày ${new Date(`${earliestDeliveryDate}T00:00:00`).toLocaleDateString('vi-VN')} do cần thời gian sản xuất và vận chuyển.`
                      : 'Đang xác định ngày giao sớm nhất theo lịch sản xuất và thời gian vận chuyển.'} />
                  {delivery.isFetching && <Typography role="status">Đang kiểm tra khả năng giao hàng…</Typography>}
                  {delivery.isError && <Alert severity="error">{serverMessage(delivery.error, 'Không kiểm tra được lịch giao hàng.')} <Button onClick={() => void delivery.refetch()}>Thử lại</Button></Alert>}
                  {selectedDeliveryDateInvalid && earliestDeliveryDate && <Alert severity="warning">
                    Ngày đã chọn không khả thi. Vui lòng chọn từ ngày {new Date(`${earliestDeliveryDate}T00:00:00`).toLocaleDateString('vi-VN')} trở đi.
                  </Alert>}
                  {delivery.data && <Alert severity={delivery.data.canMeetRequestedDate ? 'success' : 'warning'}>
                    Ngày giao sớm nhất dự kiến: {new Date(`${delivery.data.earliestDeliveryDate}T00:00:00`).toLocaleDateString('vi-VN')}.
                    {delivery.data.canMeetRequestedDate ? ` Ngày cam kết: ${new Date(`${delivery.data.promisedDeliveryDate}T00:00:00`).toLocaleDateString('vi-VN')}.` : ' Vui lòng chọn ngày mong muốn từ ngày này trở đi.'}
                  </Alert>}
                  <Typography variant="body2" color="text.secondary">Đơn từ 5 sản phẩm do điều phối viên phân công. Đơn nhỏ chỉ được tự gán sau khi đủ cọc và có lịch phù hợp.</Typography>
                </Stack>
              </Box>

              <FormControlLabel
                control={
                  <Checkbox
                    checked={acceptTerms}
                    onChange={(e) => setAcceptTerms(e.target.checked)}
                    size="small"
                  />
                }
                label={
                  <Typography variant="body2" color="text.secondary">
                    Tôi đồng ý <Box component="span" sx={{ textDecoration: 'underline' }}>điều khoản dịch vụ</Box> của PrintGrid
                    (chất lượng kiểm tại hub, bảo hành 30 ngày, hoàn tiền theo quy định)
                  </Typography>
                }
              />

              {orderBlockReason && <Alert severity="info">{orderBlockReason}</Alert>}
              <Button
                variant="contained"
                color="primary"
                size="large"
                onClick={handlePlaceOrder}
                disabled={!!orderBlockReason || placeOrder.isPending}
                endIcon={placeOrder.isPending ? <CircularProgress size={18} color="inherit" /> : <ArrowForwardRounded />}
              >
                {placeOrder.isPending ? (quote.status === 'Draft' ? 'Đang gửi duyệt…' : 'Đang đặt hàng…')
                  : quote.status === 'Draft' ? 'Gửi duyệt báo giá'
                  : quote.status === 'PendingReview' ? 'Đã gửi duyệt'
                  : quote.status === 'Expired' || expiry?.expired ? 'Báo giá đã hết hạn' : 'Xác nhận đặt hàng'}
              </Button>
            </Stack>
          </Box>
          </Box>
        )}
        </Box>
        {modelId && <QuoteHistoryPanel modelId={modelId} selectedQuoteId={quote?.id} onSelect={saved => {
          setQuote(null); setUnitQuotes({}); setOrderError(null); setConfigurationError(null)
          const next = new URLSearchParams(searchParams)
          next.set('quoteId', saved.id)
          setSearchParams(next, { replace: true })
          requestAnimationFrame(() => quoteResult.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
        }} />}
      </Stack>
    </Box>
  )
}
