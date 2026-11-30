import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { apiClient } from '../../shared/api/apiClient'
import {
  Alert,
  Accordion,
  AccordionDetails,
  AccordionSummary,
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
import { ArrowBackRounded, ArrowForwardRounded, ExpandMoreRounded, PriceCheckRounded } from '@mui/icons-material'
import type { DeliveryPreviewResponse, Quote } from './quoteTypes'
import { COLORS, INFILL_OPTIONS, MATERIALS, QUALITY_GRADES, getColorLabel, getColorOption } from './quoteTypes'
import { useCreateQuote, usePlaceOrder, useQuote, useQuotes } from './useQuotes'
import { useModel, useModelColors } from '../models/useModels'
import { QuotePriceDetails } from './QuotePriceDetails'
import { useAuth } from '../../app/AuthContext'
import TechConstraintsSelector from './TechConstraintsSelector'
import type { TechConstraintsValue } from './TechConstraintsSelector'
import MachinePinningSelector from './MachinePinningSelector'
import type { PinModelValue } from './MachinePinningSelector'

/**
 * G3 — Print configuration & pre-order flow.
 * Step 1: choose material/color/quality/infill/quantity → get a quote.
 * Step 2: show print pricing + hub-ready estimate, then collect the delivery address.
 * Quote approval does not establish a delivery promise to that address.
 */
export default function OrderConfigPage() {
  const { modelId } = useParams<{ modelId: string }>()
  const navigate = useNavigate()
  const createQuote = useCreateQuote()
  const placeOrder = usePlaceOrder()
  const savedQuotes = useQuotes()
  const quoteResult = useRef<HTMLDivElement>(null)

  // Config state
  const [material, setMaterial] = useState('PLA')
  const [color, setColor] = useState('BLACK')
  const [colors, setColors] = useState<string[]>(['BLACK'])
  const [sizeCode, setSizeCode] = useState('ORIGINAL')
  const [polishing, setPolishing] = useState(false)
  const [layerIndex, setLayerIndex] = useState(1) // Standard
  const [infill, setInfill] = useState(30)
  const [quantity, setQuantity] = useState(1)
  const [configError, setConfigError] = useState<string | null>(null)

  // Section 3: tech constraints (doc §3, BR-03)
  const [techConstraints, setTechConstraints] = useState<TechConstraintsValue | null>(null)
  // Section 4: machine pinning (doc §4, BR-04/BR-05)
  const [pinnedModelId, setPinnedModelId] = useState<string | null>(null)

  // Quote + address state
  const [quote, setQuote] = useState<Quote | null>(null)
  const quoteStatus = useQuote(quote?.id ?? null)
  useEffect(() => {
    if (quoteStatus.data) setQuote(current => current?.id === quoteStatus.data.id ? quoteStatus.data : current)
  }, [quoteStatus.data])
  const modelQuery = useModel(modelId)
  const modelColorsQuery = useModelColors(modelId)
  const initializedModelRef = useRef<string | null>(null)

  const [street, setStreet] = useState('')
  const [ward, setWard] = useState('')
  const [district, setDistrict] = useState('')
  const [city, setCity] = useState('')
  const [postalCode, setPostalCode] = useState('')
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState('')
  const addressValid = !!street.trim() && street.trim().length <= 200 && !!ward.trim() && ward.trim().length <= 100
    && !!district.trim() && district.trim().length <= 100 && !!city.trim() && city.trim().length <= 100 && postalCode.trim().length <= 20
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const tomorrow = (() => {
    const d = new Date(`${today}T00:00:00`)
    d.setDate(d.getDate() + 1)
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  })()
  const fmtDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })

  const validColorCode = (code: string | undefined) => COLORS.some(c => c.code === code) ? code! : 'BLACK'
  const detectedRegions = modelColorsQuery.data?.regions ?? []
  const isMultiColorModel = detectedRegions.length >= 2

  useEffect(() => {
    initializedModelRef.current = null
    setQuote(null)
    setRequestedDeliveryDate('')
    setOrderError(null)
  }, [modelId])

  useEffect(() => {
    if (!modelId || !modelColorsQuery.data || initializedModelRef.current === modelId) return
    initializedModelRef.current = modelId
    const regions = modelColorsQuery.data.regions
    if (regions.length > 0) {
      const next = regions.map(r => validColorCode(r.suggestedColorCode))
      setColors(next)
      setColor(next[0])
    }
  }, [modelId, modelColorsQuery.data])

  const quoteActiveForPreview = Boolean(quote && (quote.status === 'Ready' || quote.status === 'Draft'))
  const delivery = useQuery({
    queryKey: ['delivery-preview', quote?.id, requestedDeliveryDate || 'earliest'],
    enabled: quoteActiveForPreview,
    queryFn: () => apiClient.post<DeliveryPreviewResponse>('/orders/delivery-preview',
      { quoteId: quote!.id, requestedDeliveryDate: requestedDeliveryDate || null }).then(r => r.data),
    staleTime: 0,
  })
  const [orderError, setOrderError] = useState<string | null>(null)
  const [acceptTerms, setAcceptTerms] = useState(false)
  const configKey = JSON.stringify([modelId, material, colors, sizeCode, polishing, layerIndex, infill, quantity, techConstraints ?? {}, pinnedModelId])
  const currentConfig = useRef(configKey)
  currentConfig.current = configKey

  // A result belongs to exactly one configuration. Never allow placing a stale quote.
  useEffect(() => { setQuote(null) }, [configKey])

  useEffect(() => {
    if (quote) quoteResult.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [quote])

  // Live expiry countdown for the quote (BR-QUOTE-003) — refreshed every 30 s.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  const [resendCooldown, setResendCooldown] = useState(0)
  const { user } = useAuth()

  // Listen to pin-model-selector changes (custom event pattern)
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as PinModelValue | null
      if (detail) setPinnedModelId(detail.pinnedModelId)
      else setPinnedModelId(null)
    }
    window.addEventListener('pin-model-change', handler)
    return () => window.removeEventListener('pin-model-change', handler)
  }, [])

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
    if (!modelId) return
    setConfigError(null)
    setQuote(null)
    const submittedConfig = configKey
    try {
      const saved = await createQuote.mutateAsync({
        modelId,
        materialCode: material,
        colorCode: colors[0] ?? color,
        layerHeightMm: layer.layerMm,
        infillPercent: infill,
        quantity,
        toleranceMm: 0.2,
        sizeCode, colorCodes: colors, polishing,
        // Section 3: hard tech constraints (BR-03)
        maxColors: techConstraints?.maxColors,
        enclosedChamber: techConstraints?.enclosedChamber,
        nozzleDiameterMm: techConstraints?.nozzleDiameterMm,
        // Section 4: machine pinning (BR-04/BR-05)
        bindingType: pinnedModelId ? 1 : undefined,
        pinnedModelId: pinnedModelId ? pinnedModelId : undefined,
      })
      if (currentConfig.current === submittedConfig) {
        setQuote(saved)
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
    if (!quote) return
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
        // Doc §6.1 / §6.2 — pass machine selection context to backend (BR-03/04/05/09)
        techConstraintsJson: techConstraints ? JSON.stringify(techConstraints) : null,
        modelBindingKind: pinnedModelId ? 'theo_model' : 'không',
        pinnedModelId: pinnedModelId,
      })
      navigate('/orders', { replace: true })
    } catch (e) {
      setOrderError(serverMessage(e, 'Không thể đặt hàng. Vui lòng kiểm tra lại thông tin.'))
    }
  }

  const history = (savedQuotes.data ?? [])
    .filter(saved => saved.id !== quote?.id && saved.items.some(item => item.modelId === modelId))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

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
    if (quote.status === 'Draft') return 'Báo giá đang chờ Ops duyệt. Sau khi được duyệt, bạn mới có thể xác nhận đặt hàng.'
    if (quote.status === 'Pending') return 'Hệ thống đang tính báo giá.'
    if (quote.status === 'Expired' || expiry?.expired) return 'Báo giá đã hết hạn. Vui lòng lấy báo giá mới.'
    if (quote.status === 'Converted') return 'Báo giá này đã được đặt hàng. Bạn có thể xem đơn trong danh sách đơn hàng.'
    if (quote.status !== 'Ready') return 'Báo giá chưa sẵn sàng để đặt hàng.'
    if (user && !user.isEmailVerified) return 'Vui lòng xác thực email trước khi đặt hàng.'
    if (!addressValid) return 'Vui lòng điền đầy đủ số nhà/đường, phường/xã, quận/huyện và tỉnh/thành phố.'
    if (!requestedDeliveryDate) return 'Vui lòng chọn ngày giao hàng mong muốn.'
    if (requestedDeliveryDate <= today) return 'Ngày giao hàng mong muốn phải sau ngày hiện tại.'
    if (delivery.isFetching) return 'Đang kiểm tra khả năng giao hàng cho ngày bạn chọn.'
    if (delivery.isError) return 'Chưa kiểm tra được khả năng giao hàng. Vui lòng bấm thử lại.'
    if (!delivery.data?.canMeetRequestedDate) return 'Vui lòng chọn ngày mong muốn từ ngày giao sớm nhất dự kiến trở đi.'
    if (!acceptTerms) return 'Vui lòng đồng ý điều khoản dịch vụ để đặt hàng.'
    return null
  })()

  return (
    <Box sx={{ minHeight: 'calc(100vh - 72px)', bgcolor: 'background.default' }}>
      <Stack sx={{ p: { xs: 2.5, md: 4 }, maxWidth: 860, mx: 'auto' }} spacing={2.5}>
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
            Bước 1 — chọn cấu hình in · Bước 2 — xem giá in, kiểm tra ngày nhận hàng & nhập địa chỉ
          </Typography>
          {modelQuery.data && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Model: <strong>{modelQuery.data.name}</strong> · {modelQuery.data.fileFormat}
              {modelQuery.data.boundingWidthMm != null && modelQuery.data.boundingDepthMm != null && modelQuery.data.boundingHeightMm != null
                ? ` · ${modelQuery.data.boundingWidthMm.toFixed(0)} × ${modelQuery.data.boundingDepthMm.toFixed(0)} × ${modelQuery.data.boundingHeightMm.toFixed(0)} mm`
                : ''}
            </Typography>
          )}
        </Box>

        {configError && <Alert severity="error">{configError}</Alert>}

        {/* ── Step 1: config ── */}
        <Box sx={{ p: { xs: 2.5, md: 4 }, borderRadius: 3, border: '1px solid #E8EBF2', bgcolor: 'background.paper' }}>
          <Stack spacing={3}>
            <Typography sx={{ fontWeight: 700, color: 'text.primary', fontSize: '1.05rem' }}>Cấu hình in</Typography>

            <FormControl fullWidth>
              <InputLabel>Vật liệu</InputLabel>
              <Select value={material} label="Vật liệu" onChange={(e) => setMaterial(e.target.value)}>
                {MATERIALS.map((m) => (
                  <MenuItem key={m.code} value={m.code}>{m.label} — {m.desc}</MenuItem>
                ))}
              </Select>
            </FormControl>

            {/* Color configuration */}
            <Box>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }} flexWrap="wrap" gap={1}>
                <Typography variant="body2" sx={{ fontWeight: 600, color: 'text.primary' }}>
                  Màu sắc của mô hình
                </Typography>
                {isMultiColorModel && (
                  <Button
                    size="small"
                    variant="text"
                    onClick={() => {
                      const next = detectedRegions.map(r => validColorCode(r.suggestedColorCode))
                      setColors(next)
                      setColor(next[0])
                    }}
                  >
                    Khôi phục màu theo mô hình
                  </Button>
                )}
              </Stack>

              {modelColorsQuery.isLoading ? (
                <Stack direction="row" spacing={1} alignItems="center" sx={{ py: 1 }}>
                  <CircularProgress size={16} />
                  <Typography variant="body2" color="text.secondary">Đang đọc màu sắc của mô hình…</Typography>
                </Stack>
              ) : isMultiColorModel ? (
                <Stack spacing={1.5} sx={{ p: 2, borderRadius: 2, border: '1px solid #E8EBF2', bgcolor: 'rgba(111,85,255,0.03)' }}>
                  <Alert severity="info" sx={{ py: 0.5 }}>
                    Mô hình có <strong>{detectedRegions.length} màu / vùng vật liệu</strong>. Tất cả màu của mô hình được hiển thị đầy đủ bên dưới:
                  </Alert>

                  <Stack direction="row" gap={1} flexWrap="wrap">
                    {detectedRegions.map((region, idx) => {
                      const selectedCode = colors[idx] ?? validColorCode(region.suggestedColorCode)
                      const opt = getColorOption(selectedCode)
                      return (
                        <Chip
                          key={`${region.key}-${idx}`}
                          size="small"
                          variant="outlined"
                          icon={
                            <Box
                              component="span"
                              sx={{
                                width: 12,
                                height: 12,
                                borderRadius: '50%',
                                bgcolor: region.hexColor ?? opt?.hex ?? '#9CA3AF',
                                border: opt?.lightBorder || region.hexColor === '#FFFFFF' ? '1px solid #CBD5E1' : '1px solid rgba(0,0,0,0.12)',
                                ml: 0.75,
                              }}
                            />
                          }
                          label={`Vùng ${idx + 1}: ${getColorLabel(selectedCode)}${region.rawName ? ` (gốc: ${region.rawName})` : ''}`}
                        />
                      )
                    })}
                  </Stack>

                  {detectedRegions.map((region, idx) => {
                    const currentCode = colors[idx] ?? validColorCode(region.suggestedColorCode)
                    const currentOpt = getColorOption(currentCode)
                    return (
                      <Stack
                        key={`${region.key}-${idx}`}
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1.5}
                        alignItems={{ xs: 'stretch', sm: 'center' }}
                        justifyContent="space-between"
                      >
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                          <Box
                            component="span"
                            sx={{
                              width: 16,
                              height: 16,
                              borderRadius: '50%',
                              flexShrink: 0,
                              bgcolor: region.hexColor ?? currentOpt?.hex ?? '#9CA3AF',
                              border: region.hexColor === '#FFFFFF' ? '1px solid #CBD5E1' : '1px solid rgba(0,0,0,0.15)',
                            }}
                          />
                          <Box sx={{ minWidth: 0 }}>
                            <Typography variant="body2" sx={{ fontWeight: 600, color: 'text.primary' }}>
                              Vùng {idx + 1}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {region.rawName ? `Tên gốc: ${region.rawName}` : 'Vùng vật liệu'}
                              {region.hexColor ? ` · ${region.hexColor}` : ''}
                            </Typography>
                          </Box>
                        </Stack>

                        <FormControl size="small" sx={{ minWidth: { xs: '100%', sm: 220 } }}>
                          <InputLabel>Chọn màu in vùng {idx + 1}</InputLabel>
                          <Select
                            value={currentCode}
                            label={`Chọn màu in vùng ${idx + 1}`}
                            onChange={(e) => {
                              const next = detectedRegions.map((r, i) =>
                                i === idx ? e.target.value : (colors[i] ?? validColorCode(r.suggestedColorCode)))
                              setColors(next)
                              setColor(next[0])
                            }}
                          >
                            {COLORS.map((c) => (
                              <MenuItem key={c.code} value={c.code}>
                                <Stack direction="row" spacing={1} alignItems="center">
                                  <Box
                                    component="span"
                                    sx={{
                                      width: 12,
                                      height: 12,
                                      borderRadius: '50%',
                                      bgcolor: c.hex,
                                      border: c.lightBorder ? '1px solid #CBD5E1' : '1px solid rgba(0,0,0,0.12)',
                                    }}
                                  />
                                  <span>{c.label}</span>
                                </Stack>
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                      </Stack>
                    )
                  })}

                  {modelColorsQuery.data?.supportsMultiColor === false && (
                    <Typography variant="caption" color="text.secondary">
                      Lưu ý: Định dạng {modelColorsQuery.data.fileFormat} hiển thị đầy đủ các màu gốc; để máy tự động tách vùng in nhiều màu, vui lòng sử dụng file 3MF có phân vùng vật liệu.
                    </Typography>
                  )}
                </Stack>
              ) : (
                <FormControl fullWidth>
                  <InputLabel>Màu sắc</InputLabel>
                  {modelQuery.data?.fileFormat && !['3MF'].includes(modelQuery.data.fileFormat.toUpperCase()) ? (
                    <Select
                      value={colors[0] ?? color}
                      label="Màu sắc"
                      onChange={(e) => {
                        setColors([e.target.value])
                        setColor(e.target.value)
                      }}
                    >
                      {COLORS.map((c) => (
                        <MenuItem key={c.code} value={c.code}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Box component="span" sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: c.hex, border: c.lightBorder ? '1px solid #CBD5E1' : '1px solid rgba(0,0,0,0.12)' }} />
                            <span>{c.label}</span>
                          </Stack>
                        </MenuItem>
                      ))}
                    </Select>
                  ) : (
                    <Select
                      multiple
                      value={colors}
                      label="Màu sắc"
                      onChange={(e) => {
                        const values = typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value
                        if (values.length) { setColors(values); setColor(values[0]) }
                      }}
                      renderValue={(selected) => (
                        <Stack direction="row" gap={0.75} flexWrap="wrap">
                          {(selected as string[]).map((code, idx) => {
                            const opt = getColorOption(code)
                            return (
                              <Chip
                                key={`${idx}-${code}`}
                                size="small"
                                icon={<Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: opt?.hex ?? '#9CA3AF', border: opt?.lightBorder ? '1px solid #CBD5E1' : '1px solid rgba(0,0,0,0.12)', ml: 0.5 }} />}
                                label={getColorLabel(code)}
                              />
                            )
                          })}
                        </Stack>
                      )}
                    >
                      {COLORS.map((c) => (
                        <MenuItem key={c.code} value={c.code}>
                          <Checkbox checked={colors.includes(c.code)} size="small" />
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Box component="span" sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: c.hex, border: c.lightBorder ? '1px solid #CBD5E1' : '1px solid rgba(0,0,0,0.12)' }} />
                            <span>{c.label}</span>
                          </Stack>
                        </MenuItem>
                      ))}
                    </Select>
                  )}
                </FormControl>
              )}
            </Box>

            <FormControl fullWidth>
              <InputLabel>Kích thước</InputLabel>
              <Select value={sizeCode} label="Kích thước" onChange={e => setSizeCode(e.target.value)}>
                <MenuItem value="ORIGINAL">Giữ kích thước file</MenuItem>
                <MenuItem value="S">S — cạnh lớn nhất 100 mm</MenuItem>
                <MenuItem value="M">M — cạnh lớn nhất 200 mm</MenuItem>
                <MenuItem value="L">L — cạnh lớn nhất 300 mm</MenuItem>
              </Select>
            </FormControl>
            <Typography variant="body2" color="text.secondary">Các cạnh được thay đổi cùng tỷ lệ. Chọn nhiều màu trên một mô hình cần file 3MF có vùng vật liệu riêng; thứ tự màu chọn tương ứng thứ tự vùng vật liệu trong file.</Typography>
            {!isMultiColorModel && colors.length > 1 && <Stack direction="row" gap={1} flexWrap="wrap">{colors.map((c, i) => <Chip key={`${i}-${c}`} label={`Vùng ${i + 1}: ${getColorLabel(c)}`} />)}</Stack>}
            <FormControlLabel control={<Checkbox checked={polishing} onChange={e => setPolishing(e.target.checked)} />} label="Thêm dịch vụ đánh bóng" />

            <Box>
              <Typography variant="body2" sx={{ color: 'text.primary', mb: 0.75 }}>Chất lượng (độ cao lớp)</Typography>
              <RadioGroup row value={layerIndex} onChange={(e) => setLayerIndex(+e.target.value)}>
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

            {/* Section 3: Tech constraints */}
            <TechConstraintsSelector defaultQualityLayerMm={layer.layerMm} onValueChange={setTechConstraints} />

            {/* Section 4: Machine pinning (BR-04/BR-05) */}
            <MachinePinningSelector />

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5} alignItems="center">
              <TextField
                label="Số lượng"
                type="number"
                inputProps={{ min: 1, max: 100 }}
                value={quantity}
                onChange={(e) => setQuantity(Math.min(100, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
                sx={{ width: { xs: '100%', sm: 160 } }}
              />
              <Box sx={{ flex: 1 }} />
              <Button
                variant="contained"
                color="primary"
                size="large"
                onClick={handleGetQuote}
                disabled={createQuote.isPending || modelColorsQuery.isLoading}
                endIcon={createQuote.isPending ? <CircularProgress size={18} color="inherit" /> : <PriceCheckRounded />}
              >
                {createQuote.isPending ? 'Đang phân tích…' : 'Nhận báo giá'}
              </Button>
            </Stack>
          </Stack>
        </Box>

        {/* ── Step 2: quote result + address ── */}
        {quote && (
          <Box ref={quoteResult} sx={{ p: { xs: 2.5, md: 4 }, scrollMarginTop: 100, borderRadius: 3, border: '1px solid rgba(111,85,255,0.32)', bgcolor: 'background.paper' }}>
            <Stack spacing={3}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography sx={{ fontWeight: 800, fontSize: '1.15rem', color: 'text.primary' }}>
                  Báo giá của bạn
                </Typography>
                <Chip
                  label={`${quoteStatusLabels[quote.status]}${expiry ? ` · ${expiry.label}` : ''}`}
                  color={expiry?.expired ? 'error' : quote.status === 'Ready' ? 'success' : 'info'}
                  size="small"
                />
              </Stack>

              <QuotePriceDetails quote={quote} />

              {orderError && <Alert severity="error">{orderError}</Alert>}

              {quote.status === 'Draft' && (
                <Alert severity="info">
                  Báo giá #{quote.id.slice(0, 8)} cho {quote.items.reduce((sum, item) => sum + item.quantity, 0)} sản phẩm đang chờ Ops duyệt.
                  {' '}Sau khi được duyệt, trang sẽ tự cập nhật để bạn tiếp tục đặt hàng. Thời hạn báo giá bắt đầu từ lúc duyệt.
                  <Button size="small" color="inherit" sx={{ display: 'block', mt: 1 }} onClick={() => void quoteStatus.refetch()} disabled={quoteStatus.isFetching}>
                    {quoteStatus.isFetching ? 'Đang cập nhật…' : 'Cập nhật trạng thái'}
                  </Button>
                </Alert>
              )}
              {quoteStatus.isError && <Alert severity="warning">Không cập nhật được trạng thái báo giá. Vui lòng thử cập nhật lại.</Alert>}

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
                <Typography variant="body2" sx={{ color: 'text.primary', mb: 1 }}>Địa chỉ giao hàng</Typography>
                <Stack spacing={2}>
                  <TextField required label="Số nhà, đường" value={street} onChange={(e) => setStreet(e.target.value)} inputProps={{ maxLength: 200 }} fullWidth />
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                    <TextField required label="Phường/Xã" value={ward} onChange={(e) => setWard(e.target.value)} inputProps={{ maxLength: 100 }} fullWidth />
                    <TextField required label="Quận/Huyện" value={district} onChange={(e) => setDistrict(e.target.value)} inputProps={{ maxLength: 100 }} fullWidth />
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                    <TextField required label="Tỉnh/Thành phố" value={city} onChange={(e) => setCity(e.target.value)} inputProps={{ maxLength: 100 }} fullWidth />
                    <TextField label="Mã bưu điện" value={postalCode} onChange={(e) => setPostalCode(e.target.value)} inputProps={{ maxLength: 20 }} sx={{ width: { xs: '100%', sm: 180 } }} />
                  </Stack>
                  <TextField
                    required
                    type="date"
                    label="Ngày giao hàng mong muốn"
                    value={requestedDeliveryDate}
                    onChange={e => setRequestedDeliveryDate(e.target.value)}
                    InputLabelProps={{ shrink: true }}
                    inputProps={{ min: tomorrow }}
                    error={!!requestedDeliveryDate && (requestedDeliveryDate <= today || (delivery.data != null && !delivery.data.canMeetRequestedDate))}
                    helperText={
                      !!requestedDeliveryDate && requestedDeliveryDate <= today
                        ? 'Ngày giao hàng mong muốn phải sau ngày hiện tại.'
                        : delivery.data && requestedDeliveryDate > today && !delivery.data.canMeetRequestedDate
                          ? `Ngày này không khả thi. Vui lòng chọn từ ${fmtDate(delivery.data.earliestDeliveryDate)} trở đi.`
                          : 'Chọn ngày để xem ngay ngày dự kiến nhận hàng dựa trên thời gian sản xuất và vận chuyển.'
                    }
                  />

                  {delivery.isFetching && (
                    <Alert severity="info" icon={<CircularProgress size={16} />} role="status">
                      Đang kiểm tra lịch sản xuất và thời gian vận chuyển…
                    </Alert>
                  )}

                  {delivery.isError && (
                    <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => void delivery.refetch()}>Thử lại</Button>}>
                      {serverMessage(delivery.error, 'Không kiểm tra được lịch giao hàng.')}
                    </Alert>
                  )}

                  {delivery.data && (
                    <Stack spacing={1.25}>
                      {!requestedDeliveryDate ? (
                        <Alert
                          severity="info"
                          action={
                            <Button
                              color="inherit"
                              size="small"
                              onClick={() => setRequestedDeliveryDate(delivery.data!.earliestDeliveryDate)}
                            >
                              Chọn ngày sớm nhất ({fmtDate(delivery.data.earliestDeliveryDate)})
                            </Button>
                          }
                        >
                          Ngày dự kiến có thể nhận hàng sớm nhất: <strong>{fmtDate(delivery.data.earliestDeliveryDate)}</strong>. Hãy chọn ngày giao hàng mong muốn để xác nhận.
                        </Alert>
                      ) : requestedDeliveryDate > today && delivery.data.canMeetRequestedDate ? (
                        <Alert severity="success">
                          Ngày giao hàng khả thi — Ngày dự kiến có thể nhận hàng: <strong>{fmtDate(delivery.data.expectedDeliveryDate ?? delivery.data.promisedDeliveryDate)}</strong>
                          {' '}(sớm nhất có thể: {fmtDate(delivery.data.earliestDeliveryDate)}).
                          {quote.status === 'Draft' ? ' Báo giá đang chờ Ops duyệt trước khi bạn có thể đặt hàng.' : ''}
                        </Alert>
                      ) : (
                        <Alert
                          severity="warning"
                          action={
                            <Button
                              color="inherit"
                              size="small"
                              onClick={() => setRequestedDeliveryDate(delivery.data!.earliestDeliveryDate)}
                            >
                              Chọn ngày sớm nhất ({fmtDate(delivery.data.earliestDeliveryDate)})
                            </Button>
                          }
                        >
                          {delivery.data.feasibilityMessage || `Ngày ${fmtDate(requestedDeliveryDate)} chưa khả thi.`}
                          {' '}Ngày dự kiến có thể nhận hàng sớm nhất: <strong>{fmtDate(delivery.data.earliestDeliveryDate)}</strong>.
                        </Alert>
                      )}

                      <Box sx={{ p: 1.5, borderRadius: 2, border: '1px solid #E8EBF2', bgcolor: 'rgba(111,85,255,0.03)' }}>
                        <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mb: 0.75 }}>
                          CHI TIẾT THỜI GIAN DỰ KIẾN
                        </Typography>
                        <Stack spacing={0.5}>
                          <Typography variant="body2" color="text.secondary">
                            • Thời gian sản xuất ước tính: <strong>{delivery.data.estimatedPrintMinutes ? `${(delivery.data.estimatedPrintMinutes / 60).toFixed(1)} giờ` : 'theo lịch máy'}</strong>
                            {delivery.data.productionCompleteDate ? ` (xong dự kiến ${fmtDate(delivery.data.productionCompleteDate)})` : ''}
                          </Typography>
                          <Typography variant="body2" color="text.secondary">
                            • Vận chuyển xưởng → hub & kiểm tra tại hub: <strong>{(delivery.data.labTransitDays ?? 0) + (delivery.data.hubProcessingDays ?? 1)} ngày</strong>
                            {delivery.data.estimatedHubReadyDate ? ` (sẵn sàng tại hub ${fmtDate(delivery.data.estimatedHubReadyDate)})` : ''}
                          </Typography>
                          <Typography variant="body2" color="text.secondary">
                            • Vận chuyển giao tới khách: <strong>{delivery.data.lastMileDays} ngày</strong>
                            {` → dự kiến nhận sớm nhất ${fmtDate(delivery.data.earliestDeliveryDate)}`}
                          </Typography>
                        </Stack>
                      </Box>
                    </Stack>
                  )}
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

              {orderBlockReason && quote.status !== 'Draft' && <Alert severity="info">{orderBlockReason}</Alert>}
              {!orderBlockReason && delivery.data?.canMeetRequestedDate && (
                <Alert severity="success" sx={{ py: 0.5 }}>
                  Ngày dự kiến có thể nhận hàng: <strong>{fmtDate(delivery.data.expectedDeliveryDate ?? delivery.data.promisedDeliveryDate)}</strong>
                </Alert>
              )}
              <Button
                variant="contained"
                color="primary"
                size="large"
                onClick={handlePlaceOrder}
                disabled={!!orderBlockReason || placeOrder.isPending}
                endIcon={placeOrder.isPending ? <CircularProgress size={18} color="inherit" /> : <ArrowForwardRounded />}
              >
                {placeOrder.isPending ? 'Đang đặt hàng…' : quote.status === 'Draft' ? 'Chờ duyệt báo giá' : quote.status === 'Expired' || expiry?.expired ? 'Báo giá đã hết hạn' : 'Xác nhận đặt hàng'}
              </Button>
            </Stack>
          </Box>
        )}
        {savedQuotes.isError && <Alert severity="warning">Không tải được các báo giá đã lưu.</Alert>}
        {history.length > 0 && (
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 1 }}>Báo giá đã tạo cho model này</Typography>
            {history.map(saved => (
              <Accordion key={saved.id}>
                <AccordionSummary expandIcon={<ExpandMoreRounded />}>
                  <Stack spacing={0.5}>
                    <Typography sx={{ fontWeight: 600 }}>{saved.totalPrice.toLocaleString('vi-VN')} {saved.currency}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {new Date(saved.createdAt).toLocaleString('vi-VN')} · {quoteStatusLabels[saved.status]}
                    </Typography>
                  </Stack>
                </AccordionSummary>
                <AccordionDetails><Stack spacing={2}><QuotePriceDetails quote={saved} />
                  {['Draft', 'Pending', 'Ready'].includes(saved.status) && <Button variant="outlined" onClick={() => { setQuote(saved); setOrderError(null) }}>
                    {saved.status === 'Ready' ? 'Tiếp tục đặt hàng với báo giá này' : 'Theo dõi duyệt báo giá này'}
                  </Button>}
                </Stack></AccordionDetails>
              </Accordion>
            ))}
          </Box>
        )}
      </Stack>
    </Box>
  )
}

const quoteStatusLabels: Record<Quote['status'], string> = {
  Pending: 'Đang tính giá in', Draft: 'Giá in chờ duyệt', Ready: 'Giá in đã duyệt', Expired: 'Hết hiệu lực',
  Converted: 'Đã đặt hàng', Failed: 'Không thể báo giá',
}
