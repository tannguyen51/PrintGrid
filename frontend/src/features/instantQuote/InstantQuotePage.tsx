import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, CircularProgress, FormControlLabel, Radio, RadioGroup, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { BoltRounded, CloudUploadOutlined, InsertDriveFileOutlined, LockOpenRounded } from '@mui/icons-material'
import { apiClient } from '../../shared/api/apiClient'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { ModelViewer } from '../../shared/components/ModelViewer'
import { landingCardSx } from '../../shared/components/StatusChip'
import { landing, PillButton } from '../../shared/theme/landing'
import { useAuth } from '../../app/AuthContext'
import { AuthDialog, type AuthMode } from '../auth/components/AuthDialog'
import { PageHeading, PublicPage } from '../public/PublicLayout'
import { formatVnd } from '../pricing/pricingTypes'
import { INFILL_OPTIONS, QUALITY_GRADES } from '../quotes/quoteTypes'
import { setPendingUpload } from './pendingUpload'

const ACCEPTED = ['stl', 'obj', '3mf', 'glb']
const MAX_BYTES = 50 * 1024 * 1024
const PREVIEW_MAX_BYTES = 20 * 1024 * 1024

interface PriceRange { from: number; to: number; currency: string }
interface InstantQuoteMaterial {
  code: string; name: string; description?: string | null; isPremium: boolean
  estimatedGrams: number; estimatedPrintMinutes: number; unitPrice: PriceRange; totalPrice: PriceRange
}
interface InstantQuoteResponse {
  fileName: string; fileFormat: string
  widthMm: number; depthMm: number; heightMm: number; volumeCm3: number
  fitsNetwork: boolean; warnings: string[]
  estimate: { pricingVersion: string; layerHeightMm: number; infillPercent: number; quantity: number; materials: InstantQuoteMaterial[] }
}
interface Settings { layerHeightMm: number; infillPercent: number; quantity: number }

const range = (value: PriceRange) => `${formatVnd(value.from)} – ${formatVnd(value.to)}`
const duration = (minutes: number) => minutes >= 60 ? `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút` : `${minutes} phút`

function extensionOf(name: string) {
  return (name.split('.').pop() ?? '').toLowerCase()
}

/**
 * Guest instant quote: drop a file and see a reference price per material without an account.
 * The server analyses the file in memory and stores nothing. Signing in from here keeps the file,
 * so saving it to the library for the binding slicer quote is one more click.
 */
