import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  InputAdornment,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { InsertDriveFileRounded, SendRounded, SaveRounded, UploadFileRounded } from '@mui/icons-material'
import type { ThreeDModel } from '../modelTypes'
import { modelSchema, type ModelFormValues } from '../modelSchema'
import { ModelViewer } from '../../../shared/components/ModelViewer'
import type { ModelUploadProgress } from '../useModels'
import { usePrintingCatalog } from '../../../shared/usePrintingCatalog'
import { catalogColors } from '../../../shared/materialCatalog'

/** Formats the in-browser viewer can render — 3MF is unzipped by three's 3MFLoader. */
const PREVIEWABLE_FORMATS = ['STL', 'OBJ', 'GLB', 'GLTF', '3MF']
const ACCEPTED_EXTENSIONS = ['stl', 'obj', '3mf', 'glb']
const MAX_AUTO_PREVIEW_BYTES = 20 * 1024 * 1024
const MAX_FILE_BYTES = 100 * 1024 * 1024
const MAX_QUANTITY = 100_000
const ADVISE = 'Cần Ops tư vấn'
const PURPOSES = [
  'Mô hình trưng bày',
  'Chi tiết lắp ráp / cơ khí',
  'Nguyên mẫu sản phẩm (prototype)',
  'Quà tặng / đồ trang trí',
  'Học tập / nghiên cứu',
]

/**
 * The request form ("phiếu yêu cầu") Ops reviews before quoting. It is sent as the model
 * description, one "label: value" line per field, so Ops reads it as plain text.
 */
const LABELS = {
  purpose: 'Mục đích sử dụng',
  quantity: 'Số lượng sản phẩm',
  dimensions: 'Kích thước và đơn vị',
  material: 'Vật liệu mong muốn',
  color: 'Màu sắc',
  finish: 'Bề mặt và yêu cầu kỹ thuật',
  delivery: 'Thời gian mong muốn',
  notes: 'Ghi chú bổ sung',
} as const

interface RequestForm {
  purpose: string
  quantity: string
  dimensionMode: 'keep' | 'custom'
  /** What "keep the file's size" means, e.g. measured by the instant quote. */
  keepNote: string
  dimensions: string
  material: string
  color: string
  finish: string
  deliveryMode: 'flexible' | 'deadline'
  deadline: string
}
type RequestErrors = Partial<Record<keyof RequestForm | 'file' | 'name', string>>

interface ModelFormDialogProps {
  open: boolean
  onClose: () => void
  editing: ThreeDModel | null
  onSubmit: (values: ModelFormValues, file?: File) => Promise<void>
  submitting: boolean
  uploadProgress?: ModelUploadProgress | null
  error?: string | null
  /** Create mode: a file chosen elsewhere (guest instant quote), selected as if picked here. */
  initialFile?: File | null
  /** Create mode: pre-filled request fields (quantity, dimensions, finish) from the instant quote. */
  initialRequirements?: Record<string, string>
}

function defaultsFor(editing: ThreeDModel | null): ModelFormValues {
  if (editing) {
    return {
      name: editing.name,
      description: editing.description ?? '',
      fileName: editing.fileName,
      fileFormat: editing.fileFormat,
      sizeBytes: editing.sizeBytes,
      tags: editing.tags.join(', '),
    }
  }
  return { name: '', description: '', fileName: '', fileFormat: 'STL', sizeBytes: 0, tags: '' }
}

function initialRequest(prefill?: Record<string, string>): RequestForm {
  const dims = prefill?.dimensions?.trim() ?? ''
  const keep = !dims || /^giữ nguyên/i.test(dims)
  return {
    purpose: prefill?.purpose ?? '',
    quantity: prefill?.quantity ?? '1',
    dimensionMode: keep ? 'keep' : 'custom',
    keepNote: keep ? dims : '',
    dimensions: keep ? '' : dims,
    material: prefill?.material ?? '',
    color: prefill?.color ?? '',
    finish: prefill?.finish ?? '',
    deliveryMode: 'flexible',
    deadline: '',
  }
}