export default function InstantQuotePage() {
  const navigate = useNavigate()
  const { isAuthenticated, user } = useAuth()
  const isCustomer = isAuthenticated && (user?.roles?.includes('Customer') ?? false)
  const [authMode, setAuthMode] = useState<AuthMode | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [settings, setSettings] = useState<Settings>({ layerHeightMm: 0.2, infillPercent: 30, quantity: 1 })
  const [quantityText, setQuantityText] = useState('1')
  const [result, setResult] = useState<{ response: InstantQuoteResponse; settings: Settings; file: File } | null>(null)

  const format = file ? extensionOf(file.name).toUpperCase() : ''
  const previewUrl = useMemo(() => file && file.size <= PREVIEW_MAX_BYTES ? URL.createObjectURL(file) : null, [file])
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const estimate = useMutation({
    mutationFn: async ({ file: chosen, settings: chosenSettings }: { file: File; settings: Settings }) => {
      const form = new FormData()
      form.append('file', chosen)
      form.append('layerHeightMm', String(chosenSettings.layerHeightMm))
      form.append('infillPercent', String(chosenSettings.infillPercent))
      form.append('quantity', String(chosenSettings.quantity))
      return (await apiClient.post<InstantQuoteResponse>('/public/instant-quote', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })).data
    },
    onSuccess: (response, variables) => setResult({ response, ...variables }),
  })

  function choose(next: File | null) {
    setFileError(null)
    estimate.reset()
    setResult(null)
    if (!next) { setFile(null); return }
    if (!ACCEPTED.includes(extensionOf(next.name))) { setFile(null); setFileError('Chỉ chấp nhận file STL, OBJ, 3MF hoặc GLB.'); return }
    if (next.size > MAX_BYTES) { setFile(null); setFileError('Báo giá nhanh nhận file tối đa 50 MiB. Hãy đăng nhập để tải file lớn hơn.'); return }
    setFile(next)
    estimate.mutate({ file: next, settings })
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    choose(event.dataTransfer.files?.[0] ?? null)
  }

  const stale = !!result && (result.file !== file || JSON.stringify(result.settings) !== JSON.stringify(settings))
  const response = result?.response
  const cheapest = response?.estimate.materials[0]

  function continueToOrder() {
    if (!file) return
    const grade = QUALITY_GRADES.find(item => item.layerMm === settings.layerHeightMm)
    setPendingUpload({
      file,
      requirements: {
        quantity: String(settings.quantity),
        dimensions: response ? `Giữ nguyên file: ${response.widthMm} × ${response.depthMm} × ${response.heightMm} mm` : '',
        finish: grade ? `Chất lượng ${grade.label} (${grade.layerMm} mm), infill ${settings.infillPercent}%` : '',
      },
    })
    navigate('/models')
  }

  return <PublicPage>
    <PageHeading eyebrow="Báo giá nhanh" title="Tải file, xem giá ngay"
      description="Không cần tài khoản. File được phân tích tức thì và không lưu lại trên hệ thống; bạn chỉ cần đăng nhập khi muốn đặt in." />

    <Box sx={{ display: 'grid', gap: 3, alignItems: 'start', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,5fr) minmax(0,6fr)' } }}>
      <Stack spacing={2.5} sx={{ ...landingCardSx, p: { xs: 2.5, md: 3 } }}>
        <Box role="button" tabIndex={0} aria-label="Chọn hoặc kéo thả file model 3D"
          onClick={() => input.current?.click()} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') input.current?.click() }}
          onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={onDrop}
          sx={{ cursor: 'pointer', borderRadius: 3, border: '2px dashed', borderColor: dragging ? 'primary.main' : 'divider',
            bgcolor: dragging ? 'rgba(111,85,255,0.06)' : '#FAF9FF', p: 3, textAlign: 'center', transition: 'all 160ms ease',
            '&:hover, &:focus-visible': { borderColor: 'primary.main', outline: 'none' } }}>
          <input ref={input} hidden type="file" accept=".stl,.obj,.3mf,.glb" onChange={event => { choose(event.target.files?.[0] ?? null); event.target.value = '' }} />
          {file ? <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="center">
            <InsertDriveFileOutlined color="primary" />
            <Box textAlign="left"><Typography fontWeight={700} sx={{ wordBreak: 'break-all' }}>{file.name}</Typography>
              <Typography variant="caption" color="text.secondary">{(file.size / 1024 / 1024).toFixed(2)} MB · bấm để đổi file</Typography></Box>
          </Stack> : <Stack spacing={1} alignItems="center">
            <CloudUploadOutlined sx={{ fontSize: 40, color: 'primary.main' }} />
            <Typography fontWeight={700}>Kéo thả file vào đây hoặc bấm để chọn</Typography>
            <Typography variant="body2" color="text.secondary">STL, OBJ, 3MF, GLB · tối đa 50 MB</Typography>
          </Stack>}
        </Box>
        {fileError && <Alert severity="error">{fileError}</Alert>}
        {previewUrl && <Box sx={{ height: 280, borderRadius: 3, overflow: 'hidden', position: 'relative' }}>
          <ModelViewer url={previewUrl} format={format} fit height="100%" showColorLegend={false} />
        </Box>}

        <Box>
          <Typography variant="body2" fontWeight={700} mb={.75}>Chất lượng (độ cao lớp)</Typography>
          <RadioGroup row value={settings.layerHeightMm} onChange={event => setSettings(value => ({ ...value, layerHeightMm: Number(event.target.value) }))}>
            {QUALITY_GRADES.map(grade => <FormControlLabel key={grade.layerMm} value={grade.layerMm} control={<Radio size="small" />}
              label={<Typography variant="body2">{grade.label} · {grade.layerMm} mm</Typography>} />)}
          </RadioGroup>
        </Box>
        <Box>
          <Typography variant="body2" fontWeight={700} mb={.75}>Mật độ infill</Typography>
          <Stack direction="row" spacing={1}>{INFILL_OPTIONS.map(value => <Chip key={value} label={`${value}%`} clickable
            color={settings.infillPercent === value ? 'primary' : 'default'} variant={settings.infillPercent === value ? 'filled' : 'outlined'}
            onClick={() => setSettings(current => ({ ...current, infillPercent: value }))} />)}</Stack>
        </Box>
        <TextField label="Số lượng" type="number" size="small" value={quantityText} sx={{ maxWidth: 160 }}
          inputProps={{ min: 1, max: 100 }}
          onChange={event => {
            setQuantityText(event.target.value)
            const value = Number(event.target.value)
            if (Number.isInteger(value) && value >= 1 && value <= 100) setSettings(current => ({ ...current, quantity: value }))
          }}
          error={!(Number.isInteger(Number(quantityText)) && Number(quantityText) >= 1 && Number(quantityText) <= 100)}
          helperText="Từ 1 đến 100" />
        <PillButton disabled={!file || estimate.isPending} onClick={() => file && estimate.mutate({ file, settings })}
          startIcon={estimate.isPending ? <CircularProgress size={18} color="inherit" /> : <BoltRounded />}>
          {estimate.isPending ? 'Đang phân tích file…' : stale ? 'Tính lại giá' : 'Xem giá'}
        </PillButton>
      </Stack>

      <Stack spacing={2.5} sx={{ ...landingCardSx, p: { xs: 2.5, md: 3 }, minHeight: 320 }} aria-live="polite">
        <Typography component="h2" fontWeight={800} fontSize="1.2rem" color={landing.text}>Giá tham khảo</Typography>
        {estimate.isError && <Alert severity="error">{getApiErrorMessage(estimate.error, 'Không phân tích được file. Vui lòng thử lại.')}</Alert>}
        {!response && !estimate.isPending && !estimate.isError && <Stack alignItems="center" justifyContent="center" spacing={1} sx={{ py: 6, textAlign: 'center', color: 'text.secondary' }}>
          <BoltRounded sx={{ fontSize: 44, color: 'primary.main' }} />
          <Typography fontWeight={650} color="text.primary">Chọn file để xem giá theo từng vật liệu</Typography>
          <Typography variant="body2" sx={{ maxWidth: 380 }}>Kích thước, thể tích, thời gian in và khoảng giá được tính ngay trên bảng giá đang áp dụng.</Typography>
        </Stack>}
        {estimate.isPending && !response && <Stack alignItems="center" sx={{ py: 6 }}><CircularProgress /></Stack>}
        {response && <>
          {stale && <Alert severity="info">Bạn vừa đổi file hoặc tùy chọn. Bấm “Tính lại giá” để cập nhật.</Alert>}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip label={`${response.widthMm} × ${response.depthMm} × ${response.heightMm} mm`} />
            <Chip label={`${response.volumeCm3.toLocaleString('vi-VN')} cm³`} />
            <Chip label={`× ${result!.settings.quantity} sản phẩm`} />
          </Stack>
          {response.warnings.map(warning => <Alert key={warning} severity="warning">{warning}</Alert>)}
          {cheapest && <Box sx={{ p: 2, borderRadius: 2.5, bgcolor: 'rgba(111,85,255,0.06)' }}>
            <Typography variant="body2" color="text.secondary">Rẻ nhất với {cheapest.name}</Typography>
            <Typography fontWeight={800} fontSize="1.6rem" color="primary.main">{range(cheapest.totalPrice)}</Typography>
            <Typography variant="caption" color="text.secondary">cho {result!.settings.quantity} sản phẩm · khoảng {duration(cheapest.estimatedPrintMinutes)} in mỗi sản phẩm</Typography>
          </Box>}
          <TableContainer><Table size="small" aria-label="Giá tham khảo theo vật liệu">
            <TableHead><TableRow><TableCell>Vật liệu</TableCell><TableCell align="right">Khối lượng</TableCell><TableCell align="right">Đơn giá</TableCell><TableCell align="right">Tổng</TableCell></TableRow></TableHead>
            <TableBody>{response.estimate.materials.map(material => <TableRow key={material.code}>
              <TableCell><Typography variant="body2" fontWeight={700}>{material.name}{material.isPremium && <Chip size="small" label="Cao cấp" sx={{ ml: 1 }} />}</Typography>
                {material.description && <Typography variant="caption" color="text.secondary">{material.description}</Typography>}</TableCell>
              <TableCell align="right">{material.estimatedGrams.toLocaleString('vi-VN')} g</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{range(material.unitPrice)}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{range(material.totalPrice)}</TableCell>
            </TableRow>)}</TableBody>
          </Table></TableContainer>
          <Typography variant="caption" color="text.secondary">
            Giá tham khảo theo bảng giá {response.estimate.pricingVersion}, chưa gồm đánh bóng, in nhiều màu và phí vận chuyển.
            Giá chính thức được tính bằng slicer sau khi bạn lưu model và file được duyệt nội dung.
          </Typography>
          {isCustomer
            ? <PillButton onClick={continueToOrder} startIcon={<LockOpenRounded />}>Lưu model này & lấy báo giá chính thức</PillButton>
            : !isAuthenticated && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
              <PillButton onClick={() => setAuthMode('register')}>Đăng ký để đặt in</PillButton>
              <Button onClick={() => setAuthMode('login')}>Tôi đã có tài khoản</Button>
              <Typography variant="caption" color="text.secondary">File vẫn được giữ sau khi bạn đăng nhập.</Typography>
            </Stack>}
        </>}
      </Stack>
    </Box>

    <AuthDialog open={authMode !== null} mode={authMode ?? 'login'} onClose={() => setAuthMode(null)} onSwitchMode={setAuthMode} />
  </PublicPage>
}