function tomorrowIso() {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} KB`

function validateRequest(r: RequestForm): RequestErrors {
  const errors: RequestErrors = {}
  if (!r.purpose.trim()) errors.purpose = 'Chọn hoặc nhập mục đích sử dụng.'
  const qty = r.quantity.trim()
  if (!/^[1-9]\d*$/.test(qty) || Number(qty) > MAX_QUANTITY) errors.quantity = `Nhập số nguyên từ 1 đến ${MAX_QUANTITY.toLocaleString('vi-VN')}.`
  if (r.dimensionMode === 'custom' && !r.dimensions.trim()) errors.dimensions = 'Nhập kích thước mong muốn.'
  if (!r.material.trim()) errors.material = `Chọn vật liệu, hoặc chọn “${ADVISE}”.`
  if (!r.color.trim()) errors.color = `Chọn màu, hoặc chọn “${ADVISE}”.`
  if (r.deliveryMode === 'deadline' && (!r.deadline || r.deadline < tomorrowIso())) errors.deadline = 'Chọn một ngày từ ngày mai trở đi.'
  return errors
}

function composeDescription(r: RequestForm, notes: string) {
  const deadline = r.deadline ? new Date(`${r.deadline}T00:00:00`).toLocaleDateString('vi-VN') : ''
  const lines: [string, string][] = [
    [LABELS.purpose, r.purpose.trim()],
    [LABELS.quantity, r.quantity.trim()],
    [LABELS.dimensions, r.dimensionMode === 'keep'
      ? (r.keepNote || 'Giữ nguyên kích thước theo file (mm)')
      : `Tùy chỉnh: ${r.dimensions.trim()} (mm)`],
    [LABELS.material, r.material.trim()],
    [LABELS.color, r.color.trim()],
    [LABELS.finish, r.finish.trim() || 'Không yêu cầu thêm'],
    [LABELS.delivery, r.deliveryMode === 'flexible' ? 'Linh hoạt' : `Cần nhận trước ngày ${deadline}`],
    [LABELS.notes, notes.trim() || 'Không có'],
  ]
  return lines.map(([label, value]) => `${label}: ${value}`).join('\n')
}

function Section({ step, title, caption, children }: { step: number; title: string; caption?: string; children: ReactNode }) {
  return <Box component="section">
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.75 }}>
      <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'primary.main', color: 'primary.contrastText', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>{step}</Box>
      <Box>
        <Typography sx={{ fontSize: 14, fontWeight: 700, lineHeight: 1.3 }}>{title}</Typography>
        {caption && <Typography variant="caption" color="text.secondary">{caption}</Typography>}
      </Box>
    </Stack>
    {children}
  </Box>
}

const twoColumns = { display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', sm: 'repeat(2, minmax(0,1fr))' } }

/**
 * Create / edit dialog for a 3D model.
 * - Create mode: upload a real STL/OBJ/3MF/GLB file plus a structured request form for Ops review.
 * - Edit mode: edit metadata only.
 */
export function ModelFormDialog({ open, onClose, editing, onSubmit, submitting, uploadProgress, error, initialFile, initialRequirements }: ModelFormDialogProps) {
  const [request, setRequest] = useState<RequestForm>(() => initialRequest(initialRequirements))
  const [requestErrors, setRequestErrors] = useState<RequestErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const isCreate = !editing

  const catalog = usePrintingCatalog()
  const materialOptions = useMemo(() => [ADVISE, ...new Set((catalog.data?.materials ?? [])
    .filter(m => m.isOrderable).map(m => m.name))], [catalog.data])
  const colors = useMemo(() => catalogColors(catalog.data?.colors ?? []), [catalog.data])
  const colorOptions = useMemo(() => [ADVISE, ...colors.map(c => c.label)], [colors])

  const update = <K extends keyof RequestForm>(key: K, value: RequestForm[K]) => {
    setRequest(current => ({ ...current, [key]: value }))
    setRequestErrors(current => (current[key] ? { ...current, [key]: undefined } : current))
  }

  // Preview the picked file locally (blob URL) before it is uploaded.
  const previewFormat = file ? (file.name.split('.').pop() ?? '').toUpperCase() : ''
  const previewable = PREVIEWABLE_FORMATS.includes(previewFormat) && Boolean(file && file.size <= MAX_AUTO_PREVIEW_BYTES)

  useEffect(() => {
    if (!file || !previewable) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file, previewable])

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<ModelFormValues>({
    resolver: zodResolver(modelSchema),
    defaultValues: defaultsFor(editing),
  })

  useEffect(() => {
    if (open) reset(defaultsFor(editing))
    // File and request state reset via the dialog `key` prop on each open.
  }, [open, editing, reset])

  function handleFileChange(next: File | null) {
    setFileError(null)
    if (next) {
      const extension = next.name.split('.').pop()?.toLowerCase()
      if (!extension || !ACCEPTED_EXTENSIONS.includes(extension)) {
        setFileError('Chỉ chấp nhận file STL, OBJ, 3MF hoặc GLB.')
        return
      }
      if (next.size > MAX_FILE_BYTES) {
        setFileError('File vượt giới hạn 100 MB.')
        return
      }
    }
    setFile(next)
    setRequestErrors(current => ({ ...current, file: undefined }))
    if (next && isCreate) {
      // Auto-fill name + fileName + format from the chosen file.
      setValue('name', next.name.replace(/\.(stl|obj|3mf|glb)$/i, ''), { shouldValidate: true })
      setValue('fileName', next.name, { shouldValidate: true })
      setValue('fileFormat', (next.name.split('.').pop() ?? 'STL').toUpperCase(), { shouldValidate: true })
      setValue('sizeBytes', next.size, { shouldValidate: true })
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    if (!submitting) handleFileChange(event.dataTransfer.files?.[0] ?? null)
  }

  // Select a handed-over file once, after the form reset above has run for this opening.
  const initialFileApplied = useRef(false)
  useEffect(() => {
    if (!open || !initialFile || editing || initialFileApplied.current) return
    initialFileApplied.current = true
    handleFileChange(initialFile)
    // handleFileChange only reads stable form setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFile, editing])

  const submit = handleSubmit(async (values: ModelFormValues) => {
    if (!isCreate) {
      await onSubmit(values, file ?? undefined)
      return
    }
    const found = validateRequest(request)
    if (!file) found.file = 'Hãy chọn file model để gửi.'
    setRequestErrors(found)
    if (Object.values(found).some(Boolean)) {
      setSubmitError('Vui lòng kiểm tra lại các mục được đánh dấu.')
      return
    }
    const description = composeDescription(request, values.description ?? '')
    if (description.length > 2000) {
      setSubmitError('Nội dung phiếu yêu cầu tối đa 2000 ký tự. Vui lòng rút gọn ghi chú.')
      return
    }
    setSubmitError(null)
    await onSubmit({ ...values, description }, file ?? undefined)
  }, () => {
    if (isCreate) setRequestErrors({ ...validateRequest(request), ...(file ? {} : { file: 'Hãy chọn file model để gửi.' }) })
  })

  const uploadBlock = submitting && isCreate && uploadProgress != null && (
    <Box role="status" aria-label={`Đang tải lên ${uploadProgress.percent}%`}>
      <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
        <Typography variant="body2" fontWeight={700}>Đang tải file lên</Typography>
        <Typography variant="body2" color="text.secondary">
          {(uploadProgress.loaded / 1024 / 1024).toFixed(1)}
          {uploadProgress.total ? ` / ${(uploadProgress.total / 1024 / 1024).toFixed(1)} MB` : ' MB'}
          {` (${uploadProgress.percent}%)`}
        </Typography>
      </Stack>
      <Box sx={{ height: 8, borderRadius: 999, bgcolor: 'background.secondary', overflow: 'hidden' }}>
        <Box sx={{ width: `${uploadProgress.percent}%`, height: '100%', borderRadius: 'inherit', background: 'linear-gradient(90deg, #6F55FF, #FFB347)', transition: 'width 120ms ease' }} />
      </Box>
      {uploadProgress.percent >= 100 && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>Đã gửi xong, đang lưu file…</Typography>}
    </Box>
  )

  const tagsField = (
    <TextField
      label="Thẻ phân loại"
      placeholder="VD: trang-tri, qua-tang"
      fullWidth
      disabled={submitting}
      {...register('tags')}
      error={Boolean(errors.tags)}
      helperText={errors.tags?.message ?? 'Không bắt buộc. Giúp bạn tìm lại model trong thư viện; cách nhau bằng dấu phẩy.'}
    />
  )

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} fullWidth maxWidth={isCreate ? 'md' : 'sm'} scroll="paper"
      PaperProps={{ sx: { bgcolor: 'background.paper', backgroundImage: 'none', border: '1px solid #E8EBF2' } }}>
      <DialogTitle sx={{ color: 'text.primary', pb: 1 }}>
        <Typography component="span" sx={{ display: 'block', fontSize: 18, fontWeight: 750 }}>
          {editing ? 'Sửa phiếu yêu cầu' : 'Gửi model và phiếu yêu cầu in'}
        </Typography>
        {isCreate && <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          Ops sẽ xem xét file và yêu cầu của bạn, sau đó bạn tiếp tục chọn cấu hình và nhận báo giá.
        </Typography>}
      </DialogTitle>
      <DialogContent dividers>
        <Box component="form" id="model-form" onSubmit={submit} noValidate>
          {isCreate ? (
            <Stack spacing={3.5} sx={{ py: 1 }}>
              {error && <Alert severity="error">{error}</Alert>}
              {submitError && <Alert severity="error" onClose={() => setSubmitError(null)}>{submitError}</Alert>}
              {uploadBlock}

              <Section step={1} title="File model" caption="STL, OBJ, 3MF hoặc GLB · tối đa 100 MB">
                <input ref={fileInput} type="file" accept=".stl,.obj,.3mf,.glb" hidden
                  onChange={e => { handleFileChange(e.target.files?.[0] ?? null); e.target.value = '' }} />
                {!file ? (
                  <Box role="button" tabIndex={0} aria-label="Chọn hoặc kéo thả file model 3D"
                    onClick={() => !submitting && fileInput.current?.click()}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.current?.click() } }}
                    onDragOver={e => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={onDrop}
                    sx={{
                      cursor: 'pointer', borderRadius: 2, border: '2px dashed', p: 3.5, textAlign: 'center', transition: 'all 120ms ease',
                      borderColor: requestErrors.file || fileError ? 'error.main' : dragging ? 'primary.main' : 'divider',
                      bgcolor: dragging ? 'action.hover' : 'transparent', '&:hover': { borderColor: 'primary.main' },
                    }}>
                    <UploadFileRounded sx={{ fontSize: 34, color: 'primary.main' }} />
                    <Typography sx={{ fontWeight: 650, mt: 1 }}>Kéo thả file vào đây hoặc bấm để chọn</Typography>
                    <Typography variant="body2" color="text.secondary">File được phân tích hình học tự động sau khi tải lên.</Typography>
                  </Box>
                ) : (
                  <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, overflow: 'hidden' }}>
                    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 1.5 }}>
                      <InsertDriveFileRounded color="primary" />
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography sx={{ fontWeight: 650, fontSize: 14 }} noWrap title={file.name}>{file.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{formatBytes(file.size)}</Typography>
                      </Box>
                      <Chip size="small" label={previewFormat} variant="outlined" />
                      <Button size="small" onClick={() => fileInput.current?.click()} disabled={submitting}>Đổi file</Button>
                    </Stack>
                    {previewable && previewUrl ? (
                      <Box sx={{ height: 240, borderTop: '1px solid', borderColor: 'divider' }}>
                        <ModelViewer url={previewUrl} format={previewFormat} fit height={240} background="#F5F2FF" />
                      </Box>
                    ) : (
                      <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, pb: 1.5 }}>
                        {file.size > MAX_AUTO_PREVIEW_BYTES
                          ? 'File lớn nên không xem trước trong trình duyệt; file vẫn được tải lên và phân tích bình thường.'
                          : `Định dạng ${previewFormat || 'này'} chưa xem trước được; file vẫn được tải lên và phân tích bình thường.`}
                      </Typography>
                    )}
                  </Box>
                )}
                {(fileError || requestErrors.file) && <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.75 }}>{fileError ?? requestErrors.file}</Typography>}
                <TextField label="Tên model" required fullWidth sx={{ mt: 2 }} disabled={submitting}
                  placeholder="Tự điền theo tên file" slotProps={{ inputLabel: { shrink: true } }}
                  {...register('name')} error={Boolean(errors.name)}
                  helperText={errors.name?.message ?? 'Tên hiển thị trong thư viện model của bạn, có thể sửa.'} />
              </Section>

              <Section step={2} title="Thông tin sản phẩm">
                <Box sx={twoColumns}>
                  <Autocomplete freeSolo options={PURPOSES} inputValue={request.purpose} disabled={submitting}
                    onInputChange={(_, value) => update('purpose', value)}
                    renderInput={params => <TextField {...params} required label={LABELS.purpose}
                      placeholder="Chọn hoặc tự nhập" error={Boolean(requestErrors.purpose)} helperText={requestErrors.purpose ?? ' '} />} />
                  <TextField label={LABELS.quantity} required type="number" value={request.quantity} disabled={submitting}
                    onChange={e => update('quantity', e.target.value)}
                    slotProps={{ htmlInput: { min: 1, max: MAX_QUANTITY, step: 1, inputMode: 'numeric' }, input: { endAdornment: <InputAdornment position="end">sản phẩm</InputAdornment> } }}
                    error={Boolean(requestErrors.quantity)} helperText={requestErrors.quantity ?? ' '} />
                </Box>
                <Box sx={{ mt: 0.5 }}>
                  <Typography variant="body2" fontWeight={600} sx={{ mb: 0.5 }}>Kích thước *</Typography>
                  <RadioGroup row value={request.dimensionMode} onChange={e => update('dimensionMode', e.target.value as RequestForm['dimensionMode'])}>
                    <FormControlLabel value="keep" control={<Radio size="small" />} label="Giữ nguyên theo file" disabled={submitting} />
                    <FormControlLabel value="custom" control={<Radio size="small" />} label="Thay đổi kích thước" disabled={submitting} />
                  </RadioGroup>
                  {request.dimensionMode === 'keep' && request.keepNote && (
                    <Typography variant="caption" color="text.secondary">{request.keepNote}</Typography>
                  )}
                  {request.dimensionMode === 'custom' && (
                    <TextField fullWidth sx={{ mt: 1 }} label="Kích thước mong muốn" required value={request.dimensions} disabled={submitting}
                      placeholder="VD: 120 × 80 × 45, hoặc phóng to 150%" onChange={e => update('dimensions', e.target.value)}
                      slotProps={{ htmlInput: { maxLength: 200 }, input: { endAdornment: <InputAdornment position="end">mm</InputAdornment> } }}
                      error={Boolean(requestErrors.dimensions)} helperText={requestErrors.dimensions ?? 'Dài × rộng × cao, đơn vị mm.'} />
                  )}
                </Box>
              </Section>

              <Section step={3} title="Vật liệu và hoàn thiện" caption={`Chưa chắc chắn? Chọn “${ADVISE}”, Ops sẽ đề xuất phù hợp với mục đích sử dụng.`}>
                <Box sx={twoColumns}>
                  <Autocomplete freeSolo options={materialOptions} inputValue={request.material} disabled={submitting}
                    loading={catalog.isLoading} onInputChange={(_, value) => update('material', value)}
                    renderInput={params => <TextField {...params} required label={LABELS.material}
                      placeholder="VD: PLA tiêu chuẩn" error={Boolean(requestErrors.material)} helperText={requestErrors.material ?? ' '} />} />
                  <Autocomplete freeSolo options={colorOptions} inputValue={request.color} disabled={submitting}
                    onInputChange={(_, value) => update('color', value)}
                    renderOption={({ key, ...props }, option) => {
                      const hex = colors.find(c => c.label === option)?.hex
                      return <Box component="li" key={key} {...props} sx={{ gap: 1.25 }}>
                        {hex && <Box sx={{ width: 14, height: 14, borderRadius: '50%', bgcolor: hex, border: '1px solid', borderColor: 'divider', flexShrink: 0 }} />}
                        {option}
                      </Box>
                    }}
                    renderInput={params => <TextField {...params} required label={LABELS.color}
                      placeholder="VD: Trắng" error={Boolean(requestErrors.color)} helperText={requestErrors.color ?? ' '} />} />
                </Box>
                <TextField fullWidth label="Bề mặt và yêu cầu kỹ thuật" value={request.finish} disabled={submitting}
                  placeholder="VD: bề mặt mịn, dung sai lắp ráp ±0,2 mm, chịu nhiệt…" multiline minRows={2}
                  onChange={e => update('finish', e.target.value)} slotProps={{ htmlInput: { maxLength: 400 } }}
                  helperText="Không bắt buộc." />
              </Section>

              <Section step={4} title="Thời gian và ghi chú">
                <RadioGroup row value={request.deliveryMode} onChange={e => update('deliveryMode', e.target.value as RequestForm['deliveryMode'])}>
                  <FormControlLabel value="flexible" control={<Radio size="small" />} label="Linh hoạt" disabled={submitting} />
                  <FormControlLabel value="deadline" control={<Radio size="small" />} label="Cần nhận trước một ngày cụ thể" disabled={submitting} />
                </RadioGroup>
                {request.deliveryMode === 'deadline' && (
                  <TextField type="date" label="Ngày cần nhận" required value={request.deadline} disabled={submitting}
                    onChange={e => update('deadline', e.target.value)} sx={{ mt: 1, width: { xs: '100%', sm: 260 } }}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: tomorrowIso() } }}
                    error={Boolean(requestErrors.deadline)} helperText={requestErrors.deadline ?? 'Ngày cam kết chính xác sẽ có trong báo giá.'} />
                )}
                <Stack spacing={2} sx={{ mt: 2 }}>
                  <TextField label="Ghi chú cho Ops" placeholder="Thông tin khác Ops cần biết khi xem xét model…" fullWidth multiline minRows={3}
                    disabled={submitting} {...register('description')} error={Boolean(errors.description)}
                    helperText={errors.description?.message ?? 'Không bắt buộc.'} />
                  {tagsField}
                </Stack>
              </Section>
            </Stack>
          ) : (
            <Stack spacing={2} sx={{ py: 1 }}>
              {error && <Alert severity="error">{error}</Alert>}
              <Alert severity="info">Thay đổi nội dung yêu cầu sẽ gửi lại phiếu cho Ops duyệt.</Alert>
              <TextField label="Tên model" fullWidth autoFocus {...register('name')}
                error={Boolean(errors.name)} helperText={errors.name?.message} />
              <TextField label="Nội dung phiếu yêu cầu" fullWidth multiline minRows={6} {...register('description')}
                error={Boolean(errors.description)} helperText={errors.description?.message} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="Tên file" fullWidth {...register('fileName')}
                  error={Boolean(errors.fileName)} helperText={errors.fileName?.message} />
                <TextField label="Định dạng" sx={{ width: { xs: '100%', sm: 140 } }} {...register('fileFormat')}
                  error={Boolean(errors.fileFormat)} helperText={errors.fileFormat?.message} />
              </Stack>
              <TextField label="Kích thước (bytes)" type="number" fullWidth inputProps={{ min: 0 }}
                {...register('sizeBytes', { valueAsNumber: true })}
                error={Boolean(errors.sizeBytes)} helperText={errors.sizeBytes?.message} />
              {tagsField}
            </Stack>
          )}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2, justifyContent: 'space-between' }}>
        <Typography variant="caption" color="text.secondary">{isCreate ? 'Các mục có dấu * là bắt buộc.' : ''}</Typography>
        <Stack direction="row" spacing={1}>
          <Button onClick={onClose} disabled={submitting} color="inherit" sx={{ color: 'text.secondary' }}>Hủy</Button>
          <Button type="submit" form="model-form" variant="contained" color="primary" disabled={submitting}
            startIcon={isCreate ? <SendRounded /> : <SaveRounded />}>
            {submitting ? (uploadProgress != null && uploadProgress.percent < 100 ? `Đang tải ${uploadProgress.percent}%` : 'Đang gửi…') : isCreate ? 'Gửi Ops duyệt' : 'Lưu thay đổi'}
          </Button>
        </Stack>
      </DialogActions>
    </Dialog>
  )
}
